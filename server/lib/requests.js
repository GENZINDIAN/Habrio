// Shared logic for requests (bookings and custom requests): access checks, detail view, status changes.
import { many, one } from '../db.js';
import { forbidden, notFound, bad, requestCode } from './http.js';
import { isEmpty, nameOf, readable } from './cards.js';
import { loadCatalog, cardOf, customMechanism } from '../ai/knowledge.js';

export const STATUSES = ['created', 'assigned', 'quoted', 'in_progress', 'completed', 'declined', 'cancelled', 'escalated'];
export const OPEN_STATUSES = ['created', 'assigned', 'quoted', 'in_progress', 'escalated'];
export const CLOSED_STATUSES = ['completed', 'declined', 'cancelled'];

/** Load a request and check that this user may see it. */
export async function loadRequestFor(user, id, db) {
  const r = await one('SELECT * FROM requests WHERE id = $1', [id], db);
  if (!r) throw notFound('Request not found');
  if (user.role === 'resident' && r.household_id !== user.household_id) throw forbidden();
  if (user.role === 'assistant' && r.society_id !== user.society_id) throw forbidden();
  return r;
}

/** The booking card this request was made with, so every screen labels its details the same way. */
async function cardFields(r) {
  const catalog = await loadCatalog();
  const pc = r.category_id && (catalog.pcById.get(r.category_id) || await one('SELECT * FROM categories WHERE id = $1', [r.category_id]));
  return pc ? cardOf(catalog, pc, r.type === 'custom' ? customMechanism(catalog) : undefined) : [];
}

/** What is filled in on the card, as lines of text: "Which day: Thu, 18 Dec". */
export async function cardLines(r, skip = []) {
  const card = r.card_data || {};
  return (await cardFields(r)).filter((f) => f.type !== 'photo' && !skip.includes(f.key) && !isEmpty(card[f.key])).map((f) => `${nameOf(f)}: ${readable(f, card[f.key], { relative: false })}`);
}

/** Everything one screen needs about a request. Provider phone numbers are only shown to staff. */
export async function requestDetail(id, viewer) {
  const r = await one(
    `SELECT r.*, c.name AS category_name, c.icon AS category_icon, c.track,
            u.name AS resident_name, u.phone AS resident_phone, h.flat, h.name AS household_name, t.name AS tower_name,
            s.name AS society_name, a.name AS assistant_name,
            p.name AS provider_name, p.type AS provider_type, p.phone AS provider_phone, p.rating_avg AS provider_rating, pp.name AS preferred_provider_name
       FROM requests r
       JOIN users u ON u.id = r.resident_id
       JOIN households h ON h.id = r.household_id
       LEFT JOIN towers t ON t.id = h.tower_id
       JOIN societies s ON s.id = r.society_id
       LEFT JOIN categories c ON c.id = r.category_id
       LEFT JOIN users a ON a.id = r.assigned_assistant_id
       LEFT JOIN providers p ON p.id = r.assigned_provider_id
       LEFT JOIN providers pp ON pp.id = r.preferred_provider_id
      WHERE r.id = $1`,
    [id],
  );
  if (!r) throw notFound('Request not found');
  const isStaff = viewer.role !== 'resident';
  const [events, messages, calls, rating, escalations] = await Promise.all([
    many(`SELECT e.*, u.name AS actor_name FROM status_events e LEFT JOIN users u ON u.id = e.actor_id
           WHERE e.request_id = $1 ORDER BY e.id`, [id]),
    many(`SELECT m.*, u.name AS sender_name FROM request_messages m LEFT JOIN users u ON u.id = m.sender_id
           WHERE m.request_id = $1 ORDER BY m.id`, [id]),
    many('SELECT * FROM call_logs WHERE request_id = $1 ORDER BY id DESC', [id]),
    one('SELECT * FROM ratings WHERE request_id = $1', [id]),
    many(`SELECT e.*, u.name AS raised_by_name FROM escalations e LEFT JOIN users u ON u.id = e.raised_by
           WHERE e.request_id = $1 ORDER BY e.id`, [id]),
  ]);
  let chat = [];
  if (isStaff && r.conversation_id) {
    // The original Habrio chat that led to this request (last 20 messages before it was raised)
    chat = await many(
      `SELECT id, sender, body, attachments, ai_outcome, created_at FROM messages
        WHERE conversation_id = $1 AND created_at <= $2::timestamptz + interval '1 minute'
        ORDER BY id DESC LIMIT 20`,
      [r.conversation_id, r.created_at],
    );
    chat.reverse();
  }
  let handover = null;
  if (isStaff && r.source_message_id) {
    handover = (await one('SELECT ai_payload FROM messages WHERE id = $1', [r.source_message_id]))?.ai_payload?.handover || null;
  }
  const out = {
    ...r,
    fields: await cardFields(r),
    handover,
    code: requestCode(r.id),
    events,
    messages,
    calls,
    rating,
    escalations,
    chat,
  };
  if (!isStaff) {
    delete out.provider_phone;
    delete out.resident_phone;
    out.events = events.filter((e) => e.event !== 'note' || !e.note.startsWith('[internal]'));
  }
  return out;
}

/** Change a request's status and write the audit trail. */
export async function changeStatus(db, request, to, actor, note = '', extra = {}) {
  if (!STATUSES.includes(to)) throw bad(`Unknown status ${to}`);
  if (CLOSED_STATUSES.includes(request.status) && to !== 'escalated') {
    throw bad(`This request is already ${request.status}`);
  }
  const sets = ['status = $2', 'updated_at = now()'];
  const params = [request.id, to];
  if (to === 'completed') sets.push('completed_at = COALESCE(completed_at, now())');
  for (const [k, v] of Object.entries(extra)) {
    params.push(v);
    sets.push(`${k} = $${params.length}`);
  }
  const updated = await one(`UPDATE requests SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params, db);
  await logEvent(db, request.id, actor, { event: 'status', from: request.status, to, note });
  if (to === 'completed' && !request.completed_at && updated.assigned_provider_id) {
    await one('UPDATE providers SET jobs_count = jobs_count + 1 WHERE id = $1 RETURNING id', [updated.assigned_provider_id], db);
  }
  return updated;
}

export async function logEvent(db, requestId, actor, { event = 'note', from = null, to = null, note = '', photos = [] }) {
  await one(
    `INSERT INTO status_events (request_id, event, from_status, to_status, actor_id, actor_role, note, photos)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [requestId, event, from, to, actor?.id || null, actor?.role || 'system', note || '', JSON.stringify(photos || [])],
    db,
  );
}

export async function getSetting(key, fallback = null) {
  const row = await one('SELECT value FROM settings WHERE key = $1', [key]);
  return row ? row.value : fallback;
}

/** Suggested Habrio premium for a custom request, from the active pricing rule. */
export async function suggestPremium(cost, categoryId = null) {
  const rule = await one(
    `SELECT * FROM pricing_rules WHERE active AND (category_id = $1 OR category_id IS NULL)
      ORDER BY category_id NULLS LAST, id LIMIT 1`,
    [categoryId],
  );
  if (!rule) return { premium: 0, rule: null };
  let p = rule.kind === 'fixed' ? Number(rule.value) : (Number(cost || 0) * Number(rule.value)) / 100;
  if (rule.min_amount != null) p = Math.max(p, Number(rule.min_amount));
  if (rule.max_amount != null) p = Math.min(p, Number(rule.max_amount));
  return { premium: Math.round(p), rule };
}

/** A placeholder masked number until a telephony provider (e.g. Exotel) is connected. */
export async function pickMaskedNumber() {
  const pool = await getSetting('masked_number_pool', ['+91 22 0000 0000']);
  return pool[Math.floor(Math.random() * pool.length)];
}

// Habrio Assistant app API: request queue, manual provider assignment, custom request quotes,
// status updates, escalations, provider onboarding and "my day".
import { Router } from 'express';
import { many, one, tx } from '../db.js';
import { requireRole } from '../auth.js';
import { bad, intParam, str, requestCode, normalizePhone } from '../lib/http.js';
import { loadRequestFor, changeStatus, logEvent, suggestPremium, getSetting, OPEN_STATUSES, STATUSES } from '../lib/requests.js';

const r = Router();
r.use(requireRole('assistant'));

// Admins can look at any society by passing ?societyId=; Assistants always see their own.
function societyOf(req) {
  if (req.user.role === 'admin') return Number(req.query.societyId || req.body?.societyId) || null;
  return req.user.society_id;
}

r.get('/societies', async (req, res) => {
  const rows = req.user.role === 'admin'
    ? await many('SELECT id, name FROM societies WHERE active ORDER BY name')
    : await many('SELECT id, name FROM societies WHERE id = $1', [req.user.society_id]);
  res.json({ societies: rows });
});

r.get('/queue', async (req, res) => {
  const societyId = societyOf(req);
  const params = [];
  const where = [];
  if (societyId) { params.push(societyId); where.push(`r.society_id = $${params.length}`); }
  const status = str(req.query.status, 20);
  const hasIssue = `EXISTS (SELECT 1 FROM escalations e WHERE e.request_id = r.id AND e.status = 'open')`;
  if (status === 'open' || !status) where.push(`(r.status = ANY('{${OPEN_STATUSES.join(',')}}') OR ${hasIssue})`);
  else if (status !== 'all') { params.push(status); where.push(`r.status = $${params.length}`); }
  if (req.query.categoryId) { params.push(Number(req.query.categoryId)); where.push(`r.category_id = $${params.length}`); }
  if (req.query.type) { params.push(str(req.query.type, 10)); where.push(`r.type = $${params.length}`); }

  const rows = await many(
    `SELECT r.id, r.type, r.title, r.status, r.priority, r.quote_status, r.sla_due_at, r.created_at, r.updated_at,
            r.subcategory, c.name AS category_name, c.icon AS category_icon,
            u.name AS resident_name, h.flat, t.name AS tower_name, p.name AS provider_name,
            (SELECT count(*) FROM escalations e WHERE e.request_id = r.id AND e.status = 'open') AS open_escalations,
            (SELECT e.issue FROM escalations e WHERE e.request_id = r.id AND e.status = 'open' ORDER BY e.id DESC LIMIT 1) AS issue,
            (SELECT max(m.created_at) FROM request_messages m WHERE m.request_id = r.id AND m.sender_role = 'resident') AS last_resident_msg
       FROM requests r
       JOIN users u ON u.id = r.resident_id
       JOIN households h ON h.id = r.household_id
       LEFT JOIN towers t ON t.id = h.tower_id
       LEFT JOIN categories c ON c.id = r.category_id
       LEFT JOIN providers p ON p.id = r.assigned_provider_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY (r.status = 'escalated' OR EXISTS (SELECT 1 FROM escalations e WHERE e.request_id = r.id AND e.status = 'open')) DESC, (r.priority = 'urgent') DESC, r.sla_due_at NULLS LAST, r.created_at
      LIMIT 300`,
    params);
  res.json({ requests: rows.map((x) => ({ ...x, code: requestCode(x.id) })) });
});

r.get('/categories', async (_req, res) => {
  res.json({ categories: await many('SELECT id, name, icon FROM categories WHERE active ORDER BY sort_order') });
});

// Provider search for assignment: by category and society, best rated first
r.get('/providers', async (req, res) => {
  const societyId = societyOf(req);
  const params = [];
  const where = [`p.status = 'active'`];
  if (societyId) { params.push(societyId); where.push(`EXISTS (SELECT 1 FROM provider_societies ps WHERE ps.provider_id = p.id AND ps.society_id = $${params.length})`); }
  if (req.query.categoryId) { params.push(Number(req.query.categoryId)); where.push(`EXISTS (SELECT 1 FROM provider_categories pc WHERE pc.provider_id = p.id AND pc.category_id = $${params.length})`); }
  const q = str(req.query.q, 60);
  if (q) { params.push(`%${q}%`); where.push(`(p.name ILIKE $${params.length} OR p.rate_card ILIKE $${params.length})`); }
  const rows = await many(
    `SELECT p.id, p.type, p.name, p.phone, p.rate_card, p.availability_note, p.rating_avg, p.rating_count, p.jobs_count, p.flagged,
            (SELECT string_agg(s.name, ', ') FROM provider_subcategories ps JOIN subcategories s ON s.id = ps.subcategory_id WHERE ps.provider_id = p.id) AS tags,
            (SELECT string_agg(c.name, ', ') FROM provider_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.provider_id = p.id) AS categories,
            (SELECT count(*) FROM requests r WHERE r.assigned_provider_id = p.id AND r.status IN ('assigned','in_progress')) AS open_jobs,
            (SELECT json_agg(j) FROM (SELECT r.title, r.status, r.created_at FROM requests r WHERE r.assigned_provider_id = p.id
                                       ORDER BY r.created_at DESC LIMIT 3) j) AS last_jobs
       FROM providers p WHERE ${where.join(' AND ')}
      ORDER BY p.flagged, p.rating_avg DESC, p.jobs_count DESC LIMIT 50`,
    params);
  res.json({ providers: rows });
});

r.post('/requests/:id/assign', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const provider = await one(`SELECT * FROM providers WHERE id = $1 AND status = 'active'`, [Number(req.body.providerId)]);
  if (!provider) throw bad('Choose an active provider');
  await tx(async (db) => {
    const reassign = Boolean(request.assigned_provider_id);
    await one('UPDATE requests SET assigned_provider_id = $2, assigned_assistant_id = $3, updated_at = now() WHERE id = $1 RETURNING id',
      [id, provider.id, req.user.id], db);
    await logEvent(db, id, req.user, { event: 'assign', note: `${reassign ? 'Reassigned' : 'Assigned'} to ${provider.name}` });
    if (['created', 'escalated'].includes(request.status)) {
      await changeStatus(db, request, 'assigned', req.user, `Provider: ${provider.name}`);
    }
  });
  res.json({ ok: true });
});

r.post('/requests/:id/status', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const to = str(req.body.status, 20);
  if (!STATUSES.includes(to)) throw bad('Unknown status');
  const note = str(req.body.note, 1000);
  const extra = { assigned_assistant_id: request.assigned_assistant_id || req.user.id };
  if (['declined', 'cancelled'].includes(to)) extra.outcome_reason = note || null;
  if (req.body.cashCollected !== undefined && req.body.cashCollected !== '') extra.cash_collected = Number(req.body.cashCollected) || 0;
  await tx(async (db) => {
    await changeStatus(db, request, to, req.user, note, extra);
    if (to === 'completed' && request.type === 'custom' && request.quote_premium) {
      await one(`INSERT INTO payments (household_id, request_id, amount, method, reference) VALUES ($1,$2,$3,'cash','Custom request premium') RETURNING id`,
        [request.household_id, id, request.quote_premium], db);
    }
  });
  res.json({ ok: true });
});

r.post('/requests/:id/note', async (req, res) => {
  const id = intParam(req.params.id);
  await loadRequestFor(req.user, id);
  const note = str(req.body.note, 1500);
  const photos = Array.isArray(req.body.photos) ? req.body.photos.filter((u) => String(u).startsWith('/uploads/')) : [];
  if (!note && !photos.length) throw bad('Write a note or add a photo');
  await logEvent(undefined, id, req.user, { event: 'note', note: req.body.internal ? `[internal] ${note}` : note, photos });
  res.json({ ok: true });
});

// Custom requests: feasibility and quote
r.get('/requests/:id/premium', async (req, res) => {
  const request = await loadRequestFor(req.user, intParam(req.params.id));
  res.json(await suggestPremium(Number(req.query.cost || 0), request.category_id));
});

r.post('/requests/:id/feasibility', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const reason = str(req.body.reason, 1000);
  if (req.body.feasible) {
    await tx(async (db) => {
      await one('UPDATE requests SET assigned_assistant_id = $2, updated_at = now() WHERE id = $1 RETURNING id', [id, req.user.id], db);
      await logEvent(db, id, req.user, { event: 'note', note: `Marked feasible${reason ? `: ${reason}` : ''}` });
    });
  } else {
    if (!reason) throw bad('Tell the resident why it is not feasible');
    await tx((db) => changeStatus(db, request, 'declined', req.user, `Not feasible: ${reason}`, { outcome_reason: reason, assigned_assistant_id: req.user.id }));
  }
  res.json({ ok: true });
});

r.post('/requests/:id/quote', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const cost = Number(req.body.cost);
  const premium = Number(req.body.premium);
  if (!(cost >= 0) || !(premium >= 0)) throw bad('Enter the expected cost and the Habrio premium');
  const note = str(req.body.note, 1000);
  await tx(async (db) => {
    await one(
      `UPDATE requests SET quote_cost = $2, quote_premium = $3, quote_note = $4, quote_status = 'sent', quote_source = 'assistant', assigned_assistant_id = $5, updated_at = now()
        WHERE id = $1 RETURNING id`, [id, cost, premium, note, req.user.id], db);
    await changeStatus(db, request, 'quoted', req.user, `${request.quote_source === 'ai' && request.quote_status === 'accepted' ? 'Revised quote' : 'Quote'} sent: cost ₹${cost} + Habrio service charge ₹${premium}${note ? ` (${note})` : ''}`);
  });
  res.json({ ok: true });
});

// Delivery orders: what the shop can actually deliver. A line can be marked unavailable or its quantity changed;
// the resident is told in the request chat, with the new total.
r.post('/requests/:id/order', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const before = Array.isArray(request.order_items) ? request.order_items : [];
  if (!before.length) throw bad('This request has no order lines');
  if (['completed', 'declined', 'cancelled'].includes(request.status)) throw bad(`This order is already ${request.status}`);
  const changes = Array.isArray(req.body.lines) ? req.body.lines : [];
  const said = [];
  const after = before.map((l) => {
    const c = changes.find((x) => Number(x.id) === Number(l.id));
    if (!c) return l;
    const qty = Math.max(0, Math.min(99, Math.floor(Number(c.qty ?? l.qty))));
    const unavailable = Boolean(c.unavailable) || qty === 0;
    if (unavailable && !l.unavailable) said.push(`${l.name} is not available`);
    else if (!unavailable && l.unavailable) said.push(`${l.name} is available again`);
    else if (!unavailable && qty !== l.qty) said.push(`${l.name}: ${qty} instead of ${l.qty}`);
    return { ...l, qty: unavailable ? l.qty : qty, unavailable };
  });
  if (!said.length) throw bad('Nothing changed');
  const total = after.filter((l) => !l.unavailable).reduce((t, l) => t + Number(l.price) * l.qty, 0);
  const note = str(req.body.note, 500);
  const message = `Update on your order: ${said.join('; ')}. New item total ₹${total.toLocaleString('en-IN')}.${note ? ` ${note}` : ''}`;
  await tx(async (db) => {
    await one('UPDATE requests SET order_items = $2, assigned_assistant_id = COALESCE(assigned_assistant_id, $3), updated_at = now() WHERE id = $1 RETURNING id',
      [id, JSON.stringify(after), req.user.id], db);
    await logEvent(db, id, req.user, { event: 'modified', note: message });
    await one('INSERT INTO request_messages (request_id, sender_id, sender_role, body) VALUES ($1,$2,$3,$4) RETURNING id', [id, req.user.id, req.user.role, message], db);
  });
  res.json({ ok: true, total, message });
});

// WhatsApp link with job details for the provider (no provider app yet)
r.get('/requests/:id/provider-message', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  if (!request.assigned_provider_id) throw bad('Assign a provider first');
  const d = await one(
    `SELECT p.name AS provider, p.phone, h.flat, t.name AS tower, s.name AS society, s.address
       FROM requests r JOIN providers p ON p.id = r.assigned_provider_id JOIN households h ON h.id = r.household_id
       LEFT JOIN towers t ON t.id = h.tower_id JOIN societies s ON s.id = r.society_id WHERE r.id = $1`, [id]);
  const lines = (request.order_items || []).filter((l) => !l.unavailable);
  const card = lines.length
    ? `${lines.map((l) => `${l.qty} x ${l.name}${l.unit ? ` (${l.unit})` : ''}`).join('\n')}${request.order_note ? `\nNote: ${request.order_note}` : ''}${request.card_data?.delivery_slot ? `\nDeliver: ${request.card_data.delivery_slot}` : ''}${request.card_data?.payment ? `\nPayment: ${request.card_data.payment}` : ''}`
    : Object.entries(request.card_data || {}).filter(([k]) => k !== 'photos' && k !== 'prescription')
      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n');
  const text = `Habrio ${lines.length ? 'order' : 'job'} ${requestCode(id)}\n${request.title}\nAt: ${d.society}, ${d.tower || ''} ${d.flat}\n${card}\nPlease confirm by replying to this message.`;
  res.json({ text, whatsappUrl: `https://wa.me/91${d.phone}?text=${encodeURIComponent(text)}` });
});

// Escalations
r.get('/escalations', async (req, res) => {
  const societyId = societyOf(req);
  const rows = await many(
    `SELECT e.*, r.title, r.society_id, r.status AS request_status, u.name AS raised_by_name, h.flat, p.name AS provider_name
       FROM escalations e JOIN requests r ON r.id = e.request_id JOIN households h ON h.id = r.household_id
       LEFT JOIN users u ON u.id = e.raised_by LEFT JOIN providers p ON p.id = r.assigned_provider_id
      WHERE ($1::int IS NULL OR r.society_id = $1) AND ($2 = 'all' OR e.status = $2)
      ORDER BY (e.status = 'open') DESC, e.created_at DESC LIMIT 200`,
    [societyId, str(req.query.status, 10) || 'open']);
  res.json({ escalations: rows.map((x) => ({ ...x, code: requestCode(x.request_id) })) });
});

r.post('/escalations/:id/resolve', async (req, res) => {
  const id = intParam(req.params.id);
  const esc = await one('SELECT * FROM escalations WHERE id = $1', [id]);
  if (!esc) throw bad('Escalation not found');
  const request = await loadRequestFor(req.user, esc.request_id);
  const resolution = str(req.body.resolution, 1500);
  if (!resolution) throw bad('Write how it was resolved');
  await tx(async (db) => {
    await one(`UPDATE escalations SET status = 'resolved', resolution = $2, owner_id = $3, flag_provider = $4, resolved_at = now()
                WHERE id = $1 RETURNING id`, [id, resolution, req.user.id, Boolean(req.body.flagProvider)], db);
    if (req.body.flagProvider && request.assigned_provider_id) {
      await one('UPDATE providers SET flagged = TRUE WHERE id = $1 RETURNING id', [request.assigned_provider_id], db);
    }
    await logEvent(db, request.id, req.user, { event: 'escalation', note: `Escalation resolved: ${resolution}${req.body.flagProvider ? ' (provider flagged)' : ''}` });
    const next = str(req.body.nextStatus, 20);
    if (request.status === 'escalated' && next && next !== 'escalated') await changeStatus(db, request, next, req.user, 'After escalation');
  });
  res.json({ ok: true });
});

// Quick provider onboarding (goes to admin for approval)
r.post('/providers', async (req, res) => {
  const name = str(req.body.name, 120);
  if (!name) throw bad('Enter the provider or shop name');
  const phone = normalizePhone(req.body.phone);
  const categoryIds = (Array.isArray(req.body.categoryIds) ? req.body.categoryIds : []).map(Number).filter(Boolean);
  if (!categoryIds.length) throw bad('Choose at least one category');
  const societyId = societyOf(req) || Number(req.body.societyId);
  const p = await tx(async (db) => {
    const row = await one(
      `INSERT INTO providers (type, name, contact_person, phone, area, address, rate_card, availability_note, kyc_docs,
                              verification_checklist, status, verification_status, added_by, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending_approval','pending',$11,$12) RETURNING *`,
      [req.body.type === 'shop' ? 'shop' : 'individual', name, str(req.body.contactPerson, 80) || null, phone, str(req.body.area, 120),
        str(req.body.address, 300), str(req.body.rateCard, 1000), str(req.body.availability, 300),
        JSON.stringify((req.body.kycDocs || []).filter((u) => String(u).startsWith('/uploads/'))),
        JSON.stringify(req.body.checklist || {}), req.user.id, str(req.body.notes, 1000)], db);
    for (const c of categoryIds) await one('INSERT INTO provider_categories VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING provider_id', [row.id, c], db);
    if (societyId) {
      await one('INSERT INTO provider_societies (provider_id, society_id, distance_m) VALUES ($1,$2,$3) RETURNING provider_id',
        [row.id, societyId, req.body.distanceM ? Number(req.body.distanceM) : null], db);
    }
    return row;
  });
  res.json({ provider: p });
});

// Residents waiting for approval (when a society requires it)
r.get('/residents/pending', async (req, res) => {
  const rows = await many(
    `SELECT u.id, u.name, u.phone, u.created_at, h.flat, t.name AS tower_name
       FROM users u JOIN households h ON h.id = u.household_id LEFT JOIN towers t ON t.id = h.tower_id
      WHERE u.role = 'resident' AND u.status = 'pending' AND ($1::int IS NULL OR u.society_id = $1) ORDER BY u.created_at`,
    [societyOf(req)]);
  res.json({ residents: rows });
});

r.post('/residents/:id/approve', async (req, res) => {
  const id = intParam(req.params.id);
  const u = await one(`SELECT * FROM users WHERE id = $1 AND role = 'resident'`, [id]);
  if (!u || (req.user.role !== 'admin' && u.society_id !== req.user.society_id)) throw bad('Resident not found');
  const approve = req.body.approve !== false;
  await tx(async (db) => {
    await one('UPDATE users SET status = $2 WHERE id = $1 RETURNING id', [id, approve ? 'active' : 'blocked'], db);
    await one('UPDATE households SET verification_status = $2 WHERE id = $1 RETURNING id', [u.household_id, approve ? 'verified' : 'rejected'], db);
  });
  res.json({ ok: true });
});

r.get('/my-day', async (req, res) => {
  const societyId = societyOf(req);
  const ist = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
  const stats = await one(
    `SELECT
       count(*) FILTER (WHERE status = 'created') AS new_requests,
       count(*) FILTER (WHERE status IN ('assigned','in_progress','quoted')) AS in_hand,
       count(*) FILTER (WHERE status = 'escalated') AS escalated,
       count(*) FILTER (WHERE status = ANY('{${OPEN_STATUSES.join(',')}}') AND sla_due_at < now()) AS overdue,
       count(*) FILTER (WHERE status = 'completed' AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date = ${ist}) AS completed_today,
       count(*) FILTER (WHERE status = 'completed' AND completed_at > date_trunc('month', now()) AND assigned_assistant_id = $2) AS my_completed_month
     FROM requests WHERE ($1::int IS NULL OR society_id = $1)`,
    [societyId, req.user.id]);
  const today = await many(
    `SELECT r.id, r.title, r.status, r.priority, r.card_data, h.flat, t.name AS tower_name, p.name AS provider_name
       FROM requests r JOIN households h ON h.id = r.household_id LEFT JOIN towers t ON t.id = h.tower_id
       LEFT JOIN providers p ON p.id = r.assigned_provider_id
      WHERE ($1::int IS NULL OR r.society_id = $1) AND r.status IN ('assigned','in_progress','quoted')
      ORDER BY r.priority = 'urgent' DESC, r.sla_due_at NULLS LAST LIMIT 50`, [societyId]);
  const incentive = Number(await getSetting('assistant_incentive_per_request', 0));
  res.json({ stats, today: today.map((x) => ({ ...x, code: requestCode(x.id) })), incentivePerRequest: incentive });
});

export default r;

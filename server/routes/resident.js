// Resident app API: chat with Habrio, raise bookings and custom requests, track, rate, report.
import { Router } from 'express';
import { many, one, tx } from '../db.js';
import { requireRole } from '../auth.js';
import { bad, forbidden, intParam, str, requestCode } from '../lib/http.js';
import { routeMessage, getSocietyCategories, getSocietyPlaces, cleanCard } from '../ai/router.js';
import { loadCatalog, outcomeFor, cardSchemaFor, mechanismOf } from '../ai/knowledge.js';
import { mechanismInfo } from '../ai/router.js';
import { listShops, shopMenu, priceCart } from '../lib/shop.js';
import { loadRequestFor, changeStatus, logEvent, getSetting } from '../lib/requests.js';

const r = Router();
r.use(requireRole('resident'));

function mustBeActive(user) {
  if (user.role === 'resident' && user.status !== 'active') {
    throw forbidden('Your account is waiting for approval by the Habrio Assistant.');
  }
  if (!user.society_id || !user.household_id) throw forbidden('This account is not linked to a household.');
}

const photoList = (v) => (Array.isArray(v) ? v.filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, 6) : []);

async function currentConversation(user, fresh = false) {
  if (!fresh) {
    const c = await one('SELECT * FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1', [user.id]);
    if (c) return c;
  }
  return one('INSERT INTO conversations (user_id, society_id) VALUES ($1,$2) RETURNING *', [user.id, user.society_id]);
}

// The home screen: the broad areas (query categories) with the services offered inside each.
r.get('/home', async (req, res) => {
  mustBeActive(req.user);
  const catalog = await loadCatalog();
  const enabled = new Set((await many('SELECT category_id FROM society_categories WHERE society_id = $1 AND enabled', [req.user.society_id])).map((x) => x.category_id));
  const areas = catalog.qcs.map((qc) => {
    const types = catalog.pcs.filter((pc) => pc.qc_code === qc.code).map((pc) => {
      const { outcome, offered, mech } = outcomeFor(catalog, pc, enabled);
      return { code: pc.code, name: pc.name.replace(/\s*\(.*\)\s*$/, ''), icon: pc.icon, outcome, offered, behaviour: mech.behaviour };
    // On the home screen: what Habrio does here. Emergencies and catch-all custom categories are reached by typing.
    }).filter((t) => t.offered && !['emergency', 'custom_request'].includes(t.behaviour));
    return { code: qc.code, name: qc.name, icon: qc.icon, covers: qc.covers, types, shop: types.length > 0 && types.every((t) => t.behaviour === 'shop_delivery') };
  }).filter((a) => a.types.length);
  res.json({ areas });
});

// One conversation: ?id= opens an earlier chat (only the resident's own), otherwise the latest one.
r.get('/conversation', async (req, res) => {
  mustBeActive(req.user);
  const conv = req.query.id
    ? await one('SELECT * FROM conversations WHERE id = $1 AND user_id = $2', [intParam(req.query.id), req.user.id])
    : await currentConversation(req.user);
  if (!conv) throw bad('Conversation not found');
  const messages = await many('SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id', [conv.id]);
  res.json({ conversation: conv, messages: await withCardSchemas(messages, req.user.society_id) });
});

r.post('/conversation/new', async (req, res) => {
  mustBeActive(req.user);
  // Reuse the latest conversation if nothing was said in it yet, so empty chats do not pile up
  const latest = await one(
    `SELECT c.* FROM conversations c WHERE c.user_id = $1 ORDER BY c.updated_at DESC, c.id DESC LIMIT 1`, [req.user.id]);
  const empty = latest && !(await one('SELECT 1 FROM messages WHERE conversation_id = $1 LIMIT 1', [latest.id]));
  const conv = empty ? latest : await currentConversation(req.user, true);
  res.json({ conversation: conv, messages: [] });
});

// Recent chats for the home screen: what the resident asked first, Habrio's last answer, any request raised.
r.get('/conversations', async (req, res) => {
  mustBeActive(req.user);
  const limit = Math.min(Math.max(Number(req.query.limit) || 3, 1), 20);
  const rows = await many(
    `SELECT c.id, c.updated_at,
            (SELECT body FROM messages WHERE conversation_id = c.id AND sender = 'resident' AND body <> '' ORDER BY id LIMIT 1) AS first_text,
            (SELECT body FROM messages WHERE conversation_id = c.id AND sender = 'ai' ORDER BY id DESC LIMIT 1) AS last_reply,
            (SELECT count(*) FROM messages WHERE conversation_id = c.id AND request_id IS NOT NULL AND sender = 'system') AS raised
       FROM conversations c
      WHERE c.user_id = $1 AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
      ORDER BY c.updated_at DESC LIMIT $2`,
    [req.user.id, limit]);
  res.json({ conversations: rows });
});

// Attach what the app needs to draw each message: booking card fields, pricing, shops to browse.
// The handover note is for the Assistant, so it is not sent to the resident app.
async function withCardSchemas(messages, societyId) {
  const catalog = await loadCatalog();
  const ids = [...new Set(messages.map((m) => m.ai_payload?.category_id).filter(Boolean))];
  // Cards from before the routing master may point at categories that are switched off now: still draw them
  const [cats, subPrices] = ids.length
    ? await Promise.all([
      many('SELECT * FROM categories WHERE id = ANY($1)', [ids]),
      many(`SELECT category_id, name, pricing_policy FROM subcategories WHERE category_id = ANY($1) AND active AND pricing_policy <> ''`, [ids]),
    ])
    : [[], []];
  return Promise.all(messages.map(async ({ ai_payload, ...m }) => {
    const { handover, ...payload } = ai_payload || {};
    const out = { ...m, ai_payload: ai_payload ? payload : ai_payload };
    const cat = cats.find((c) => c.id === payload.category_id);
    if (!cat) return out;
    if (m.ai_outcome === 'service') {
      out.card_schema = cardSchemaFor(catalog, cat);
      // A price set for this query type (Categories → subcategory overrides) wins over the category's
      out.pricing = subPrices.find((s) => s.category_id === cat.id && s.name === payload.subcategory)?.pricing_policy || cat.pricing_policy || '';
      out.card_note = mechanismOf(catalog, cat).resident_message || '';
      out.mechanism = mechanismInfo(mechanismOf(catalog, cat));
      out.sla_target = cat.sla_target || '';
    }
    if (payload.show_shops && !m.request_id) out.shops = await listShops(societyId, cat.id);
    return out;
  }));
}

r.get('/shops', async (req, res) => {
  mustBeActive(req.user);
  res.json({ shops: await listShops(req.user.society_id, Number(req.query.categoryId) || null) });
});

r.get('/shops/:id', async (req, res) => {
  mustBeActive(req.user);
  const menu = await shopMenu(req.user.society_id, intParam(req.params.id));
  const cats = await getSocietyCategories(req.user.society_id);
  const cat = cats.find((c) => c.id === (Number(req.query.categoryId) || menu.shop.category_id));
  res.json({ ...menu, categoryId: cat?.id || null, pricing: cat?.pricing_policy || '', card_schema: cat?.card_schema || [] });
});

r.post('/chat', async (req, res) => {
  mustBeActive(req.user);
  const text = str(req.body.text, 2000);
  const photos = photoList(req.body.photos);
  if (!text && !photos.length) throw bad('Type a message or add a photo');
  const conv = req.body.conversationId
    ? await one('SELECT * FROM conversations WHERE id = $1 AND user_id = $2', [Number(req.body.conversationId), req.user.id])
    : await currentConversation(req.user);
  if (!conv) throw bad('Conversation not found');

  const history = await many(
    `SELECT sender, body, attachments, ai_outcome, ai_payload, request_id FROM messages WHERE conversation_id = $1 ORDER BY id DESC LIMIT 24`, [conv.id]);
  history.reverse();
  const userMsg = await one(
    `INSERT INTO messages (conversation_id, sender, body, attachments) VALUES ($1,'resident',$2,$3) RETURNING *`,
    [conv.id, text, JSON.stringify(photos)]);

  const ai = await routeMessage({
    societyId: req.user.society_id, userId: req.user.id, conversationId: conv.id, text, photos, history,
    hint: req.body.hint?.pc ? { pc: str(req.body.hint.pc, 20) } : null,
  });
  // ai.photos holds every photo sent about this need; they go onto the card automatically
  if (ai.outcome === 'custom' || ai.outcome === 'self_service') {
    ai.response_minutes = await getSetting('custom_response_minutes', 120);
  }

  const aiMsg = await one(
    `INSERT INTO messages (conversation_id, sender, body, ai_outcome, ai_payload) VALUES ($1,'ai',$2,$3,$4) RETURNING *`,
    [conv.id, ai.reply, ai.outcome, JSON.stringify(ai)]);
  await one('UPDATE conversations SET updated_at = now() WHERE id = $1 RETURNING id', [conv.id]);
  const extra = ai.outcome === 'emergency' ? await alertAssistant(req.user, conv, aiMsg, ai) : [];
  const [withSchema] = await withCardSchemas([extra[0] || aiMsg], req.user.society_id);
  res.json({ messages: [userMsg, withSchema, ...extra.slice(1)] });
});

// Safety first: an emergency tells the resident what to do at once, and also alerts the Habrio Assistant.
// This is the one request Habrio raises without a confirm tap. It asks nothing of the resident and is raised once per half hour.
async function alertAssistant(user, conv, aiMsg, ai) {
  const recent = await one(
    `SELECT id FROM requests WHERE household_id = $1 AND title LIKE 'EMERGENCY:%' AND created_at > now() - interval '30 minutes' LIMIT 1`, [user.household_id]);
  if (recent) return [aiMsg];
  const brief = `Emergency alert from the chat (raised automatically). ${ai.custom_brief || ''}`.trim().slice(0, 2000);
  return tx(async (db) => {
    const reqRow = await one(
      `INSERT INTO requests (type, society_id, household_id, resident_id, category_id, subcategory, title, ai_brief, priority, sla_due_at, conversation_id, source_message_id, route)
       VALUES ('custom',$1,$2,$3,$4,$5,$6,$7,'urgent', now() + interval '15 minutes', $8, $9, $10) RETURNING *`,
      [user.society_id, user.household_id, user.id, ai.category_id, ai.subcategory, (ai.title || 'EMERGENCY').slice(0, 80), brief, conv.id, aiMsg.id, JSON.stringify(ai.route || {})], db);
    await logEvent(db, reqRow.id, user, { event: 'status', to: 'created', note: 'Emergency alert raised automatically from the chat' });
    const updated = await one('UPDATE messages SET request_id = $1 WHERE id = $2 RETURNING *', [reqRow.id, aiMsg.id], db);
    const note = await one(
      `INSERT INTO messages (conversation_id, sender, body, request_id) VALUES ($1,'system',$2,$3) RETURNING *`,
      [conv.id, `The Habrio Assistant has been alerted (${requestCode(reqRow.id)}). Please call the emergency number first.`, reqRow.id], db);
    return [updated, note];
  });
}

r.get('/places', async (req, res) => {
  mustBeActive(req.user);
  const places = await getSocietyPlaces(req.user.society_id);
  const q = str(req.query.q, 80).toLowerCase();
  res.json({ places: q ? places.filter((p) => `${p.name} ${p.kind} ${p.tags}`.toLowerCase().includes(q)) : places });
});

// Raise a booking or a custom request. The resident always confirms: the AI never creates one by itself.
r.post('/requests', async (req, res) => {
  mustBeActive(req.user);
  const type = req.body.type === 'custom' ? 'custom' : 'booking';
  const sourceMessageId = req.body.messageId ? Number(req.body.messageId) : null;
  let category = null;
  let cardData = {};
  let title = str(req.body.title, 80);
  let photos = photoList(req.body.photos);

  let order = null;
  if (type === 'booking') {
    if (req.body.providerId) order = await priceCart(req.user.society_id, Number(req.body.providerId), req.body.cart);
    const cats = await getSocietyCategories(req.user.society_id);
    category = cats.find((c) => c.id === Number(req.body.categoryId));
    if (!category) throw bad('This service is not available in your society right now. Ask Habrio in the chat and the team will arrange it.');
    cardData = cleanCard(req.body.cardData || {}, category.card_schema);
    // A menu order fills the card's list field (items, or medicines at a chemist)
    if (order) cardData[category.card_schema.find((f) => f.type === 'items')?.key || 'items'] = order.lines.map((l) => `${l.qty} × ${l.name}${l.unit ? ` (${l.unit})` : ''}`);
    const missing = category.card_schema.filter((f) => f.required && f.type !== 'photo' &&
      (cardData[f.key] === undefined || (Array.isArray(cardData[f.key]) && !cardData[f.key].length)));
    if (missing.length) throw bad(`Please fill in: ${missing.map((f) => f.label).join(', ')}`);
    for (const f of category.card_schema.filter((x) => x.type === 'photo')) photos = photos.concat(cardData[f.key] || []);
    title = title || (order ? `Order from ${order.shop.name}` : `${cardData.subcategory || category.name}`);
  }
  let brief = str(req.body.brief, 2000);
  if (type === 'custom' && !brief) throw bad('Please describe what you need');
  if (!title) title = brief.slice(0, 60) || 'Custom request';

  let msg = null;
  if (sourceMessageId) {
    msg = await one(
      `SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1 AND c.user_id = $2`,
      [sourceMessageId, req.user.id]);
    if (msg?.request_id) throw bad('A request was already raised from this message');
  }
  const urgency = msg?.ai_payload?.urgency === 'urgent' || req.body.urgent ? 'urgent' : 'normal';
  // A self-serve need the resident asked an Assistant to do instead: the errand fee they saw goes on the request
  const mech = msg?.ai_payload?.mechanism || category?.mechanism_info || null;
  if (type === 'custom' && req.body.assist && mech?.behaviour === 'self_serve' && mech.fee) {
    brief = `${brief}\n\nThe resident asked a Habrio Assistant to do this errand and accepted the fee of ₹${mech.fee}.`.slice(0, 2000);
  }
  const doneNote = type === 'custom' ? 'Custom request' : mech?.behaviour === 'provider_request' ? 'Request' : order ? 'Order' : 'Booking';
  const nextNote = mech?.behaviour === 'provider_request' ? `Your Habrio Assistant will find a suitable provider${mech.response ? ` (${mech.response.toLowerCase()})` : ''} and set up a call or visit.`
    : 'Our Assistant will pick it up shortly.';
  const slaMinutes = type === 'custom' ? await getSetting('custom_response_minutes', 120) : category.sla_minutes;

  const created = await tx(async (db) => {
    const reqRow = await one(
      `INSERT INTO requests (type, society_id, household_id, resident_id, category_id, subcategory, title, card_data,
                             ai_brief, photos, priority, sla_due_at, conversation_id, source_message_id, route)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + ($12 || ' minutes')::interval, $13, $14, $15) RETURNING *`,
      [type, req.user.society_id, req.user.household_id, req.user.id, category?.id || null, cardData.subcategory || msg?.ai_payload?.subcategory || null,
        title, JSON.stringify(cardData), type === 'custom' ? brief : order ? `Picked from the menu of ${order.shop.name}. Confirm stock and delivery with the shop.` : str(msg?.ai_payload?.handover?.summary || msg?.ai_payload?.reply || brief, 2000),
        JSON.stringify([...new Set(photos)]), urgency, String(slaMinutes), msg?.conversation_id || null, msg?.id || null, JSON.stringify(msg?.ai_payload?.route || {})], db);
    if (order) {
      await one('UPDATE requests SET preferred_provider_id = $2, order_items = $3 WHERE id = $1 RETURNING id', [reqRow.id, order.shop.id, JSON.stringify(order.lines)], db);
    }
    await logEvent(db, reqRow.id, req.user, { event: 'status', to: 'created', note: `${doneNote} created${mech?.name ? ` (${mech.name})` : ''}` });
    if (msg) await one('UPDATE messages SET request_id = $1 WHERE id = $2 RETURNING id', [reqRow.id, msg.id], db);
    if (msg) {
      await one(`INSERT INTO messages (conversation_id, sender, body, request_id) VALUES ($1,'system',$2,$3) RETURNING id`,
        [msg.conversation_id, `${doneNote} ${requestCode(reqRow.id)} created. ${nextNote}`, reqRow.id], db);
    }
    return reqRow;
  });
  res.json({ request: { ...created, code: requestCode(created.id) } });
});

r.get('/requests', async (req, res) => {
  const rows = await many(
    `SELECT r.id, r.type, r.title, r.status, r.priority, r.quote_status, r.created_at, r.updated_at,
            r.card_data->>'preferred_date' AS preferred_date, r.card_data->>'time_window' AS time_window,
            r.card_data->>'delivery_slot' AS delivery_slot,
            c.name AS category_name, c.icon AS category_icon, p.name AS provider_name,
            (SELECT score FROM ratings WHERE request_id = r.id) AS rating
       FROM requests r LEFT JOIN categories c ON c.id = r.category_id LEFT JOIN providers p ON p.id = r.assigned_provider_id
      WHERE r.household_id = $1 ORDER BY r.created_at DESC LIMIT 200`,
    [req.user.household_id]);
  res.json({ requests: rows.map((x) => ({ ...x, code: requestCode(x.id) })) });
});

// Modify a booking's card (only before work starts)
r.patch('/requests/:id', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  if (!['created', 'assigned'].includes(request.status)) throw bad('This request can no longer be changed. Message the Assistant instead.');
  if (request.type !== 'booking') throw bad('Message the Assistant to change a custom request');
  const cats = await getSocietyCategories(req.user.society_id);
  const cat = cats.find((c) => c.id === request.category_id);
  if (!cat) throw bad('This category is no longer available');
  const cardData = cleanCard(req.body.cardData || {}, cat.card_schema);
  await tx(async (db) => {
    await one('UPDATE requests SET card_data = $2, subcategory = $3, updated_at = now() WHERE id = $1 RETURNING id',
      [id, JSON.stringify(cardData), cardData.subcategory || request.subcategory], db);
    await logEvent(db, id, req.user, { event: 'modified', note: 'Resident changed the booking details' });
  });
  res.json({ ok: true });
});

r.post('/requests/:id/cancel', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  if (!['created', 'assigned', 'quoted'].includes(request.status)) throw bad('This request can no longer be cancelled. Message the Assistant.');
  await tx((db) => changeStatus(db, request, 'cancelled', req.user, str(req.body.reason, 500) || 'Cancelled by resident',
    { outcome_reason: str(req.body.reason, 500) || 'Cancelled by resident' }));
  res.json({ ok: true });
});

// Accept or reject a custom request quote
r.post('/requests/:id/quote', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  if (request.quote_status !== 'sent') throw bad('There is no quote waiting for you');
  const accept = Boolean(req.body.accept);
  await tx(async (db) => {
    await one('UPDATE requests SET quote_status = $2, updated_at = now() WHERE id = $1 RETURNING id', [id, accept ? 'accepted' : 'rejected'], db);
    await logEvent(db, id, req.user, { event: 'quote', note: accept ? 'Resident accepted the quote' : 'Resident rejected the quote' });
    if (accept) await changeStatus(db, { ...request }, 'in_progress', req.user, 'Quote accepted: team is working on it');
    else await changeStatus(db, request, 'cancelled', req.user, 'Quote rejected by resident', { outcome_reason: 'Quote rejected by resident' });
  });
  res.json({ ok: true });
});

r.post('/requests/:id/rate', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  if (request.status !== 'completed') throw bad('You can rate once the request is completed');
  const score = Math.round(Number(req.body.score));
  if (!(score >= 1 && score <= 5)) throw bad('Rating must be 1 to 5 stars');
  const comment = str(req.body.comment, 1000);
  await tx(async (db) => {
    const exists = await one('SELECT id FROM ratings WHERE request_id = $1', [id], db);
    if (exists) throw bad('You have already rated this request');
    await one('INSERT INTO ratings (request_id, resident_id, provider_id, score, comment) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [id, req.user.id, request.assigned_provider_id, score, comment], db);
    if (request.assigned_provider_id) {
      await one(
        `UPDATE providers SET rating_avg = ((rating_avg * rating_count) + $2) / (rating_count + 1), rating_count = rating_count + 1
          WHERE id = $1 RETURNING id`, [request.assigned_provider_id, score], db);
    }
    await logEvent(db, id, req.user, { event: 'rating', note: `Rated ${score}★${comment ? `: ${comment}` : ''}` });
  });
  res.json({ ok: true });
});

// Report a problem: becomes an escalation for the Assistant
r.post('/requests/:id/escalate', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const issue = str(req.body.issue, 1500);
  if (!issue) throw bad('Please describe the problem');
  await tx(async (db) => {
    await one('INSERT INTO escalations (request_id, raised_by, issue, owner_id) VALUES ($1,$2,$3,$4) RETURNING id',
      [id, req.user.id, issue, request.assigned_assistant_id], db);
    if (request.status !== 'escalated' && request.status !== 'cancelled') {
      await changeStatus(db, request, 'escalated', req.user, `Issue reported: ${issue}`);
    } else {
      await logEvent(db, id, req.user, { event: 'escalation', note: `Issue reported: ${issue}` });
    }
  });
  res.json({ ok: true });
});

r.get('/plans', async (_req, res) => {
  const enabled = await getSetting('subscription_enabled', false);
  const plans = await many('SELECT id, name, price_monthly, benefits FROM plans WHERE active ORDER BY sort_order');
  res.json({ subscriptionEnabled: enabled, plans });
});

export default r;

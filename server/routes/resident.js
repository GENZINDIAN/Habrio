// Resident app API: chat with Habrio, raise bookings and custom requests, track, rate, report.
import { Router } from 'express';
import { many, one, tx } from '../db.js';
import { requireRole } from '../auth.js';
import { bad, forbidden, intParam, str, requestCode } from '../lib/http.js';
import { routeMessage } from '../ai/router.js';
import { getSocietyCategories, getSocietyPlaces, mechanismInfo } from '../ai/env.js';
import { loadCatalog, cardOf, customMechanism, mechanismOf, placeItems } from '../ai/knowledge.js';
import { cleanCard } from '../ai/rules.js';
import { cardFor, isEmpty, missingIn, nameOf, readable, settleTime, todayIST } from '../lib/cards.js';
import { listShops, shopMenu, priceCart, shopForOrder } from '../lib/shop.js';
import { loadRequestFor, changeStatus, logEvent, getSetting } from '../lib/requests.js';
import { confirmNeed } from '../ai/state.js';

const r = Router();
r.use(requireRole('resident'));

function mustBeActive(user) {
  if (user.role === 'resident' && user.status !== 'active') {
    throw forbidden('Your account is waiting for approval by the Habrio Assistant.');
  }
  if (!user.society_id || !user.household_id) throw forbidden('This account is not linked to a household.');
}

/**
 * A tap in the chat: a provider category (a tile, or a suggested answer that leads to one), a go-ahead chip
 * (go ahead, do it for me, arrange it), or "Next: …" (a need the resident mentioned earlier).
 */
const chatHint = (h) => {
  if (!h || typeof h !== 'object') return null;
  const out = {};
  if (h.pc) out.pc = str(h.pc, 20);
  if (['card', 'assist', 'custom'].includes(h.action)) out.action = h.action;
  if (h.need) out.need = str(h.need, 40);
  // What is filled in on the open card, so that typing a detail does not lose it
  if (h.draft && typeof h.draft === 'object' && h.draft.card && typeof h.draft.card === 'object') out.draft = { category_id: Number(h.draft.category_id) || 0, need: str(h.draft.need, 40), message: Number(h.draft.message) || 0, card: h.draft.card };
  return Object.keys(out).length ? out : null;
};

const photoList = (v) => (Array.isArray(v) ? v.filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, 6) : []);

async function currentConversation(user, fresh = false) {
  if (!fresh) {
    const c = await one('SELECT * FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1', [user.id]);
    if (c) return c;
  }
  return one('INSERT INTO conversations (user_id, society_id) VALUES ($1,$2) RETURNING *', [user.id, user.society_id]);
}

// One conversation: ?id= opens an earlier chat (only the resident's own), otherwise the latest one.
r.get('/conversation', async (req, res) => {
  mustBeActive(req.user);
  const conv = req.query.id
    ? await one('SELECT * FROM conversations WHERE id = $1 AND user_id = $2', [intParam(req.query.id), req.user.id])
    : await currentConversation(req.user);
  if (!conv) throw bad('Conversation not found');
  const messages = await many('SELECT * FROM messages WHERE conversation_id = $1 ORDER BY id', [conv.id]);
  res.json({ conversation: conv, messages: await forScreen(messages, req.user.society_id) });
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
            (SELECT body FROM messages WHERE conversation_id = c.id AND sender = 'ai' AND body <> '' ORDER BY id DESC LIMIT 1) AS last_reply,
            (SELECT count(*) FROM messages WHERE conversation_id = c.id AND request_id IS NOT NULL AND sender = 'system') AS raised
       FROM conversations c
      WHERE c.user_id = $1 AND EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id)
      ORDER BY c.updated_at DESC LIMIT $2`,
    [req.user.id, limit]);
  res.json({ conversations: rows });
});

/**
 * What the resident filled in, checked against the card it is for: values that make sense, a time that goes with its day,
 * and nothing necessary left empty.
 */
function filledCard(fields, values, photos = []) {
  const card = settleTime(fields, cleanCard(values || {}, fields), { strict: true });
  if (card.preferred_date && card.preferred_date < todayIST()) throw bad('That day is over. Please pick another one.');
  const missing = missingIn(fields, card, { photos });
  if (missing.length) throw bad(`Please fill in: ${missing.map(nameOf).join(', ')}`);
  return card;
}

/** A custom request without a plan in words: its details are the plan. */
const briefOf = (fields, card) => fields.filter((f) => f.type !== 'photo' && !isEmpty(card[f.key])).map((f) => `${nameOf(f)}: ${readable(f, card[f.key], { relative: false })}`).join('\n');

/** How the card in a message gets done: its own mechanism, or a Habrio Assistant when that is what was offered. */
const mechanismIn = (catalog, cat, m) => (m.ai_outcome === 'custom' ? customMechanism(catalog) : mechanismOf(catalog, cat));

/** What was filled in on a card before going on typing is kept in its message too, so it is still there when the card is opened again. */
async function keepDraft(conv, draft) {
  const m = draft?.message && await one(`SELECT * FROM messages WHERE id = $1 AND conversation_id = $2 AND request_id IS NULL AND ai_outcome IN ('service','custom')`, [draft.message, conv.id]);
  const cat = m && m.ai_payload?.category_id === draft.category_id && await one('SELECT * FROM categories WHERE id = $1', [draft.category_id]);
  if (!cat) return;
  const catalog = await loadCatalog();
  const card = cleanCard(draft.card, cardOf(catalog, cat, mechanismIn(catalog, cat, m)));
  await one('UPDATE messages SET ai_payload = ai_payload || $2::jsonb WHERE id = $1 RETURNING id', [m.id, JSON.stringify({ card, ...(card.what ? { custom_brief: card.what } : {}) })]);
}

/** The bookings a chat led to, as it shows them: what was booked, and where it stands now. */
async function raisedIn(messages, catalog) {
  const ids = [...new Set(messages.map((m) => m.request_id).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await many(`SELECT r.*, p.name AS provider_name FROM requests r LEFT JOIN providers p ON p.id = r.assigned_provider_id WHERE r.id = ANY($1)`, [ids]);
  const cats = await many('SELECT * FROM categories WHERE id = ANY($1)', [rows.map((x) => x.category_id).filter(Boolean)]);
  return new Map(rows.map((x) => {
    const cat = cats.find((c) => c.id === x.category_id);
    const custom = x.type === 'custom';
    const mech = custom ? customMechanism(catalog) : mechanismOf(catalog, cat);
    const behaviour = custom ? 'custom_request' : x.order_items?.length ? 'shop_delivery' : mech.behaviour;
    const details = cat ? cardOf(catalog, cat, mech).filter((f) => f.type !== 'photo' && !isEmpty(x.card_data?.[f.key])).map((f) => ({ key: f.key, label: nameOf(f), value: readable(f, x.card_data[f.key]) })) : [];
    return [x.id, { id: x.id, code: requestCode(x.id), title: x.title, status: x.status, behaviour, category_name: cat?.name || '', category_icon: cat?.icon || '', provider_name: x.provider_name || null,
      emergency: x.title.startsWith('EMERGENCY'), details, can_change: !custom && !x.order_items?.length && ['created', 'assigned'].includes(x.status) }];
  }));
}

/**
 * What the app needs to draw each message: its booking card, the price, the stores to open, and what was booked.
 * The handover note is for the Assistant, so it is not sent to the resident app.
 */
async function forScreen(messages, societyId) {
  const catalog = await loadCatalog();
  const raised = await raisedIn(messages, catalog);
  const ids = [...new Set(messages.map((m) => m.ai_payload?.category_id).filter(Boolean))];
  // An older card can point at a category that is switched off now: it is still drawn
  const [cats, subPrices] = ids.length
    ? await Promise.all([
      many('SELECT * FROM categories WHERE id = ANY($1)', [ids]),
      many(`SELECT category_id, name, pricing_policy FROM subcategories WHERE category_id = ANY($1) AND active AND pricing_policy <> ''`, [ids]),
    ])
    : [[], []];
  return Promise.all(messages.map(async ({ ai_payload, ...m }) => {
    const { handover, flow_state, trace, ...payload } = ai_payload || {};
    const out = { ...m, ai_payload: ai_payload ? payload : ai_payload, ...(raised.has(m.request_id) ? { request: raised.get(m.request_id) } : {}) };
    const cat = cats.find((c) => c.id === payload.category_id);
    if (!cat) return out;
    out.category_icon = cat.icon || '';
    if (['service', 'custom'].includes(m.ai_outcome)) {
      const mech = mechanismIn(catalog, cat, m);
      payload.fields = cardOf(catalog, cat, mech);
      // A price set for this query type (Categories → subcategory overrides) wins over the category's
      out.pricing = subPrices.find((s) => s.category_id === cat.id && s.name === payload.subcategory)?.pricing_policy || cat.pricing_policy || '';
      out.mechanism = mechanismInfo(mech);
    }
    if (payload.show_shops && !m.request_id) out.shops = await listShops(societyId, cat.id);
    return out;
  }));
}

r.get('/shops', async (req, res) => {
  mustBeActive(req.user);
  res.json({ shops: await listShops(req.user.society_id, Number(req.query.categoryId) || null) });
});

/**
 * The order card of a store: how to pay, and what else a delivery of this kind needs. An order is always a delivery,
 * also from a shop whose other work is booked another way.
 */
async function orderFields(cat) {
  if (cat?.mechanism_info.behaviour === 'shop_delivery') return cat.fields;
  const { mechs } = await loadCatalog();
  return cardFor(null, mechs.find((m) => m.behaviour === 'shop_delivery' && m.active) || { behaviour: 'shop_delivery' });
}

r.get('/shops/:id', async (req, res) => {
  mustBeActive(req.user);
  const menu = await shopMenu(req.user.society_id, intParam(req.params.id));
  const cats = await getSocietyCategories(req.user.society_id);
  const asked = cats.find((c) => c.id === Number(req.query.categoryId) && c.mechanism_info.behaviour === 'shop_delivery');
  const cat = asked || cats.find((c) => c.id === menu.shop.category_id);
  res.json({ ...menu, categoryId: cat?.id || null, pricing: cat?.pricing_policy || '', fields: await orderFields(cat) });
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

  const hint = chatHint(req.body.hint);
  await keepDraft(conv, hint?.draft);
  const ai = await routeMessage({ societyId: req.user.society_id, userId: req.user.id, conversationId: conv.id, text, photos, history, hint });
  // One message can hold several needs: each cart (one per shop) and each set of places is its own message, so
  // each can be ordered on its own; the conversation goes on in the last one. ai.photos holds every photo sent
  // about this need; they go onto the card automatically.
  const { before = [], ...main } = ai;
  const minutes = await getSetting('custom_response_minutes', 120);
  const saved = [];
  for (const part of [...before, main]) {
    if (part.outcome === 'custom' || part.outcome === 'self_service') part.response_minutes = minutes;
    saved.push(await one(
      `INSERT INTO messages (conversation_id, sender, body, ai_outcome, ai_payload) VALUES ($1,'ai',$2,$3,$4) RETURNING *`,
      [conv.id, part.reply || '', part.outcome, JSON.stringify(part)]));
  }
  await one('UPDATE conversations SET updated_at = now() WHERE id = $1 RETURNING id', [conv.id]);
  const aiMsg = saved.at(-1);
  const extra = main.outcome === 'emergency' ? await alertAssistant(req.user, conv, aiMsg, main) : [];
  const shown = await forScreen([...saved.slice(0, -1), extra[0] || aiMsg], req.user.society_id);
  res.json({ messages: [userMsg, ...shown, ...extra.slice(1)] });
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

// One nearby place with its price list (view only: residents go themselves, or ask the Assistant in the chat)
r.get('/places/:id', async (req, res) => {
  mustBeActive(req.user);
  const place = (await getSocietyPlaces(req.user.society_id)).find((p) => p.id === intParam(req.params.id));
  if (!place) throw bad('Place not found');
  res.json({ place: { ...place, items: (await placeItems([place.id])).get(place.id) || [] } });
});

r.get('/places', async (req, res) => {
  mustBeActive(req.user);
  const places = await getSocietyPlaces(req.user.society_id);
  const q = str(req.query.q, 80).toLowerCase();
  res.json({ places: q ? places.filter((p) => `${p.name} ${p.kind} ${p.tags}`.toLowerCase().includes(q)) : places });
});

// Raise a booking, an order or a custom request. The resident always confirms: the AI never creates one by itself.
//   A delivery order goes straight to its shop (assigned automatically); the Assistant confirms it with the shop.
//   A custom request keeps the service charge the resident saw in the chat; the Assistant can still revise it.
r.post('/requests', async (req, res) => {
  mustBeActive(req.user);
  const type = req.body.type === 'custom' ? 'custom' : 'booking';
  const sourceMessageId = req.body.messageId ? Number(req.body.messageId) : null;
  let title = str(req.body.title, 80);
  let photos = photoList(req.body.photos);

  let msg = null;
  if (sourceMessageId) {
    msg = await one(
      `SELECT m.* FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1 AND c.user_id = $2`,
      [sourceMessageId, req.user.id]);
    if (msg?.request_id) throw bad('A request was already raised from this message');
  }

  let category = null;
  let cardData = {};
  let brief = str(req.body.brief, 1600);
  let order = null;
  let shop = null;
  if (type === 'booking') {
    if (req.body.providerId) order = await priceCart(req.user.society_id, Number(req.body.providerId), req.body.cart);
    category = (await getSocietyCategories(req.user.society_id)).find((c) => c.id === Number(req.body.categoryId));
    if (!category) throw bad('This service is not available in your society right now. Ask Habrio in the chat and the team will arrange it.');
    const values = { ...(req.body.cardData || {}) };
    // What was ordered from a store is the list
    if (order) values.items = order.lines.map((l) => `${l.qty} × ${l.name}${l.unit ? ` (${l.unit})` : ''}`);
    photos = photos.concat(photoList(values.photos));
    cardData = filledCard(order ? await orderFields(category) : category.fields, values, photos);
    // A delivery goes straight to a shop: the one ordered from, or the only partner shop for it
    if (order || category.mechanism_info.behaviour === 'shop_delivery') {
      shop = order ? { id: order.shop.id, name: order.shop.name } : await shopForOrder(req.user.society_id, category.id, msg?.ai_payload?.shop?.id);
    }
    title = title || (order ? `Order from ${order.shop.name}` : category.name);
  } else {
    // Something for a Habrio Assistant. From the chat it comes as a card, and what is on it is the plan
    const cat = msg?.ai_outcome === 'custom' && await one('SELECT * FROM categories WHERE id = $1', [msg.ai_payload?.category_id || null]);
    const catalog = await loadCatalog();
    const fields = cat ? cardOf(catalog, cat, customMechanism(catalog)) : [];
    cardData = fields.length ? filledCard(fields, req.body.cardData, photos) : {};
    brief = str(cardData.what, 1600) || briefOf(fields, cardData) || brief;
    if (!brief) throw bad('Please describe what you need');
  }
  if (!title) title = brief.slice(0, 60) || 'Custom request';

  const urgency = msg?.ai_payload?.urgency === 'urgent' || req.body.urgent ? 'urgent' : 'normal';
  const mech = msg?.ai_payload?.mechanism || category?.mechanism_info || null;
  // The service charge the resident saw on the custom request card (set by the AI from the pricing guide)
  const p = type === 'custom' ? msg?.ai_payload?.price : null;
  const price = p && Number(p.amount) > 0 ? { amount: Math.round(Number(p.amount)), basis: str(p.basis, 160) } : null;
  const orderNote = str(req.body.orderNote, 500);
  const code = (id) => requestCode(id);
  const doneNote = type === 'custom' ? 'Custom request' : mech?.behaviour === 'provider_request' ? 'Request' : shop || order || mech?.behaviour === 'shop_delivery' ? 'Order' : 'Booking';
  const noteFor = (id) => {
    if (type === 'custom') {
      return price
        ? `Custom request ${code(id)} raised (service charge ₹${price.amount}). A Habrio Assistant will pick it up and call you if anything needs confirming.`
        : `Custom request ${code(id)} raised. A Habrio Assistant will confirm the plan and the service charge with you before starting.`;
    }
    if (shop) return `Order ${code(id)} sent to ${shop.name}. Your Habrio Assistant confirms the items with them and checks with you before any change.`;
    if (doneNote === 'Order') return `Order ${code(id)} created. Your Habrio Assistant will pick a shop and confirm the items with you.`;
    if (mech?.behaviour === 'provider_request') return `Request ${code(id)} sent. Your Habrio Assistant will find a suitable provider${mech.response ? ` (${mech.response.toLowerCase()})` : ''} and set up a call or visit.`;
    return `Booking ${code(id)} created. Your Habrio Assistant will assign a provider, and you will see who is coming on the tracking page.`;
  };
  const slaMinutes = type === 'custom' ? await getSetting('custom_response_minutes', 120) : category.sla_minutes;
  const aiBrief = type === 'custom' ? brief
    : order ? `Ordered from the menu of ${order.shop.name}. Confirm stock and delivery with the shop.${orderNote ? ` Note from the resident: ${orderNote}` : ''}`
      : str(msg?.ai_payload?.handover?.summary || msg?.ai_payload?.reply || brief, 2000);

  let noted = null;
  const created = await tx(async (db) => {
    const reqRow = await one(
      `INSERT INTO requests (type, society_id, household_id, resident_id, category_id, subcategory, title, card_data,
                             ai_brief, photos, priority, sla_due_at, conversation_id, source_message_id, route,
                             preferred_provider_id, order_items, order_note, quote_premium, quote_note, quote_status, quote_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + ($12 || ' minutes')::interval, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22) RETURNING *`,
      [type, req.user.society_id, req.user.household_id, req.user.id, category?.id || (type === 'custom' ? msg?.ai_payload?.category_id || null : null),
        msg?.ai_payload?.subcategory || null, title, JSON.stringify(cardData), aiBrief,
        JSON.stringify([...new Set(photos)]), urgency, String(slaMinutes), msg?.conversation_id || null, msg?.id || null, JSON.stringify(msg?.ai_payload?.route || {}),
        shop?.id || null, JSON.stringify(order?.lines || []), orderNote,
        price?.amount ?? null, price ? `Shown in the chat: ${price.basis}` : null, price ? 'accepted' : 'none', price ? 'ai' : 'assistant'], db);
    await logEvent(db, reqRow.id, req.user, { event: 'status', to: 'created', note: `${doneNote} created${mech?.name ? ` (${mech.name})` : ''}${price ? `; service charge ₹${price.amount} accepted in the chat` : ''}` });
    let row = reqRow;
    if (shop) {
      // Straight to the shop: the Assistant's job is to confirm it with them, not to pick
      row = await one('UPDATE requests SET assigned_provider_id = $2, status = $3, updated_at = now() WHERE id = $1 RETURNING *', [reqRow.id, shop.id, 'assigned'], db);
      await logEvent(db, reqRow.id, null, { event: 'status', from: 'created', to: 'assigned', note: `Sent to ${shop.name} automatically` });
    }
    if (msg) {
      await one('UPDATE messages SET request_id = $1 WHERE id = $2 RETURNING id', [reqRow.id, msg.id], db);
      noted = await one(`INSERT INTO messages (conversation_id, sender, body, request_id) VALUES ($1,'system',$2,$3) RETURNING *`, [msg.conversation_id, noteFor(reqRow.id), reqRow.id], db);
    }
    return row;
  });
  if (msg) {
    // The need this card was about is finished: the chat goes on with the next one. Never in the way of the request itself.
    try { await confirmNeed(msg.ai_payload?.need?.id, created.id); } catch (err) { console.error('[chat] need not marked as confirmed:', err.message); }
  }
  // The chat shows the confirmation where the card was
  const [message] = noted ? await forScreen([noted], req.user.society_id) : [null];
  res.json({ request: { ...created, code: requestCode(created.id) }, message });
});

r.get('/requests', async (req, res) => {
  const rows = await many(
    `SELECT r.id, r.type, r.title, r.status, r.priority, r.quote_status, r.created_at, r.updated_at,
            r.card_data->>'preferred_date' AS preferred_date, r.card_data->>'time_window' AS time_window,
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
  const cat = (await getSocietyCategories(req.user.society_id)).find((c) => c.id === request.category_id);
  if (!cat) throw bad('This category is no longer available');
  const cardData = filledCard(cat.fields, req.body.cardData, request.photos || []);
  await tx(async (db) => {
    await one('UPDATE requests SET card_data = $2, updated_at = now() WHERE id = $1 RETURNING id', [id, JSON.stringify(cardData)], db);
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

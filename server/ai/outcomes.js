// What Habrio can answer with (a card, a cart, places, an offer, an emergency, a plain reply), and the words around it.
import { saysMoreThan, endWithQuestion } from './rules.js';
import { mechanismOf } from './knowledge.js';
import { EMERGENCY_DEFAULTS, EMERGENCY_FALLBACK } from '../lib/catalog.js';
import { isEmpty, nameOf, readable } from '../lib/cards.js';
import { mechanismInfo, shortName } from './env.js';

export { shortName };

export const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const text = (v, n = 300) => (v && String(v).trim() && String(v) !== 'null' ? String(v).trim().slice(0, n) : '');

const clip = (v, n) => { const t = text(v, 400); return t.length > n ? `${t.slice(0, n - 1).trim()}…` : t; };

export const listWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : xs[0] || '');

// "Hi" or "what can you do?": what Habrio does, in a couple of sentences. Nothing to pick from: the resident says
// what they need, and chips appear later, only where they help answer a question.
export const GREETING = 'Hi! I am Habrio. I can get groceries, medicines and food delivered from shops nearby, book home services like a plumber, an electrician, cleaning or a maid, point you to good places close by, and have a Habrio Assistant arrange almost anything else for you. What do you need?';

/** A chip that does something: "card" (go ahead), "assist" (have an Assistant do it), "custom" (yes, arrange it). */
export const go = (label, kind = 'card') => ({ label, kind });

/** "need a cook" → "a cook": a need as a chip names it, without the asking. */
const needLabel = (s) => String(s || '').replace(/^\s*(i\s+)?(also\s+)?(need|want|would like|am looking for|looking for|require|get me|get|book|find|order)\s+(to\s+)?/i, '').trim();

/** "Next: a cook": take up the next need the resident mentioned, when they are ready. */
export const nextChip = (n) => ({ label: `Next: ${clip(needLabel(n.summary), 32) || 'the next one'}`, kind: 'next', need: n.id, ...(n.pc ? { pc: n.pc } : {}) });

// Once one of these is on screen, the need is done for now, so the next one waiting is offered
export const NEXT_AFTER = ['service', 'custom', 'cart', 'self_service', 'chat', 'out_of_scope'];

export function routeFromPc(catalog, pcCode, confidence, summary = '') {
  const pc = catalog.pcByCode.get(pcCode);
  const qc = catalog.qcByCode.get(pc.qc_code);
  const mech = mechanismOf(catalog, pc);
  return {
    qc_code: pc.qc_code || null, qc_name: qc?.name || null, pc: pc.id, pc_code: pc.code, pc_name: pc.name,
    mechanism: mech.code, mechanism_name: mech.name, behaviour: mech.behaviour, confidence, summary: text(summary, 120),
  };
}

/** "Plumber: kitchen tap leaking": the service, then what the resident said it is about. */
export function titleFor(pc, route, card, given) {
  if (given) return given;
  if (!route || !pc) return '';
  const about = ['problem', 'issue', 'need', 'scope', 'brief'].map((k) => card?.[k]).find((v) => v && typeof v === 'string')
    || (Array.isArray(card?.tasks) ? card.tasks.join(', ') : '') || (saysMoreThan(route.summary, pc) ? route.summary : '');
  const short = String(about).replace(/\s+/g, ' ').trim();
  return `${shortName(pc.name)}${short ? `: ${short.length > 40 ? `${short.slice(0, 39)}…` : short}` : ''}`.slice(0, 80);
}

/** What every answer carries, whatever it is. */
const blank = () => ({ route: null, category_id: null, category_name: null, subcategory: null, card: {}, title: '', urgency: 'normal', suggestions: [], input_hint: null, ask_photo: false, pending: null });

export function baseResult(env, { route, pc, card = {}, urgency = 'normal', title = '', service = null }) {
  return {
    ...blank(), route, category_id: pc?.id || null, category_name: pc?.name || null, card, title: titleFor(pc, route, card, title), urgency,
    subcategory: (env.catalog.subsByPc.get(pc?.id) || []).some((s) => s.name === service) ? service : null,
    mechanism: pc ? mechanismInfo(mechanismOf(env.catalog, pc)) : null,
  };
}

export const sameCard = (a = {}, b = {}) => {
  const canon = (c) => JSON.stringify(Object.keys(c).filter((k) => !isEmpty(c[k])).sort().map((k) => [k, c[k]]));
  return canon(a) === canon(b);
};

/** The service charge the AI set from the pricing guide: a sane amount and the line it used, or nothing. */
export function cleanPrice(p) {
  const amount = Number(p?.amount);
  if (!p || !(amount > 0) || amount > 20000) return null;
  return { amount: Math.round(amount), basis: text(p.basis, 160) || 'From the Habrio pricing guide' };
}

/** A cart from one shop the AI matched the resident's list against. Items and prices always come from the menu. */
export function cartFrom(rawCart, shops = []) {
  if (!rawCart || typeof rawCart !== 'object') return null;
  const shop = shops.find((s) => s.id === Number(rawCart.shop_id) && s.items.length);
  if (!shop) return null;
  const lines = [];
  for (const it of Array.isArray(rawCart.items) ? rawCart.items : []) {
    const item = shop.items.find((i) => i.id === Number(it?.item_id));
    if (!item) continue;
    const qty = Math.max(1, Math.min(99, Math.round(Number(it.qty) || 1)));
    const line = lines.find((l) => l.id === item.id);
    if (line) line.qty = Math.min(99, line.qty + qty);
    else lines.push({ id: item.id, name: item.name, unit: item.unit, price: item.price, qty });
  }
  if (!lines.length) return null;
  const notFound = (Array.isArray(rawCart.not_found) ? rawCart.not_found : []).map((x) => text(x, 60)).filter(Boolean).slice(0, 10);
  return { shop: { id: shop.id, name: shop.name, distance_m: shop.distance_m ?? null }, lines, total: lines.reduce((t, l) => t + l.price * l.qty, 0), not_found: notFound, pc_code: shop.pc_code || null };
}

/** Every cart the AI filled (one per shop; two carts for the same shop are one), checked against the menus. */
export function cartsFrom(raw, shops) {
  const list = Array.isArray(raw?.carts) ? raw.carts : raw?.cart ? [raw.cart] : [];
  const out = [];
  for (const c of list) {
    const cart = cartFrom(c, shops);
    if (!cart) continue;
    const same = out.find((o) => o.shop.id === cart.shop.id);
    if (!same) { out.push(cart); continue; }
    for (const l of cart.lines) {
      const line = same.lines.find((x) => x.id === l.id);
      if (line) line.qty = Math.min(99, line.qty + l.qty);
      else same.lines.push(l);
    }
    same.not_found = [...new Set([...same.not_found, ...cart.not_found])];
    same.total = same.lines.reduce((t, l) => t + l.price * l.qty, 0);
  }
  return out;
}

/** The same items and quantities (and the same things missing) as the cart already shown for that shop. */
export const sameCartLines = (a, b) => {
  if (!b?.lines) return false;
  const key = (c) => JSON.stringify([c.lines.map((l) => `${l.id}x${l.qty}`).sort(), [...(c.not_found || [])].sort()]);
  return key(a) === key(b);
};

/** One cart as its own message. It carries its shop's provider category, so the order lands in the right place. */
export function cartOutcome(env, { cart, r, route, reply }) {
  const { pc_code: code, ...clean } = cart;
  const pc = code && code !== route.pc_code ? env.catalog.pcByCode.get(code) : null;
  const own = pc ? baseResult(env, { route: routeFromPc(env.catalog, code, route.confidence, route.summary), pc }) : r;
  // The cart is what this message holds: no card fields (which may list items for other shops too)
  return { ...own, outcome: 'cart', phase: 'done', cart: clean, card: {}, reply, title: `Order from ${cart.shop.name}` };
}

/** The shop a list order goes to, when there is exactly one for it (the Assistant picks otherwise). */
export const shopFor = (shops = []) => (shops.length === 1 ? { id: shops[0].id, name: shops[0].name } : null);

// Words that fit any place: a pooja store is no answer to "a good salon for a haircut"
const ANY_PLACE = new Set(['for', 'and', 'the', 'near', 'nearby', 'here', 'good', 'best', 'local', 'shop', 'shops', 'store', 'stores', 'item', 'items', 'service', 'services', 'place', 'places', 'recommendation', 'home', 'need', 'get', 'where', 'which', 'with', 'walk']);

export function placesByKeyword(places, wanted) {
  const w = new Set(String(wanted).toLowerCase().match(/[a-z]+/g)?.filter((x) => x.length > 2 && !ANY_PLACE.has(x)).map((x) => x.replace(/(ing|ers|er|es|s)$/, '')));
  return places.map((p) => ({ p, s: String(`${p.name} ${p.kind} ${p.tags}`).toLowerCase().match(/[a-z]+/g)?.filter((x) => w.has(x.replace(/(ing|ers|er|es|s)$/, ''))).length || 0 }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.p);
}

/** The plan of a custom request in plain words, when the AI wrote none: what they said, and the details that adds to it. */
export function briefFrom(said, card, fields) {
  const heard = said.join(' ').toLowerCase();
  const known = fields.filter((f) => !isEmpty(card[f.key]) && f.type !== 'photo' && ![].concat(card[f.key]).every((v) => heard.includes(String(v).toLowerCase()))).map((f) => `${nameOf(f)}: ${readable(f, card[f.key], { relative: false })}`);
  return [...said.slice(-3), ...known].join('. ').slice(0, 1500);
}

/** The note the Habrio Assistant acts on: built from what was collected, so every request has one. */
export function cleanHandover(h, said, out) {
  const { card = {}, fields = [], pc = null, route = null, missing = [], price = null } = out;
  const known = fields.filter((f) => f.type !== 'photo' && !isEmpty(card[f.key])).map((f) => `${nameOf(f)}: ${readable(f, card[f.key], { relative: false })}`);
  const list = (v) => (Array.isArray(v) ? v.map((x) => text(x)).filter(Boolean).slice(0, 10) : []);
  const when = fields.filter((f) => ['preferred_date', 'time_window'].includes(f.key) && !isEmpty(card[f.key])).map((f) => readable(f, card[f.key], { relative: false })).join(', ');
  const next = route?.behaviour === 'provider_request' ? `Find a suitable provider for ${pc?.name} within 1–2 days and set up a call or visit with the resident`
    : route?.behaviour === 'shop_delivery' ? 'Confirm the items and the bill with the shop, and check with the resident before any change'
      : pc ? `Match a provider for ${pc.name}${route?.mechanism_name ? ` (${route.mechanism_name})` : ''} and confirm the slot with the resident` : 'Call the resident to understand the need';
  return {
    summary: text(h?.summary) || out.title || text(said[0]),
    details: [...known, ...said.map((s) => `Resident said: ${text(s)}`)].slice(0, 12),
    timing: text(h?.timing) || when || null,
    budget: text(h?.budget) || text(card.budget) || null,
    price: price ? `Service charge agreed in the chat: ₹${price.amount} (${price.basis})` : null,
    next_actions: list(h?.next_actions).length ? list(h.next_actions) : [next],
    open_questions: list(h?.open_questions).length ? list(h.open_questions) : [...missing.map((f) => `${nameOf(f)}?`), ...(price ? [] : route && !['live_booking', 'shop_delivery'].includes(route.behaviour) ? ['Confirm the service charge with the resident'] : [])],
  };
}

export const chatOutcome = (reply) => ({ ...blank(), outcome: 'chat', phase: 'chat', reply });

export const outOfScope = (env) => ({ ...blank(), outcome: 'out_of_scope', phase: 'done', reply: env.ctx.out_of_scope_text || 'That is outside what Habrio does. I can help with anything for your home.' });

export function emergencyOutcome(env, { route, pc }) {
  const info = EMERGENCY_DEFAULTS[pc.code] || EMERGENCY_FALLBACK;
  const r = baseResult(env, { route, pc, urgency: 'urgent', title: `EMERGENCY: ${pc.name}`.slice(0, 80) });
  const said = [env.text].filter(Boolean);
  // Numbers and steps come from the app, never from the AI; the words stay short and calm
  return { ...r, outcome: 'emergency', phase: 'done', reply: `${info.headline}. Please call the number below right now and follow the steps. I am alerting the Habrio Assistant so someone follows up with you.`,
    emergency: info, urgency: 'urgent', custom_brief: said.join('. '), handover: cleanHandover(null, said, { title: r.title, pc, route }) };
}

/**
 * An offer to have a Habrio Assistant do it, as a custom request. Nothing is raised until the resident says yes
 * (in words, or with the "Yes, please" chip); then the conversation continues as a custom request for `pcCode`
 * (the catch-all custom category unless a provider category is given).
 */
export function customOffer(env, { reply, brief, pcCode = null, qc = null }) {
  const pc = pcCode ? env.catalog.pcByCode.get(pcCode) : pureCustom(env.catalog);
  const lead = text(reply, 900) || 'A Habrio Assistant can arrange this for you.';
  return {
    ...blank(), outcome: 'follow_up', phase: 'offer',
    reply: endWithQuestion(lead, /\?\s*$/.test(lead) ? null : 'Shall I set that up?'),
    // A yes-or-no question: the two answers as chips
    suggestions: pc ? [go('Yes, please', 'custom'), { label: 'No, thanks', kind: 'say' }] : [],
    pending: pc ? { kind: 'offer', mode: 'custom', pc: pc.code, qc: qc || pc.qc_code || null, need: text(brief, 200) } : null,
  };
}

/** The catch-all provider category for unusual requests (the "Pure Custom Request" one, or any custom-request one). */
export function pureCustom(catalog) {
  const customs = catalog.pcs.filter((p) => mechanismOf(catalog, p).behaviour === 'custom_request');
  return customs.find((p) => p.code === 'PC105') || customs.find((p) => /custom/i.test(p.name)) || customs[0] || null;
}

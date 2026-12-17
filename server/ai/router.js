// Habrio's concierge brain. One resident message goes in; one or more structured outcomes come out, because one
// message can hold several needs ("milk, eggs and fish" is a cart from each of two shops). The app draws cards from
// them and the AI never creates a booking by itself.
//
//   message ─▶ 1. UNDERSTAND  a natural reply; answers questions about Habrio; works out each need in the message:
//                             broad area (query category) → who should do it (provider category), or a gap
//                             no provider category covers (custom request, coming soon, or not offered).
//              2. PLAN        several needs: things to buy become one cart per shop, all shown at once; places to
//                             go are shown at once; anything that needs a conversation (a booking, a request, an
//                             errand) comes one at a time, and the rest wait in a queue offered as "Next: …".
//              3. CONCIERGE   the provider category is known: talks it through like a person would
//              4. RULES       decide: ask, offer to go ahead, or show the card (rules.js). The card appears only
//                             when the resident asks for it: the go-ahead chip, a yes to the offer, "book it".
//              5. RESOLVER    the exception agent, when the rest gets stuck (exception.js), then a keyword fallback
//
// Suggestion chips sit under Habrio's question like the follow-ups in Claude or Gemini: optional, few, and only when
// they help the resident answer (never on a greeting). The go-ahead chip appears only when it is conclusive.
// The catalogue (query categories, provider categories, fulfilment mechanisms) is edited in the admin dashboard.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { many, one } from '../db.js';
import { callGeminiJSON } from './gemini.js';
import {
  loadCatalog, outcomeFor, mechanismOf, customMechanism, cardSchemaFor, catalogIndex, mechanismsIndex, categoryBrief, qcBrief, fieldsBrief, shopsWithMenus, placeItems,
  MEETING_CHOICES,
} from './knowledge.js';
import { understandPrompt, conciergePrompt } from './prompts.js';
import { resolveException } from './exception.js';
import { EMERGENCY_DEFAULTS, EMERGENCY_FALLBACK } from '../lib/catalog.js';
import {
  limitsFrom, readTopic, transcript, cleanCard, resolveSchema, isEmpty, missingRequired, cardDefaults, stuckFields,
  withoutQuestions, endWithQuestion, assignPending, keywordRoute, keywordCard, questionFor, looksUrgent, routeCertainty, emergencySign, listPrompt,
  isYes, saysGoAhead, nextStep, conclusive, cleanSuggestions, splitPlan, similarText, claimsDone,
} from './rules.js';

export { cleanCard, resolveSchema };

/** The AI context that residents get: the latest published version. */
async function getPublishedContext() {
  const row = await one(`SELECT * FROM ai_context_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1`);
  return row ? { version: row.version, content: row.content } : { version: 0, content: {} };
}

/** Provider categories that are offered in a society (active and switched on), each with its full booking card. */
export async function getSocietyCategories(societyId) {
  const [catalog, rows] = await Promise.all([
    loadCatalog(),
    many('SELECT category_id FROM society_categories WHERE society_id = $1 AND enabled', [societyId]),
  ]);
  const on = new Set(rows.map((r) => r.category_id));
  return catalog.pcs.filter((pc) => on.has(pc.id)).map((pc) => ({
    ...pc,
    subcategories: (catalog.subsByPc.get(pc.id) || []).map((s) => s.name),
    card_schema: cardSchemaFor(catalog, pc),
    mechanism_info: mechanismInfo(mechanismOf(catalog, pc)),
  }));
}

export async function getSocietyPlaces(societyId) {
  return many(
    `SELECT id, name, kind, tags, distance_m, timings, delivers FROM places
      WHERE society_id = $1 AND active ORDER BY distance_m NULLS LAST, name LIMIT 80`,
    [societyId],
  );
}

/** What the resident app needs to know about a mechanism to draw its card. */
export const mechanismInfo = (m) => (m ? {
  code: m.code, name: m.name, behaviour: m.behaviour, message: m.resident_message || '', fee: m.fee === null || m.fee === undefined ? null : Number(m.fee),
  fee_note: m.fee_note || '', response: m.response_text || '',
} : null);

async function photoPart(url) {
  try {
    const file = path.join(config.uploadDir, path.basename(String(url)));
    const data = await fs.readFile(file);
    const ext = path.extname(file).toLowerCase();
    const mimeType = { '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic', '.gif': 'image/gif' }[ext] || 'image/jpeg';
    return { inlineData: { mimeType, data: data.toString('base64') } };
  } catch {
    return null;
  }
}

const AI_BUDGET_MS = Number(process.env.AI_BUDGET_MS) || 45000; // all AI calls for one message must finish within this
const MAX_EXPLORE_TURNS = 5; // loop guard: turns of open conversation about one need before the exception agent helps decide
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v, n = 300) => (v && String(v).trim() && String(v) !== 'null' ? String(v).trim().slice(0, n) : '');
const clip = (v, n) => { const t = text(v, 400); return t.length > n ? `${t.slice(0, n - 1).trim()}…` : t; };
const shortName = (name) => String(name || '').replace(/\s*\(.*\)\s*$/, '');
const listWords = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : xs[0] || '');
const newNeedId = () => Math.random().toString(36).slice(2, 8);

// "Hi" or "what can you do?": what Habrio does, in a couple of sentences. Nothing to pick from: the resident says
// what they need, and chips appear later, only where they help answer a question.
const GREETING = 'Hi! I am Habrio. I can get groceries, medicines and food delivered from shops nearby, book home services like a plumber, an electrician, cleaning or a maid, point you to good places close by, and have a Habrio Assistant arrange almost anything else for you. What do you need?';

// The go-ahead chip: going ahead with this provider category, shown only when it is conclusive that the resident
// wants it (rules.js conclusive()). While Habrio asks: "Book now" skips the rest. When it offers: "Yes, book it".
const NOW_LABEL = { live_booking: 'Book now', provider_request: 'Send request now', shop_delivery: 'Order now', custom_request: 'Arrange it now' };
const YES_LABEL = { live_booking: 'Yes, book it', provider_request: 'Yes, send the request', shop_delivery: 'Yes, order it', custom_request: 'Yes, arrange it' };
/** The button on each card that sends it: nothing is booked, ordered or sent until the resident taps it. */
const CONFIRM_LABEL = { live_booking: 'Confirm booking', provider_request: 'Send request', shop_delivery: 'Place order', custom_request: 'Send to a Habrio Assistant' };
const OFFER_QUESTION = {
  live_booking: 'Shall I book it?',
  provider_request: 'Shall I ask your Habrio Assistant to find someone?',
  shop_delivery: 'Shall I send this to the shop?',
  custom_request: 'Shall I ask a Habrio Assistant to take it up?',
};
/** A chip that does something: "card" (go ahead), "assist" (have an Assistant do it), "custom" (yes, arrange it). */
const go = (label, kind = 'card') => ({ label, kind });
/** "need a cook" → "a cook": a need as a chip names it, without the asking. */
const needLabel = (s) => String(s || '').replace(/^\s*(i\s+)?(also\s+)?(need|want|would like|am looking for|looking for|require|get me|get|book|find|order)\s+(to\s+)?/i, '').trim();
/** "Next: a cook": take up the next need the resident mentioned, when they are ready. */
const nextChip = (n) => ({ label: `Next: ${clip(needLabel(n.summary), 32) || 'the next one'}`, kind: 'next', need: n.id, ...(n.pc ? { pc: n.pc } : {}) });
// Once one of these is on screen, the need is done for now, so the next one waiting is offered
const NEXT_AFTER = ['service', 'custom', 'cart', 'self_service', 'chat', 'out_of_scope'];

// ---------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------

async function buildEnv({ societyId, userId, history, photos, said, contextOverride, offline = false }) {
  const published = await getPublishedContext();
  const [society, catalog, enabledRows, places, settingRows, recentRequests, providerRows] = await Promise.all([
    one('SELECT * FROM societies WHERE id = $1', [societyId]),
    loadCatalog(),
    many('SELECT category_id FROM society_categories WHERE society_id = $1 AND enabled', [societyId]),
    getSocietyPlaces(societyId),
    many(`SELECT key, value FROM settings WHERE key LIKE 'ai\\_%'`),
    userId ? many('SELECT title, status, created_at FROM requests WHERE resident_id = $1 ORDER BY created_at DESC LIMIT 5', [userId]) : [],
    many(`SELECT p.name, p.ai_context, pc.category_id FROM providers p
            JOIN provider_societies ps ON ps.provider_id = p.id AND ps.society_id = $1
            JOIN provider_categories pc ON pc.provider_id = p.id
           WHERE p.status = 'active' ORDER BY p.id LIMIT 200`, [societyId]),
  ]);
  const env = {
    ctx: contextOverride || published.content, published, society, societyId, catalog, places, recentRequests, history, photos, text: said.trim(),
    enabledIds: new Set(enabledRows.map((r) => r.category_id)),
    limits: limitsFrom(Object.fromEntries(settingRows.map((r) => [r.key, r.value]))),
    providersByCat: providerRows.reduce((m, r) => ((m[r.category_id] ||= []).push(r), m), {}),
    shops: [], menus: new Map(),
    useAI: !offline && Boolean(config.aiProvider), trace: [], errors: [],
    // All AI calls for one message share this budget; after it the rules and keyword fallback answer
    deadline: Date.now() + AI_BUDGET_MS,
  };
  env.index = catalogIndex(catalog, env.enabledIds);
  env.mechanisms = mechanismsIndex(catalog);
  return env;
}

/**
 * Handle one resident message.
 * @param {object} p
 * @param {number} p.societyId
 * @param {number|null} p.userId
 * @param {number|null} p.conversationId
 * @param {string} p.text
 * @param {string[]} p.photos  uploaded photo URLs
 * @param {Array} p.history  earlier messages, oldest first
 * @param {{pc?: string, action?: 'card'|'assist'|'custom', need?: string}|null} p.hint  a tap: a provider category (a
 *        tile, or a suggested answer that leads to one), a go-ahead chip ("card": show the card, "assist": a Habrio
 *        Assistant should do it, "custom": yes, arrange it as a custom request), or "Next: …" (a need waiting its turn)
 * @param {object} [p.contextOverride]  AI context content to test (admin test chat)
 * @param {boolean} [p.isTest]
 * @returns the outcome; `before` holds any messages shown ahead of it in the same turn (a cart per shop, places)
 */
export async function routeMessage({ societyId, userId = null, conversationId = null, text: said = '', photos = [], history = [], hint = null, contextOverride, isTest = false }) {
  const started = Date.now();
  const env = await buildEnv({ societyId, userId, history, photos, said, contextOverride });

  let result;
  try {
    result = await converse(env, { hint });
  } catch (err) {
    // Last line of defence: whatever went wrong, the resident still gets a way forward
    console.error('[ai] conversation failed:', err);
    env.errors.push(err.message);
    env.trace.push({ stage: 'crash', note: err.message });
    result = customOffer(env, { reply: 'I could not work that out on my own. A Habrio Assistant can look into it for you.', brief: env.text || 'See photos', topic: readTopic(history) });
  }
  const before = Array.isArray(result.before) ? result.before.filter(Boolean) : [];
  delete result.before;
  const engine = result.engine || (env.useAI && !env.errors.length ? config.geminiModel : env.useAI ? `${config.geminiModel} + fallback` : 'fallback');
  const topicPhotos = [...new Set([...(result.new_topic ? [] : readTopic(history).photos), ...photos])].slice(-6);
  result.queue ||= [];
  for (const m of [...before, result]) {
    m.suggestions ||= [];
    m.photos = topicPhotos;
    m.engine = engine;
    m.queue = result.queue;
  }
  // A need is done for now (a card, a cart, places, an answer) and another is waiting: offer it, never start it unasked.
  // Not when Habrio has just asked something with suggested answers: that question comes first.
  if (result.queue.length && NEXT_AFTER.includes(result.outcome) && !result.suggestions.some((c) => ['say', 'next'].includes(c.kind))) {
    result.suggestions = [...result.suggestions, nextChip(result.queue[0])];
  }
  result.trace = env.trace;
  if (env.errors.length) result.ai_error = env.errors.join(' | ').slice(0, 400);
  if (before.length) result.before = before;

  await one(
    `INSERT INTO ai_logs (user_id, conversation_id, context_version, is_test, input_text, photo_count, output, engine, latency_ms, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [userId, conversationId, contextOverride ? null : env.published.version, isTest, said || '', photos.length, JSON.stringify(result), engine, Date.now() - started, result.ai_error || null],
  );
  return result;
}

/**
 * Only the first step (who should do this?), for checking routing against example messages. Nothing is saved.
 * Returns { status: 'resolved'|'asked'|'other', pc, confidence, candidates }.
 */
export async function previewRoute({ societyId, text: said, offline = false }) {
  const env = await buildEnv({ societyId, userId: null, history: [], photos: [], said, offline });
  env.recentRequests = [];
  const r = await understand(env, emptyTopic());
  if (r.route) return { status: 'resolved', pc: r.route.pc_code, confidence: r.route.confidence, errors: env.errors };
  if (r.plan) return { status: 'resolved', pc: r.plan[0].pc, confidence: r.plan[0].confidence, plan: r.plan.map((n) => n.pc), errors: env.errors };
  const d = r.done;
  if (d?.pending?.kind === 'route') return { status: 'asked', candidates: d.pending.candidates || [], errors: env.errors };
  if (d?.pending?.kind === 'explore') return { status: 'asked', candidates: d.pending.candidates || [], errors: env.errors };
  return { status: 'other', outcome: d?.outcome, gap: d?.gap?.handling, errors: env.errors };
}

// ---------------------------------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------------------------------

const emptyTopic = () => ({
  draft: null, last: null, pending: null, turns: 0, routeAsks: 0, explores: 0, asked: {}, fulfil: null, shown: null, said: [], photos: [], queue: [],
  need: null, basket: null, carts: {},
});

/** Which need of the resident's a result (and the messages shown with it) is about: cards replace only their own. */
function stamp(result, need) {
  const n = need?.id ? { id: need.id, summary: text(need.summary, 80), ...(need.plan ? { plan: true } : {}) } : { id: newNeedId(), summary: '' };
  for (const m of [...(result.before || []), result]) m.need ||= n;
  return result;
}

async function converse(env, { hint = null, fresh = false, depth = 0, need = null, queue = null } = {}) {
  const { catalog, text: said } = env;
  const prior = readTopic(env.history);
  // A fresh topic starts from this message alone (or one need of it); the needs still to come stay queued
  const topic = fresh ? { ...emptyTopic(), queue: queue ?? prior.queue } : prior;

  // "Next: the cook", or a tap on a need mentioned earlier: take that need up now, from what they said about it
  if (!fresh) {
    const waiting = hint?.need ? prior.queue.find((q) => q.id === hint.need)
      : hint?.pc && !hint.action ? prior.queue.find((q) => q.pc === hint.pc) : null;
    if (waiting) return startNeed(env, waiting, prior.queue.filter((q) => q !== waiting), depth);
  }

  const action = fresh ? null : hint?.action || null;
  // A go-ahead's label ("Book now") is not something the resident said: it never counts as urgency or as an answer
  env.tap = Boolean(action);
  const pending = topic.last?.pending || null;
  const offerOpen = pending?.kind === 'offer';
  // The resident said yes to what Habrio offered last turn: the go-ahead chip, or a plain "yes"
  const agreed = action === 'card' || action === 'custom' || (offerOpen && isYes(said));
  // The need this message is about: the one being talked about, unless a new one starts
  let current = need || null;

  // 1. Which provider category is this, and is the resident ready?
  let route = null;
  let mode = null; // 'custom': a Habrio Assistant does it as a custom request
  let consent = false;
  let routed = { queue: topic.queue };
  const tapped = hint?.pc || optionTapped(topic, said);
  if (offerOpen && pending.mode === 'custom' && pending.pc && catalog.pcByCode.has(pending.pc) && (action === 'custom' || isYes(said))) {
    // "Yes, arrange it": a gap, a place Habrio does not know, or a stuck conversation becomes a custom request
    route = routeFromPc(catalog, pending.pc, 0.9, pending.need || said);
    if (pending.qc && catalog.qcByCode.has(pending.qc)) route = { ...route, qc_code: pending.qc, qc_name: catalog.qcByCode.get(pending.qc).name };
    mode = 'custom';
    consent = true;
    current ||= topic.need;
    env.trace.push({ stage: 'route', how: 'custom offer accepted', pc: route.pc_code });
  } else if (tapped && catalog.pcByCode.has(tapped)) {
    route = routeFromPc(catalog, tapped, hint?.confidence ?? 1, said);
    // A tapped answer to "which of these?" is the same need, now clear
    if (['route', 'explore'].includes(pending?.kind)) current ||= topic.need;
    env.trace.push({ stage: 'route', how: need ? 'plan' : 'tap', pc: tapped });
  } else if (topic.draft?.route?.pc && !['route', 'explore'].includes(pending?.kind) && !emergencySign(said)) {
    // Same need: an answer to Habrio's question, a yes, or a change. No second understanding call; if the resident
    // has moved on to something else, the concierge says so (new_topic) and it starts again. Words like "fire"
    // or "gas leak" always go back to understanding, so an emergency never lands on another card.
    route = topic.draft.route;
    mode = action === 'assist' ? 'custom' : topic.fulfil;
    consent = agreed && action !== 'assist';
    current ||= topic.need;
    // A shopping list across several shops goes on with all of their stores
    if (topic.basket?.length) env.basket = topic.basket;
    env.trace.push({ stage: 'route', how: 'continue', pc: route.pc_code, ...(consent ? { consent: true } : {}), ...(mode ? { mode } : {}) });
  } else {
    routed = await understand(env, topic);
    if (routed.plan) return runPlan(env, topic, routed, depth);
    // An answer to "which of these?" is the same need, now clearer; anything else is a new one
    if (['route', 'explore'].includes(pending?.kind)) current ||= topic.need;
    if (routed.done) return stamp(withQueue(routed.done, topic.queue), current);
    route = routed.route;
  }
  current ||= { id: newNeedId(), summary: text(route?.summary || said, 80) };
  if (!route) return stamp(await resolveStuck(env, topic, 'no_route', { depth }), current);

  // 2. Talk about it
  const pc = catalog.pcById.get(route.pc);
  if (!pc) return stamp(await resolveStuck(env, topic, 'unknown_provider_category', { depth }), current);
  // An emergency needs no conversation: the numbers and steps are fixed, so they show at once
  if (outcomeFor(catalog, pc, env.enabledIds).outcome === 'emergency') return stamp(withQueue(emergencyOutcome(env, { route, pc, topic }), topic.queue), current);
  const raw = await converseAbout(env, { route, pc, topic, mode, consent, tapped: Boolean(tapped) });
  if (raw.new_topic && !fresh && !tapped && !consent) {
    env.trace.push({ stage: 'topic', note: 'the resident moved to a different need' });
    // A need from a longer list that was left half-way waits its turn again
    const halfway = topic.need?.plan && topic.draft?.route && topic.shown?.need?.id !== topic.need.id
      ? [{ id: topic.need.id, summary: topic.need.summary || shortName(topic.draft.route.pc_name), pc: topic.draft.route.pc_code }] : [];
    const next = await converse(env, { fresh: true, depth, queue: [...halfway, ...topic.queue.filter((q) => q.id !== topic.need?.id)] });
    next.new_topic = true;
    return next;
  }
  if (raw.failed) return stamp(await resolveStuck(env, topic, 'concierge_failed', { route, depth, mode, consent }), current);

  // 3. Rules decide what happens next
  if (routed.urgency === 'urgent') raw.urgency = 'urgent';
  const nextQueue = mergeQueue(topic.queue, routed.queue, raw.also, route, catalog);
  return stamp(withQueue(finish(env, { route, pc, raw, topic, mode, consent }), nextQueue), current);
}

/** Take up a need the resident mentioned earlier ("Next: the cook"), from what they said about it then. */
async function startNeed(env, n, rest, depth) {
  env.trace.push({ stage: 'plan', note: `next need: ${n.summary}${n.pc ? ` (${n.pc})` : ''}` });
  const clear = Boolean(n.pc && env.catalog.pcByCode.has(n.pc) && (n.confidence ?? 0.9) >= env.limits.confidence);
  const sub = { ...env, text: n.summary || env.text, noPlan: true };
  const next = await converse(sub, { hint: clear ? { pc: n.pc, confidence: n.confidence ?? 0.9 } : null, fresh: true, depth, need: { ...n, plan: true }, queue: rest });
  next.new_topic = true;
  return next;
}

/**
 * Several needs in one message. Things to buy, for any number of shops, become one cart per shop; places to go are
 * shown too; neither needs a question, so they come at once. Of the needs that need a conversation (a booking, a
 * request, an errand), the first is taken up now and the rest wait in the queue ("Next: …" once this one is done).
 * Each part is worked out in parallel, with a note saying what the other messages cover.
 */
async function runPlan(env, topic, { plan: needs }, depth) {
  const { catalog } = env;
  const base = newNeedId();
  const list = needs.map((n, i) => ({ ...n, id: `${base}${i}` }));
  const what = (code) => outcomeFor(catalog, catalog.pcByCode.get(code), env.enabledIds);
  const menus = new Map(await Promise.all(list.map(async (n) => {
    const o = what(n.pc);
    return [n.pc, o.offered && o.mech.behaviour === 'shop_delivery' ? await menusFor(env, n.pc) : []];
  })));
  const plan = splitPlan(list, (code) => {
    const o = what(code);
    return { behaviour: o.mech.behaviour, offered: o.offered, menu: (menus.get(code) || []).some((s) => s.items.length) };
  });
  env.trace.push({ stage: 'plan', note: `${list.length} needs: ${[
    plan.emergency && `emergency ${plan.emergency.pc} first`,
    plan.basket.length && `carts for ${plan.basket.map((n) => n.pc).join(' + ')}`,
    plan.places.length && `places for ${plan.places.map((n) => n.pc).join(' + ')}`,
    plan.talk.length && `one at a time: ${plan.talk.map((n) => n.pc).join(', ')}`,
  ].filter(Boolean).join('; ')}` });
  const item = (n) => ({ id: n.id, summary: text(n.summary, 80) || shortName(catalog.pcByCode.get(n.pc)?.name), pc: n.pc, confidence: n.confidence });

  // Safety first: an emergency is dealt with on its own, and everything else waits
  if (plan.emergency) {
    const e = plan.emergency;
    return converse({ ...env, noPlan: true }, { hint: { pc: e.pc, confidence: 1 }, fresh: true, depth, need: { ...e, plan: true }, queue: list.filter((n) => n !== e).map(item) });
  }

  const first = plan.talk[0] || null;
  const waiting = plan.talk.slice(1).map(item);
  const words = (n) => (n.items?.length ? n.items.join(', ') : n.summary);
  const shownFirst = [plan.basket.length ? `carts from the partner shops for ${plan.basket.map(words).join('; ')}` : '', ...plan.places.map((n) => `places nearby for ${n.summary}`)].filter(Boolean);
  const note = (self, talk = false) => [
    `The resident's message asked for several things, and each has its own message. This message is ONLY about: ${self}. Do not talk about the others.`,
    talk && shownFirst.length ? `Shown in the messages just above yours: ${shownFirst.join('; ')}. Start with a short bridge that names this need in your own words (like "Now, about ${needLabel(self)}:").` : '',
    talk && waiting.length ? `Still to come after this one, one at a time: ${waiting.map((n) => n.summary).join('; ')}. Say in a few words that you will take that up next.` : '',
  ].filter(Boolean).join(' ');
  const sub = (said, planNote, extra = {}) => ({ ...env, text: said, planNote, noPlan: true, ...extra });
  const sureOf = (n) => n.confidence || 0.9;

  const jobs = [];
  if (plan.basket.length) {
    const b = plan.basket;
    const list2 = b.map(words).join('; ');
    jobs.push(converse(sub(list2, note(`the things to buy: ${list2}`), { basket: b.map((n) => n.pc) }),
      { hint: { pc: b[0].pc, confidence: Math.min(...b.map(sureOf)) }, fresh: true, depth, need: { id: `${base}b`, summary: list2, plan: true }, queue: waiting })
      .then((r) => ({ kind: 'basket', r, needs: b })));
  }
  for (const n of plan.places) {
    jobs.push(converse(sub(n.summary, note(n.summary)), { hint: { pc: n.pc, confidence: sureOf(n) }, fresh: true, depth, need: { ...n, plan: true }, queue: waiting })
      .then((r) => ({ kind: 'places', r, needs: [n] })));
  }
  if (first) {
    const clear = sureOf(first) >= env.limits.confidence;
    jobs.push(converse(sub(first.summary, note(first.summary, true)), { hint: clear ? { pc: first.pc, confidence: sureOf(first) } : null, fresh: true, depth, need: { ...first, plan: true }, queue: waiting })
      .then((r) => ({ kind: 'talk', r, needs: [first] })));
  }
  const parts = await Promise.all(jobs);

  // What is ready shows now: every cart and every set of places. Only one question at a time: the conversation the
  // resident started (or, without one, the first question left). A cart answer that ends with a question ("which
  // fish?") or a place lookup that became an offer waits its turn behind it.
  const ready = [];
  const asking = [];
  for (const p of parts) {
    const msgs = [...(p.r.before || []), p.r];
    delete p.r.before;
    const shown = p.kind === 'talk' ? [] : msgs.filter((m) => ['cart', 'self_service'].includes(m.outcome));
    ready.push(...shown);
    const rest = msgs.filter((m) => !shown.includes(m));
    if (rest.length) asking.push({ ...p, msgs: rest, partial: shown.length > 0 });
  }
  const active = asking.find((p) => p.kind === 'talk') || asking[0] || null;
  const later = asking.filter((p) => p !== active).map((p) => (p.kind === 'basket'
    ? { id: `${base}b`, summary: p.partial ? 'the rest of the shopping list' : p.needs.map(words).join('; '), pc: p.needs[0].pc, confidence: 0.9 }
    : item(p.needs[0])));
  const nextQueue = [...later, ...waiting].slice(0, 3);
  if (later.length) env.trace.push({ stage: 'plan', note: `waiting their turn: ${later.map((n) => n.summary).join('; ')}` });
  const msgs = [...ready, ...(active ? active.msgs : [])];
  for (const m of msgs) m.queue = nextQueue;
  const main = msgs.at(-1);
  main.before = msgs.slice(0, -1);
  return main;
}

/** Chats from before option chips were removed: a tap on one of the options offered then still goes to its provider category. */
function optionTapped(topic, said) {
  const opts = topic.pending?.options;
  if (!opts?.length || !said) return null;
  const hit = opts.find((o) => o.label.trim().toLowerCase() === said.trim().toLowerCase());
  return hit?.pc || null;
}

function routeFromPc(catalog, pcCode, confidence, summary = '') {
  const pc = catalog.pcByCode.get(pcCode);
  const qc = catalog.qcByCode.get(pc.qc_code);
  const mech = mechanismOf(catalog, pc);
  return {
    qc_code: pc.qc_code || null, qc_name: qc?.name || null, pc: pc.id, pc_code: pc.code, pc_name: pc.name,
    mechanism: mech.code, mechanism_name: mech.name, behaviour: mech.behaviour, confidence, summary: text(summary, 120),
  };
}

function withQueue(result, queue) {
  result.queue = (queue || []).slice(0, 3);
  return result;
}

/** The needs still to come: what was waiting, plus anything new the resident mentioned along the way. */
function mergeQueue(old, fromRouter = [], also = [], route, catalog) {
  const out = [];
  const mine = `${route.pc_name} ${route.summary || ''}`;
  for (const n of [...(old || []), ...(fromRouter || []), ...(Array.isArray(also) ? also : [])]) {
    const pc = n.pc && catalog.pcByCode.has(n.pc) ? n.pc : null;
    const summary = text(n.summary, 80);
    if (!summary || pc === route.pc_code || similarText(summary, mine)) continue;
    if (out.some((o) => (pc && o.pc === pc) || similarText(o.summary, summary))) continue;
    out.push({ id: n.id || newNeedId(), summary, pc, ...(n.confidence ? { confidence: n.confidence } : {}) });
  }
  return out.slice(0, 3);
}

// ---------------------------------------------------------------------------------------------------
// Stage 1: understand
// ---------------------------------------------------------------------------------------------------

async function understand(env, topic) {
  const { catalog, limits } = env;
  let analysis = null;
  if (env.useAI) {
    try {
      const note = [
        ['route', 'explore'].includes(topic.pending?.kind) && topic.last?.reply ? `You said to the resident: "${topic.last.reply}". Their new message continues from that.` : '',
        env.planNote || '',
      ].filter(Boolean).join('\n');
      analysis = await askUnderstand(env, topic, note);
    } catch (err) {
      env.errors.push(`understand: ${err.message}`);
      env.trace.push({ stage: 'understand', ok: false, note: err.message });
    }
  }
  if (!analysis) return understandByKeywords(env, topic);

  env.trace.push({ stage: 'understand', ok: true, kind: analysis.kind, qc: analysis.qc, pc: analysis.needs[0]?.pc, confidence: analysis.needs[0]?.confidence, ...(analysis.needs.length > 1 ? { needs: analysis.needs.length } : {}) });
  if (analysis.kind === 'general') {
    // A greeting or "what can you do?" gets a summary of what Habrio does: no chips to pick from
    return { done: chatOutcome(env, analysis.reply || GREETING, topic) };
  }
  if (analysis.kind === 'gap') return { done: gapOutcome(env, analysis, topic) };
  if (analysis.kind === 'out_of_scope') return { done: outOfScope(env, analysis.reply, topic) };
  if (analysis.kind === 'status') {
    // Fixed words: the AI must not promise anything the app does not do
    const done = chatOutcome(env, 'That sounds like it is about a booking you already have. Open it to see where it stands, message the Assistant, or report a problem and the Habrio team will pick it up.', topic);
    done.action = { label: 'Open my requests', to: '/resident/requests' };
    return { done };
  }

  // Several needs in one message ("milk, eggs and fish", "my tap leaks and I need a cook"): a plan
  const { needs, alternatives } = mergeNeeds(analysis.needs);
  if (needs.length >= 2 && !env.noPlan) return { plan: needs, urgency: analysis.urgency };
  const single = { ...analysis, needs, candidates: [...analysis.candidates, ...alternatives] };

  const sure = routeCertainty(single, limits);
  env.trace.push({ stage: 'rules', note: sure.clear ? `provider category clear (${sure.best.pc}, ${Math.round(sure.sure * 100)}%)` : 'provider category not clear yet: conversation continues' });
  if (sure.clear) {
    return {
      route: routeFromPc(catalog, sure.best.pc, sure.sure, sure.best.summary || env.text),
      queue: needs.slice(1).map((n) => ({ summary: n.summary || catalog.pcByCode.get(n.pc)?.name, pc: n.pc, confidence: n.confidence })),
      urgency: analysis.urgency,
    };
  }
  return explore(env, topic, single);
}

/**
 * The same provider category named twice ("the tap and the flush") is one need. Two provider categories for what
 * reads as the same thing ("a maid": hourly or daily?) are not two needs but a choice, so the second becomes a candidate.
 */
function mergeNeeds(list) {
  const needs = [];
  const alternatives = [];
  for (const n of list) {
    const samePc = needs.find((o) => o.pc === n.pc);
    if (samePc) {
      samePc.summary = text(`${samePc.summary} and ${n.summary}`, 120);
      samePc.items = [...samePc.items, ...(n.items || [])];
      samePc.confidence = Math.max(samePc.confidence, n.confidence);
    } else if (n.summary && needs.some((o) => o.summary && similarText(o.summary, n.summary))) {
      alternatives.push({ pc: n.pc, confidence: n.confidence });
    } else {
      needs.push({ ...n, items: [...(n.items || [])] });
    }
  }
  return { needs, alternatives };
}

async function askUnderstand(env, topic, topicNote) {
  const { catalog } = env;
  const system = understandPrompt({ ctx: env.ctx, society: env.society, recentRequests: env.recentRequests, index: env.index, mechanisms: env.mechanisms, topicNote, limits: env.limits });
  const parts = await messageParts(env, topic);
  const t0 = Date.now();
  const raw = await callGeminiJSON({ system, parts, temperature: 0.3, deadline: env.deadline });
  env.trace.push({ stage: 'understand-call', ms: Date.now() - t0, chars: system.length });
  const valid = (code) => typeof code === 'string' && catalog.pcByCode.has(code);
  const conf = (v) => Math.max(0, Math.min(1, num(v)));
  const needs = (Array.isArray(raw.needs) ? raw.needs : []).filter((n) => valid(n.pc)).map((n) => ({
    pc: n.pc, confidence: conf(n.confidence), summary: text(n.summary, 120),
    items: (Array.isArray(n.items) ? n.items : []).map((x) => text(x, 60)).filter(Boolean).slice(0, 30),
  })).slice(0, 6);
  const candidates = (Array.isArray(raw.candidates) ? raw.candidates : []).filter((n) => valid(n.pc)).map((n) => ({ pc: n.pc, confidence: conf(n.confidence) })).slice(0, 4);
  let kind = ['need', 'general', 'gap', 'out_of_scope', 'status'].includes(raw.kind) ? raw.kind : 'need';
  const reply = text(raw.reply, 1200);
  const gap = raw.gap && typeof raw.gap === 'object' && ['custom', 'coming_soon', 'not_offered'].includes(raw.gap.handling)
    ? { handling: raw.gap.handling, need: text(raw.gap.need, 120), alternative: text(raw.gap.alternative, 200) || null } : null;
  // A gap with no handling is read as a gap the team could still look at
  if (kind === 'gap' && !gap) kind = needs.length ? 'need' : 'general';
  if (kind === 'need' && !needs.length && !candidates.length && !reply) throw new Error('the AI named no provider category and wrote no reply');
  return {
    kind, reply, qc: catalog.qcByCode.has(raw.qc) ? raw.qc : null, needs, candidates, gap: kind === 'gap' ? gap : null,
    question: text(raw.question, 240), suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : [], urgency: raw.urgency === 'urgent' ? 'urgent' : 'normal',
  };
}

/**
 * The provider category is not clear yet: keep the conversation going in the AI's own words, with a few suggested
 * answers as chips when they help ("A few hours today" → hourly help). A question that decides between provider
 * categories counts towards the loop guard; open conversation (a party being planned) gets a few turns first.
 */
function explore(env, topic, analysis) {
  const { limits, catalog } = env;
  const chips = cleanSuggestions(analysis.suggestions, { validPc: (c) => catalog.pcByCode.has(c) });
  const candidates = [...analysis.needs, ...analysis.candidates, ...chips.filter((c) => c.pc)].map((c) => c.pc).filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);
  const routing = candidates.length >= 2 && Boolean(analysis.question || /\?\s*$/.test(analysis.reply || ''));
  if (routing) {
    if (topic.routeAsks >= limits.maxRouteQuestions) {
      env.trace.push({ stage: 'rules', note: `routing question asked ${limits.maxRouteQuestions} times` });
      return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
    }
    // Never the same question twice: their answer did not make it clearer, so move on
    const key = (list) => [...list].sort().join();
    if (topic.pending?.kind === 'route' && topic.pending.candidates?.length && key(topic.pending.candidates) === key(candidates)) {
      env.trace.push({ stage: 'rules', note: 'same routing question as last time: not asking it again' });
      return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
    }
  } else if (topic.explores >= MAX_EXPLORE_TURNS) {
    env.trace.push({ stage: 'rules', note: `${MAX_EXPLORE_TURNS} turns of conversation without a clear provider category` });
    return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
  }
  if (!analysis.reply) return resolveStuckDirect(env, topic, 'no_candidates', candidates.map((pc) => ({ pc })));
  return {
    done: {
      outcome: 'follow_up', phase: routing ? 'route' : 'explore', reply: endWithQuestion(analysis.reply, analysis.question || null),
      route: null, category_id: null, category_name: null, subcategory: null, card: {},
      title: '', suggestions: chips, input_hint: null, ask_photo: false, urgency: analysis.urgency,
      pending: routing ? { kind: 'route', candidates } : { kind: 'explore', qc: analysis.qc, candidates },
      qc: analysis.qc, routeAsks: topic.routeAsks + (routing ? 1 : 0), explores: topic.explores + 1, turns: topic.turns, asked: topic.asked, new_topic: false,
    },
  };
}

/**
 * A need in one of Habrio's areas that no provider category does. Coming soon or not offered: the AI's words,
 * with the gap noted for the admin. Something a Habrio Assistant could do: an offer to arrange it, which the
 * resident accepts by saying yes (nothing is raised by itself).
 */
function gapOutcome(env, analysis, topic) {
  const { catalog } = env;
  const qc = catalog.qcByCode.get(analysis.qc) || null;
  const gap = { ...analysis.gap, need: analysis.gap.need || text(env.text, 120), qc: qc?.code || null, qc_name: qc?.name || null };
  env.trace.push({ stage: 'gap', handling: gap.handling, qc: gap.qc });
  if (gap.handling === 'custom') {
    const done = customOffer(env, { reply: analysis.reply, brief: gap.need || env.text, topic, qc: gap.qc });
    done.gap = gap;
    return done;
  }
  const fallback = gap.handling === 'coming_soon'
    ? 'Habrio is adding this soon. Until then, a local service or app is your best bet.'
    : 'That is not something Habrio does, I am afraid. A local service or app will help you better there.';
  const done = chatOutcome(env, analysis.reply || fallback, topic);
  done.gap = gap;
  return done;
}

/** No AI (or it failed): keywords over the catalogue's names, services and example phrases. */
function understandByKeywords(env, topic) {
  const { catalog } = env;
  const msg = [...(topic.said || []).slice(-3), env.text].filter(Boolean).join('. ');
  // Several needs: "milk and a plumber for the sink" is two when each part on its own names one. A part that is
  // not clear yet ("a cook": part-time or live-in?) comes along when another part is clear; it is asked about in its turn.
  if (!env.noPlan && !topic.pending) {
    const found = [];
    for (const part of env.text.split(/\s*(?:[,;&+]|\band also\b|\balso\b|\band\b|\bplus\b)\s*/i).map((x) => x.trim()).filter((x) => /[a-z]{3}/i.test(x))) {
      const r = keywordRoute(part, catalog);
      if (!['resolved', 'ambiguous'].includes(r.status)) continue;
      const confidence = r.status === 'resolved' ? r.confidence : 0.4;
      const same = found.find((f) => f.pc === r.top.pc.code);
      if (same) { same.summary = `${same.summary} and ${part}`; same.items.push(part); same.confidence = Math.max(same.confidence, confidence); } else found.push({ pc: r.top.pc.code, confidence, summary: part, items: [part] });
    }
    if (found.length >= 2 && found.some((f) => f.confidence >= env.limits.confidence)) {
      env.trace.push({ stage: 'understand', how: 'keywords', status: 'several needs', top: found.map((f) => f.pc).join('+') });
      return { plan: found, urgency: 'normal' };
    }
  }
  const k = keywordRoute(msg, catalog);
  env.trace.push({ stage: 'understand', how: 'keywords', status: k.status, top: k.top?.pc.code });
  if (k.status === 'resolved') return { route: routeFromPc(catalog, k.top.pc.code, k.confidence, msg.slice(0, 80)), queue: [] };
  if (!env.text && env.photos.length) return { done: followUp(env, { reply: 'Thanks for the photo! What would you like done about it: repaired, replaced, or something else?', topic }) };
  if (/^(hi|hello|hey|namaste|thanks|thank you|ok|okay)\b/i.test(env.text) && env.text.split(/\s+/).length <= 4) {
    return { done: chatOutcome(env, GREETING, topic) };
  }
  if (k.status === 'ambiguous') {
    const names = k.candidates.map((c) => shortName(c.pc.name));
    return explore(env, topic, {
      reply: `Which of these is closest to what you need: ${listWords(names.map((n) => n.toLowerCase()))}?`,
      question: 'Which of these is closest to what you need?', qc: null, needs: [], urgency: 'normal',
      candidates: k.candidates.map((c) => ({ pc: c.pc.code, confidence: 0.4 })),
      suggestions: k.candidates.map((c, i) => ({ label: names[i], pc: c.pc.code })),
    });
  }
  return resolveStuckDirect(env, topic, 'keywords_found_nothing');
}

// ---------------------------------------------------------------------------------------------------
// Stage 2: concierge
// ---------------------------------------------------------------------------------------------------

const isInstant = (pc, mech) => mech.behaviour === 'live_booking' && /instant|immediate|on-demand/i.test(`${pc.timing_modes || ''} ${pc.name}`);

/** What the resident sees once they go ahead, in the words the concierge is given. */
const NOW_OUTCOME = {
  live_booking: 'a booking card, filled in from the chat, which the resident confirms',
  provider_request: 'a request card, filled in from the chat; the Habrio Assistant then finds a provider',
  shop_delivery: 'a cart for each shop, from the shops\' menus, to review and order (or, without a menu, an order card with their list)',
  self_serve: 'the nearby places, with distance, timings and prices',
  custom_request: 'a custom request card with the plan and the service charge, which the resident sends to a Habrio Assistant',
};

/** Partner shops with their store menus for one provider category, fetched once per message. */
function menusFor(env, code) {
  const pc = env.catalog.pcByCode.get(code);
  if (!pc) return Promise.resolve([]);
  if (!env.menus.has(code)) env.menus.set(code, shopsWithMenus(env.societyId, pc.id));
  return env.menus.get(code);
}

/**
 * The shops a shopping list can go to: the partner shops of the provider categories asked for, plus the stores of
 * the other delivery categories in the same area (milk and fish are both groceries), so a list that spans shops is
 * split into a cart per shop instead of losing what one shop does not sell. Each shop says which category it is for.
 */
async function basketShops(env, codes) {
  const { catalog } = env;
  const areas = new Set(codes.map((c) => catalog.pcByCode.get(c)?.qc_code).filter(Boolean));
  const siblings = catalog.pcs.filter((p) => areas.has(p.qc_code) && !codes.includes(p.code)
    && outcomeFor(catalog, p, env.enabledIds).offered && mechanismOf(catalog, p).behaviour === 'shop_delivery').map((p) => p.code);
  const all = [...codes, ...siblings];
  const lists = await Promise.all(all.map((c) => menusFor(env, c)));
  const seen = new Set();
  const shops = [];
  all.forEach((code, i) => {
    for (const s of lists[i]) {
      // Another category's shop helps only with a menu to match against
      if (seen.has(s.id) || (i >= codes.length && !s.items.length)) continue;
      seen.add(s.id);
      shops.push({ ...s, pc_code: code, for: shortName(catalog.pcByCode.get(code)?.name) });
    }
  });
  return { shops: shops.slice(0, 8), codes: all };
}

async function converseAbout(env, { route, pc, topic, mode = null, consent = false, tapped = false }) {
  const { catalog } = env;
  const sameDraft = topic.draft?.route?.pc === pc.id ? topic.draft : null;
  const schema = cardSchemaFor(catalog, pc);
  const card = sameDraft?.card || {};
  const brief = categoryBrief(pc, catalog, env.enabledIds, env.providersByCat[pc.id] || [], sameDraft?.subcategory || '');
  const base = brief.offered ? brief.mech.behaviour : 'custom_request';
  const behaviour = mode === 'custom' ? 'custom_request' : base;
  const said = [...(topic.said || []), env.tap ? '' : env.text].filter(Boolean).join('. ');
  // What this kind of need is decided with: places and their price lists, shop menus, the custom pricing guide
  if (base === 'self_serve') await withPlaceItems(env);
  if (behaviour === 'shop_delivery') {
    const b = await basketShops(env, env.basket?.length ? env.basket : [pc.code]);
    env.shops = b.shops;
    env.basketCodes = b.codes;
  }
  const shown = Boolean(topic.shown && topic.shown.route?.pc === pc.id && ['service', 'custom', 'cart'].includes(topic.shown.outcome));
  if (env.useAI) {
    try {
      const preset = cardDefaults(card, schema, { urgent: looksUrgent(said), instant: isInstant(pc, brief.mech), text: said });
      const system = conciergePrompt({
        ctx: env.ctx, society: env.society, recentRequests: env.recentRequests, route, brief, behaviour,
        area: qcBrief(catalog, route.qc_code),
        fields: behaviour === 'custom_request' ? '' : fieldsBrief(schema, card, sameDraft?.asked || {}, preset, { meeting: behaviour === 'provider_request' }),
        card, places: base === 'self_serve' ? env.places : [], shops: env.shops,
        pricingGuide: ['custom_request', 'self_serve'].includes(behaviour) ? customMechanism(catalog).pricing_guide || '' : '',
        queued: topic.queue || [], plan: env.planNote || '', limits: env.limits, questionsAsked: sameDraft?.turns || 0, shown, consent,
        offered: topic.last?.pending?.kind === 'offer' && topic.draft?.route?.pc === pc.id,
        nowOutcome: brief.offered || mode === 'custom' ? NOW_OUTCOME[behaviour] : `${NOW_OUTCOME.custom_request} (this service is not offered in this society, so the team arranges it)`,
      });
      const parts = await messageParts(env, topic);
      const t0 = Date.now();
      const raw = await callGeminiJSON({ system, parts, deadline: env.deadline }); // retries once by itself on a blip
      env.trace.push({ stage: 'concierge-call', ms: Date.now() - t0, chars: system.length });
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the concierge answer was empty');
      const asked = Array.isArray(raw.carts) ? raw.carts : raw.cart ? [raw.cart] : [];
      env.trace.push({ stage: 'concierge', ok: true, next: aiNext(raw), go_ahead: raw.go_ahead === true || undefined, feasible: raw.feasible,
        ...(asked.length ? { carts: asked.map((c) => `shop ${c?.shop_id}: ${(Array.isArray(c?.items) ? c.items : []).map((i) => `${i?.item_id}x${i?.qty}`).join(' ')}${c?.not_found?.length ? ` (not found: ${c.not_found.join(', ')})` : ''}`) } : {}) });
      return raw;
    } catch (err) {
      env.errors.push(`concierge: ${err.message}`);
      env.trace.push({ stage: 'concierge', ok: false, note: err.message });
      return { failed: true };
    }
  }
  // No AI: fill the card from the resident's own words. Once a card is started only the new message counts: it can
  // change the time and fill what is still empty, never rewrite what is there. A tapped option is a label, not words.
  env.trace.push({ stage: 'concierge', how: 'keywords' });
  const own = env.tap ? '' : env.text;
  const words = sameDraft ? own : [...(topic.said || []), tapped && topic.said?.length ? '' : own].filter(Boolean).join('. ');
  const isWhen = (k) => schema.find((f) => f.key === k)?.kind === 'when';
  const fromWords = Object.entries(keywordCard(words, schema)).filter(([k]) => !sameDraft || isEmpty(card[k]) || isWhen(k));
  return { reply: '', card: Object.fromEntries(fromWords), next: consent ? 'card' : 'ask', urgency: looksUrgent(said) ? 'urgent' : 'normal', fallback: true };
}

/** "ask" | "offer" | "card" | "chat", from the AI's answer (older answers said next.type "ready"). */
function aiNext(raw) {
  const n = typeof raw.next === 'string' ? raw.next : raw.next?.type;
  if (n === 'ready') return 'card';
  return ['ask', 'offer', 'card', 'chat'].includes(n) ? n : 'offer';
}

/** Each place gets its price list, for the AI and for the card. */
async function withPlaceItems(env) {
  if (env.placesWithItems) return;
  const items = await placeItems(env.places.map((p) => p.id));
  env.places = env.places.map((p) => ({ ...p, items: items.get(p.id) || [] }));
  env.placesWithItems = true;
}

async function messageParts(env, topic) {
  const convo = transcript(env.history.slice(-14));
  const now = env.tap ? `(tapped "${env.text}")` : env.text || '(sent a photo)';
  const parts = [{ text: `${convo ? `Conversation so far:\n${convo}\n\n` : ''}Resident's new message: ${now}${env.photos.length ? `\n(${env.photos.length} photo(s) attached)` : ''}` }];
  // Earlier photos of this need stay visible, so follow-up answers keep their context
  for (const url of [...(topic.photos || []), ...env.photos].slice(-4)) {
    const part = await photoPart(url);
    if (part) parts.push(part);
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------------
// Stage 3: rules decide the outcome
// ---------------------------------------------------------------------------------------------------

/** The questions in a reply ("I found milk. Which fish would you like?" → "Which fish would you like?"). */
const questionsIn = (reply) => (String(reply || '').match(/[^.!?]*\?/g) || []).map((q) => q.trim()).filter(Boolean).join(' ');

/** "Plumber: kitchen tap leaking": the service, then what the resident said it is about. */
function titleFor(pc, route, card, given) {
  if (given) return given;
  if (!route || !pc) return '';
  const about = ['problem', 'issue', 'need', 'scope', 'brief'].map((k) => card?.[k]).find((v) => v && typeof v === 'string')
    || (Array.isArray(card?.tasks) ? card.tasks.join(', ') : '') || route.summary || '';
  const short = String(about).replace(/\s+/g, ' ').trim();
  return `${shortName(pc.name)}${short ? `: ${short.length > 40 ? `${short.slice(0, 39)}…` : short}` : ''}`.slice(0, 80);
}

function baseResult(env, { route, pc, topic, card = {}, urgency = 'normal', title = '', service = null }) {
  const subs = pc ? (env.catalog.subsByPc.get(pc.id) || []).map((s) => s.name) : [];
  const sub = subs.find((n) => n === service) || (topic.draft?.route?.pc === pc?.id ? topic.draft.subcategory : null) || null;
  return {
    route, category_id: pc?.id || null, category_name: pc?.name || null, subcategory: sub, card,
    title: titleFor(pc, route, card, title),
    urgency, suggestions: [], input_hint: null, ask_photo: false, new_topic: false, pending: null,
    turns: topic.turns, asked: topic.asked, routeAsks: topic.routeAsks, explores: 0,
    mechanism: pc ? mechanismInfo(mechanismOf(env.catalog, pc)) : null,
  };
}

function finish(env, { route, pc, raw, topic, mode = null, consent = false }) {
  const { limits, catalog } = env;
  const { outcome: base, offered, mech } = outcomeFor(catalog, pc, env.enabledIds);
  if (base === 'emergency') return emergencyOutcome(env, { route, pc, topic });
  // "Can someone do it for me?" on a self-serve need (or any need Habrio arranges itself) is a custom request
  const assist = mode === 'custom' || (base === 'self_service' && raw.wants_assist === true);
  const kind = assist ? 'custom' : base; // service | self_service | custom
  const behaviour = kind === 'custom' ? 'custom_request' : mech.behaviour;
  const sameDraft = topic.draft?.route?.pc === pc.id ? topic.draft : null;
  const schema = cardSchemaFor(catalog, pc);
  const own = env.tap ? '' : env.text;
  const urgent = raw.urgency === 'urgent' || looksUrgent(own) || sameDraft?.urgency === 'urgent';
  const title = text(raw.title, 80);
  const reply = text(raw.reply, 1200);
  const said = [...(topic.said || []), own].filter(Boolean);
  const service = text(raw.service, 120) || null;
  // Answers the resident might give to the AI's question, as chips (rules.js cleanSuggestions drops the useless ones)
  const answers = cleanSuggestions(raw.suggestions);
  if (assist && !mode) env.trace.push({ stage: 'rules', note: 'the resident asked Habrio to do it: custom request' });

  // A custom request only when a Habrio Assistant can really do it; otherwise a kind, helpful answer
  if (kind === 'custom' && raw.feasible === false) {
    env.trace.push({ stage: 'rules', note: `not feasible as a custom request: ${text(raw.infeasible_reason, 160) || 'no reason given'}` });
    const done = chatOutcome(env, reply || 'That is not something a Habrio Assistant can do, I am afraid. Tell me if there is anything else I can help with at home.', topic);
    done.not_feasible = { reason: text(raw.infeasible_reason, 300) || null, considered: route };
    return done;
  }

  // Who the resident answered: a tap or typed text belongs to the question just asked
  const pendingFields = topic.last?.pending?.kind === 'detail' ? topic.last.pending.fields : [];
  let card = { ...(sameDraft?.card || {}), ...cleanCard(raw.card || {}, schema) };
  card = assignPending(card, schema, pendingFields, own);
  card = describeInOwnWords(card, schema, { route, said, limits });
  card = cardDefaults(card, schema, { urgent, instant: isInstant(pc, mech), text: said.join(' ') });
  const asked = { ...(sameDraft?.asked || {}) };
  const skipped = stuckFields(asked, card);
  if (skipped.size) env.trace.push({ stage: 'rules', note: `stopped asking about ${[...skipped].join(', ')}: asked twice, no answer` });

  const r = baseResult(env, { route, pc, topic, card, urgency: urgent ? 'urgent' : 'normal', title, service });
  r.asked = asked;
  r.turns = sameDraft?.turns || 0;
  // How the AI read the resident (wants it done, only asking, still exploring). A turn without the AI keeps the last reading.
  r.intent = ['needs_this_service', 'asking', 'exploring'].includes(raw.intent) ? raw.intent : sameDraft?.intent || null;
  if (kind === 'custom' && base !== 'custom') {
    r.fulfil = 'custom';
    r.mechanism = mechanismInfo(customMechanism(catalog));
  }

  // Self-serve: the places are the answer, shown straight away. Nothing is booked.
  if (kind === 'self_service') {
    const ids = (Array.isArray(raw.place_ids) ? raw.place_ids : []).map(Number);
    let found = env.places.filter((p) => ids.includes(p.id));
    if (!found.length) found = placesByKeyword(env.places, `${pc.name} ${said.join(' ')}`);
    if (found.length) {
      const shown = found.slice(0, 3);
      const intro = shown.length === 1 ? `${shown[0].name} is close by${shown[0].timings ? ` (open ${shown[0].timings})` : ''}.` : 'These places close by should have it.';
      // The places answer it. Having an Assistant do it instead is one optional chip away
      return { ...r, outcome: 'self_service', phase: 'done', places: shown, suggestions: [go('Get it done for me', 'assist')],
        reply: withoutQuestions(reply) || `${intro} If you would rather not go, a Habrio Assistant can do it for you.` };
    }
    env.trace.push({ stage: 'rules', note: 'no place in the database fits: offering a custom request instead of a dead end' });
    return customOffer(env, {
      reply: 'I do not have a verified place for that nearby yet, but a Habrio Assistant can get it done for you.',
      brief: said.join('. ') || 'See photos', topic, pcCode: pc.code, qc: route.qc_code, result: r,
    });
  }

  // Shop delivery: a cart for each shop from its menu, or the shops to choose from
  if (kind === 'service' && behaviour === 'shop_delivery') {
    const carts = cartsFrom(raw, env.shops);
    if (carts.length) {
      // Only carts that are new or changed are shown again; the others stay where they are
      const changed = carts.filter((c) => !sameCartLines(c, topic.carts?.[c.shop.id]));
      env.trace.push({ stage: 'rules', note: `carts: ${carts.map((c) => `${c.lines.length} item(s) from ${c.shop.name}`).join(', ')}${changed.length < carts.length ? ` (${carts.length - changed.length} unchanged)` : ''}` });
      if (!changed.length) return chatOutcome(env, withoutQuestions(reply) || 'Your cart is above as it was: review it and order when you are ready.', topic);
      const lead = withoutQuestions(reply) || (changed.length > 1
        ? `That is ${changed.length} shops, so ${changed.length} carts. Review each one and order when you are ready.`
        : `I found these at ${changed[0].shop.name}. Check the cart and order when you are ready.`);
      const msgs = changed.map((c, i) => cartOutcome(env, { cart: c, r, route, topic, reply: i === 0 ? lead : '' }));
      // Something on the list still needs a word from the resident ("which fish: rohu or pomfret?"): the carts that are
      // ready show now, and the question comes after them, with its answers as chips; the answer updates the carts
      const asks = aiNext(raw) === 'ask' && (text(raw.question, 240) || questionsIn(reply));
      if (asks) {
        env.trace.push({ stage: 'rules', note: 'a question about the list comes after the carts' });
        msgs.push({ ...r, outcome: 'follow_up', phase: 'details', reply: asks, card: {}, suggestions: answers,
          pending: { kind: 'detail', fields: [] }, basket: env.basketCodes?.length > 1 ? env.basketCodes : null });
      }
      return Object.assign(msgs.at(-1), { before: msgs.slice(0, -1) });
    }
    const listed = schema.some((f) => f.type === 'items' && !isEmpty(card[f.key])) || (env.photos.length + (topic.photos?.length || 0)) > 0;
    const withMenu = env.shops.filter((s) => s.pc_code === pc.code && s.items.length);
    if (!listed && !consent && withMenu.length) {
      const prescription = schema.some((f) => /medicine|prescription/i.test(`${f.key} ${f.label}`));
      const itemsField = schema.find((f) => f.type === 'items');
      return { ...r, outcome: 'follow_up', phase: 'details', show_shops: true, ask_photo: prescription,
        reply: reply || `Open ${withMenu[0].name}'s store below to pick what you need, or just type your list here.`,
        input_hint: itemsField ? listPrompt(itemsField).hint : null,
        pending: { kind: 'detail', fields: itemsField ? [itemsField.key] : [] } };
    }
    // Otherwise a list order: the same conversation as any booking, card on the resident's go-ahead
  }

  // A booking or a custom request: ask, offer, chat, or show the card
  const shown = topic.shown && topic.shown.route?.pc === pc.id && topic.shown.outcome === (kind === 'custom' ? 'custom' : 'service') ? topic.shown : null;
  const next = aiNext(raw);
  const question = text(raw.question, 240);
  const aiFields = (Array.isArray(raw.fields) ? raw.fields : Array.isArray(raw.next?.fields) ? raw.next.fields : []).filter((k) => schema.some((f) => f.key === k));
  const repeated = question && topic.last?.reply && topic.last.reply.includes(question);
  // A provider found on request goes through themes, designs and menus with the resident at the meeting
  const forMeeting = behaviour === 'provider_request' && MEETING_CHOICES.test(`${question} ${aiFields.join(' ').replace(/_/g, ' ')}`);
  if (forMeeting) env.trace.push({ stage: 'rules', note: 'design choices are for the provider meeting: not asking' });
  let step = nextStep({
    ai: next, consent, goAhead: raw.go_ahead === true || (next === 'card' && consent), firstTurn: !sameDraft, text: env.text,
    canAsk: Boolean(question || /\?\s*$/.test(reply)) && !aiFields.some((k) => skipped.has(k)) && !repeated && !forMeeting,
    cardShown: Boolean(shown), changed: Boolean(shown) && (kind === 'custom' ? next === 'card' : !sameCard(card, shown.card)),
  });
  // Without the AI: ask for what is required first, then offer
  let fallbackQuestion = null;
  if (raw.fallback && step !== 'card' && !shown) {
    const required = kind === 'custom' ? [] : missingRequired(schema, card, skipped);
    if (required.length && !(asked[required[0].key] > 0)) { step = 'ask'; fallbackQuestion = { text: questionFor(pc, required), fields: [required[0]] }; }
    else step = 'offer';
  }
  // The go-ahead chip only when it is conclusive that the resident wants this provider category (or this errand)
  const sure = conclusive({ confidence: route.confidence, intent: r.intent });
  const goAhead = (label) => (sure ? [go(label)] : []);
  env.trace.push({ stage: 'rules', note: `next: ${step}${next !== step ? ` (the AI proposed ${next})` : ''}${consent ? ', the resident asked to go ahead' : ''}${['ask', 'offer'].includes(step) || (step === 'chat' && !shown) ? (sure ? ', go-ahead chip shown' : ', no go-ahead chip: not conclusive') : ''}` });

  const brief = kind === 'custom' ? text(raw.custom_brief, 1500) || topic.draft?.custom_brief || briefFrom(said, card, schema) || 'See photos' : null;
  const price = kind === 'custom' ? cleanPrice(raw.price) || (sameDraft?.price || null) : null;
  const extra = kind === 'custom' ? { custom_brief: brief, price, not_offered_here: !offered } : {};

  if (step === 'chat') {
    if (shown) {
      // "Yes, book it" again with the card on screen: it goes through only from the card, so say where (fixed words:
      // the AI must never say it is booked or sent)
      const again = isYes(own) || saysGoAhead(own);
      const done = chatOutcome(env, again || claimsDone(reply) ? `It is all ready in the card above: tap "${CONFIRM_LABEL[behaviour] || 'Confirm'}" there and it goes through.`
        : withoutQuestions(reply) || 'Your request is ready above: check it and confirm.', topic);
      done.note = 'card unchanged';
      return done;
    }
    return { ...r, ...extra, outcome: 'follow_up', phase: 'chat', reply: reply || 'Tell me if you would like me to set it up.',
      suggestions: [...answers, ...goAhead(NOW_LABEL[behaviour] || 'Book now')] };
  }
  if (step === 'ask') {
    return askOutcome(env, { r, pc, schema, card, asked, raw, reply, question: fallbackQuestion?.text || question, fields: fallbackQuestion?.fields || aiFields.map((k) => schema.find((f) => f.key === k)), behaviour, extra,
      answers, goAhead: goAhead(NOW_LABEL[behaviour] || 'Book now') });
  }
  if (step === 'offer') {
    const label = (next === 'offer' && text(raw.card_label, 30)) || YES_LABEL[behaviour] || 'Yes, go ahead';
    // A question the rules turned down is not asked: keep the useful part, then offer
    const lead = raw.fallback ? `I can set this up for you: ${shortName(pc.name)}.` : next === 'ask' ? withoutQuestions(reply) : reply;
    return { ...r, ...extra, outcome: 'follow_up', phase: 'offer', reply: endWithQuestion(lead, /\?\s*$/.test(lead) ? null : OFFER_QUESTION[behaviour]),
      suggestions: goAhead(label), pending: { kind: 'offer' } };
  }

  // The resident asked to go ahead: show the card (or the custom request)
  const remaining = missingRequired(schema, card);
  const handover = cleanHandover(raw.handover, said, { title: r.title, card, schema, pc, route, missing: kind === 'custom' ? [] : remaining.map((f) => f.key), price });
  // A lead-in that says it is already booked or sent would mislead: the resident confirms on the card
  const lead = (claimsDone(reply) ? '' : withoutQuestions(reply)) || (kind === 'custom'
    ? 'Here is your request for a Habrio Assistant. Check it and send it across.'
    : behaviour === 'provider_request' ? 'Here is your request. Check it and send it: your Habrio Assistant will find the right person.' : 'Here is your booking. Please check it and confirm.');
  if (kind === 'custom') return { ...r, ...extra, outcome: 'custom', phase: 'done', reply: lead, handover };
  return { ...r, outcome: 'service', phase: 'done', reply: lead, missing: remaining.map((f) => f.key), handover,
    shop: behaviour === 'shop_delivery' ? shopFor(env.shops.filter((s) => s.pc_code === pc.code)) : null };
}

/** "What is the problem?" is already answered when they said "my tap is leaking": do not ask it back. */
const DESCRIBE_KEYS = ['problem', 'issue', 'scope', 'need', 'brief'];
function describeInOwnWords(card, schema, { route, said, limits }) {
  const f = schema.find((x) => DESCRIBE_KEYS.includes(x.key) && ['text', 'textarea'].includes(x.type));
  const own = said.join('. ');
  // A question ("how much does a plumber charge?") describes nothing yet
  if (!f || !isEmpty(card[f.key]) || route.confidence < limits.confidence || own.split(/\s+/).filter(Boolean).length < 3 || /\?\s*$/.test(said.at(-1) || '')) return card;
  return { ...card, [f.key]: (route.summary && route.summary.split(/\s+/).length >= 2 ? route.summary : own).slice(0, 300) };
}

const sameCard = (a = {}, b = {}) => {
  const canon = (c) => JSON.stringify(Object.keys(c).filter((k) => !isEmpty(c[k])).sort().map((k) => [k, c[k]]));
  return canon(a) === canon(b);
};

/** The service charge the AI set from the pricing guide: a sane amount and the line it used, or nothing. */
function cleanPrice(p) {
  const amount = Number(p?.amount);
  if (!p || !(amount > 0) || amount > 20000) return null;
  return { amount: Math.round(amount), basis: text(p.basis, 160) || 'From the Habrio pricing guide' };
}

/** A cart from one shop the AI matched the resident's list against. Items and prices always come from the menu. */
function cartFrom(rawCart, shops = []) {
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
function cartsFrom(raw, shops) {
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
const sameCartLines = (a, b) => {
  if (!b?.lines) return false;
  const key = (c) => JSON.stringify([c.lines.map((l) => `${l.id}x${l.qty}`).sort(), [...(c.not_found || [])].sort()]);
  return key(a) === key(b);
};

/** One cart as its own message. It carries its shop's provider category, so the order lands in the right place. */
function cartOutcome(env, { cart, r, route, topic, reply }) {
  const { pc_code: code, ...clean } = cart;
  const pc = code && code !== route.pc_code ? env.catalog.pcByCode.get(code) : null;
  const own = pc ? baseResult(env, { route: routeFromPc(env.catalog, code, route.confidence, route.summary), pc, topic }) : r;
  // The cart is what this message holds: no card fields (which may list items for other shops too)
  return { ...own, outcome: 'cart', phase: 'done', cart: clean, card: {}, reply, title: `Order from ${cart.shop.name}`, basket: env.basketCodes?.length > 1 ? env.basketCodes : null };
}

/** The shop a list order goes to, when there is exactly one for it (the Assistant picks otherwise). */
const shopFor = (shops = []) => (shops.length === 1 ? { id: shops[0].id, name: shops[0].name } : null);

/**
 * The next question: natural, one at a time. The resident types the answer, or taps one of the suggested answers
 * when the AI gave some; the go-ahead chip is there only when it is conclusive (see finish()).
 */
function askOutcome(env, { r, schema, card, asked, raw, reply, question, fields, behaviour, extra, answers = [], goAhead = [] }) {
  const first = fields[0];
  const nextAsked = { ...asked };
  for (const f of fields) if (f) nextAsked[f.key] = (nextAsked[f.key] || 0) + 1;
  if (!fields.length) nextAsked._q = (nextAsked._q || 0) + 1;
  const body = endWithQuestion(text(reply, 900), question || null);
  // Without the AI, a choice question offers its own options as chips
  const chips = raw.fallback && first?.type === 'choice' ? cleanSuggestions(first.options, { max: 6 }) : answers;
  const listField = fields.find((f) => f?.type === 'items');
  return {
    ...r, ...extra, outcome: 'follow_up', phase: 'details', reply: body, suggestions: [...chips, ...goAhead],
    input_hint: text(raw.input_hint, 80) || (listField ? listPrompt(listField).hint : null),
    ask_photo: raw.ask_photo === true || Boolean(listField && /photo|prescription|list/i.test(listField.label)),
    show_shops: behaviour === 'shop_delivery' && Boolean(listField),
    pending: { kind: 'detail', fields: fields.filter(Boolean).map((f) => f.key) }, asked: nextAsked, turns: (r.turns || 0) + 1,
    missing: missingRequired(schema, card).map((f) => f.key), handover: null,
  };
}

function placesByKeyword(places, wanted) {
  const w = new Set(String(wanted).toLowerCase().match(/[a-z]+/g)?.filter((x) => x.length > 2).map((x) => x.replace(/(ing|ers|er|es|s)$/, '')));
  return places.map((p) => ({ p, s: String(`${p.name} ${p.kind} ${p.tags}`).toLowerCase().match(/[a-z]+/g)?.filter((x) => w.has(x.replace(/(ing|ers|er|es|s)$/, ''))).length || 0 }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.p);
}

function briefFrom(said, card, schema) {
  const known = schema.filter((f) => !isEmpty(card[f.key]) && f.type !== 'photo').map((f) => `${f.label}: ${Array.isArray(card[f.key]) ? card[f.key].join(', ') : card[f.key]}`);
  return [...said.slice(-3), ...known].join('. ').slice(0, 1500);
}

/** The note the Habrio Assistant acts on: built from what was collected, so every request has one. */
function cleanHandover(h, said, out) {
  const { card = {}, schema = [], pc = null, route = null, missing = [], price = null } = out;
  const label = (k) => schema.find((f) => f.key === k)?.label || k.replace(/_/g, ' ');
  const known = Object.entries(card).filter(([k, v]) => !isEmpty(v) && !/^photos?$/.test(k)).map(([k, v]) => `${label(k)}: ${Array.isArray(v) ? v.join(', ') : v}`);
  const list = (v) => (Array.isArray(v) ? v.map((x) => text(x)).filter(Boolean).slice(0, 10) : []);
  const when = [card.preferred_date, card.time_window, card.delivery_slot, card.start_date].filter((x) => !isEmpty(x)).join(' ');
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
    open_questions: list(h?.open_questions).length ? list(h.open_questions) : [...missing.map((k) => `${label(k)}?`), ...(price ? [] : route && !['live_booking', 'shop_delivery'].includes(route.behaviour) ? ['Confirm the service charge with the resident'] : [])],
  };
}

// ---------------------------------------------------------------------------------------------------
// Outcomes that do not need the concierge
// ---------------------------------------------------------------------------------------------------

function followUp(env, { reply, topic }) {
  return { outcome: 'follow_up', phase: 'explore', reply, route: null, category_id: null, category_name: null, subcategory: null, card: {}, title: '',
    suggestions: [], input_hint: null, ask_photo: true, urgency: 'normal', pending: { kind: 'explore', candidates: [] },
    routeAsks: topic.routeAsks, explores: topic.explores + 1, turns: topic.turns, asked: topic.asked, new_topic: false };
}

function chatOutcome(env, reply, topic) {
  return { outcome: 'chat', phase: 'chat', reply, route: null, category_id: null, category_name: null, subcategory: null, card: {}, title: '',
    suggestions: [], input_hint: null, ask_photo: false, urgency: 'normal', pending: null, routeAsks: 0, explores: 0, turns: 0, asked: {}, new_topic: false };
}

function outOfScope(env, reply, topic, extra = {}) {
  return { outcome: 'out_of_scope', phase: 'done', reply: text(reply, 600) || env.ctx.out_of_scope_text || 'That is outside what Habrio does. I can help with anything for your home.',
    route: extra.route || null, category_id: extra.pc?.id || null, category_name: extra.pc?.name || null, subcategory: null, card: {}, title: '',
    suggestions: [], input_hint: null, ask_photo: false, urgency: 'normal', pending: null, routeAsks: 0, explores: 0, turns: 0, asked: {}, new_topic: false };
}

function emergencyOutcome(env, { route, pc, topic }) {
  const info = EMERGENCY_DEFAULTS[pc.code] || EMERGENCY_FALLBACK;
  const r = baseResult(env, { route, pc, topic, urgency: 'urgent', title: `EMERGENCY: ${pc.name}`.slice(0, 80) });
  const said = [...(topic.said || []), env.text].filter(Boolean);
  // Numbers and steps come from the app, never from the AI; the words stay short and calm
  return { ...r, outcome: 'emergency', phase: 'done', reply: `${info.headline}. Please call the number below right now and follow the steps. I am alerting the Habrio Assistant so someone follows up with you.`,
    emergency: info, urgency: 'urgent', custom_brief: said.join('. '), handover: cleanHandover(null, said, { title: r.title, pc, route }) };
}

/**
 * An offer to have a Habrio Assistant do it, as a custom request. Nothing is raised until the resident says yes
 * (in words, or with the "Yes, please" chip); then the conversation continues as a custom request for `pcCode`
 * (the catch-all custom category unless a provider category is given).
 */
function customOffer(env, { reply, brief, topic, pcCode = null, qc = null, result = null }) {
  const pc = pcCode ? env.catalog.pcByCode.get(pcCode) : pureCustom(env.catalog);
  const base = result || chatOutcome(env, '', topic);
  const lead = text(reply, 900) || 'A Habrio Assistant can arrange this for you.';
  return {
    ...base, outcome: 'follow_up', phase: 'offer',
    reply: endWithQuestion(lead, /\?\s*$/.test(lead) ? null : 'Shall I set that up?'),
    // A yes-or-no question: the two answers as chips
    suggestions: pc ? [go('Yes, please', 'custom'), { label: 'No, thanks', kind: 'say' }] : [],
    pending: pc ? { kind: 'offer', mode: 'custom', pc: pc.code, qc: qc || pc.qc_code || null, need: text(brief, 200) } : null,
  };
}

/** The catch-all provider category for unusual requests (the "Pure Custom Request" one, or any custom-request one). */
function pureCustom(catalog) {
  const customs = catalog.pcs.filter((p) => mechanismOf(catalog, p).behaviour === 'custom_request');
  return customs.find((p) => p.code === 'PC105') || customs.find((p) => /custom/i.test(p.name)) || customs[0] || null;
}

// ---------------------------------------------------------------------------------------------------
// Stage 4: when the normal flow is stuck
// ---------------------------------------------------------------------------------------------------

/** Stuck before a provider category is chosen. */
async function resolveStuckDirect(env, topic, reason, candidates = []) {
  return { done: await resolveStuck(env, topic, reason, { candidates }) };
}

async function resolveStuck(env, topic, reason, { route = null, candidates = [], depth = 0, mode = null, consent = false } = {}) {
  const { catalog } = env;
  env.trace.push({ stage: 'exception', reason });
  const said = [...(topic.said || []), env.text].filter(Boolean);
  const pcRoute = route && catalog.pcById.get(route.pc);

  // The exception agent: reads everything and picks the next step
  let action = null;
  if (env.useAI && depth < 1) {
    try {
      action = await resolveException(env, { reason, topic, route, candidates, said });
      env.trace.push({ stage: 'exception', ok: true, action: action.action, why: action.why });
    } catch (err) {
      env.errors.push(`resolver: ${err.message}`);
      env.trace.push({ stage: 'exception', ok: false, note: err.message });
    }
  }
  // Without it (or when it fails): a plain rule that always leads somewhere
  if (!action) action = deterministicAction(env, { route, said, candidates, topic });
  env.trace.push({ stage: 'exception', applied: action.action, via: action.via || 'agent' });

  if (action.action === 'route' && action.pc && catalog.pcByCode.has(action.pc) && depth < 2) {
    return converse(env, { hint: { pc: action.pc }, depth: depth + 1 });
  }
  // One extra question from the exception agent at most: after that it is a route, an offer or a custom request
  if (action.action === 'ask' && topic.routeAsks > env.limits.maxRouteQuestions) {
    env.trace.push({ stage: 'exception', note: 'asked enough: choosing a way forward instead of asking again' });
    action = deterministicAction(env, { route, said, candidates, topic: { ...topic, pending: true } });
    if (action.action === 'ask') action = { action: 'custom', via: 'rule', brief: said.join('. ') };
  }
  if (action.action === 'ask' && action.question && !(topic.last?.reply && topic.last.reply === action.question)) {
    // Possible answers as chips the resident can tap or ignore
    const chips = cleanSuggestions((action.options || []).filter((o) => o?.label), { validPc: (c) => catalog.pcByCode.has(c) });
    const routeTo = chips.filter((o) => o.pc).map((o) => o.pc);
    return {
      outcome: 'follow_up', phase: route ? 'details' : 'route', reply: action.reply ? `${action.reply} ${action.question}`.trim() : action.question,
      route, category_id: pcRoute?.id || null, category_name: pcRoute?.name || null, subcategory: null, card: topic.draft?.card || {},
      title: '', suggestions: chips, input_hint: null, ask_photo: false, urgency: 'normal',
      pending: routeTo.length ? { kind: 'route', candidates: routeTo } : { kind: 'detail', fields: [] },
      routeAsks: topic.routeAsks + 1, explores: topic.explores, turns: (topic.turns || 0) + 1, asked: topic.asked, new_topic: false,
    };
  }
  if (action.action === 'proceed' && route && pcRoute) {
    // Enough is known: offer to set it up (or show it, if the resident already said go); the card fills any gaps
    const draftCard = topic.draft?.route?.pc === pcRoute.id ? topic.draft.card || {} : {};
    const fromWords = Object.entries(keywordCard(said.join('. '), cardSchemaFor(catalog, pcRoute))).filter(([k]) => isEmpty(draftCard[k]));
    return finish(env, { route, pc: pcRoute, raw: { reply: action.reply, next: consent ? 'card' : 'offer', card: Object.fromEntries(fromWords), fallback: !env.useAI }, topic, mode, consent });
  }
  if (action.action === 'info') return chatOutcome(env, action.reply || GREETING, topic);
  // Dead end: offer a custom request for a Habrio Assistant, never "sorry, we can't help"
  return customOffer(env, {
    reply: action.reply || 'I want to get this right, so a Habrio Assistant should look at it.',
    brief: text(action.brief, 1500) || said.join('. ') || 'See photos', topic, pcCode: pcRoute && mode === 'custom' ? pcRoute.code : null,
  });
}

/** What to do when the exception agent is off or failed. Always ends somewhere useful. */
function deterministicAction(env, { route, said, candidates, topic }) {
  const { catalog } = env;
  if (route) return { action: 'proceed', via: 'rule', reply: '' };
  const k = keywordRoute(said.join('. '), catalog);
  if (k.status === 'resolved') return { action: 'route', pc: k.top.pc.code, via: 'rule' };
  if (k.candidates?.length >= 2 && topic.routeAsks < env.limits.maxRouteQuestions + 1 && !topic.pending) {
    const names = k.candidates.map((c) => shortName(c.pc.name));
    return { action: 'ask', via: 'rule', question: `Which of these is closest: ${listWords(names.map((n) => n.toLowerCase()))}?`, options: k.candidates.map((c, i) => ({ label: names[i].slice(0, 40), pc: c.pc.code })) };
  }
  return { action: 'custom', via: 'rule', brief: said.join('. ') };
}

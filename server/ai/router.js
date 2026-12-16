// Habrio's concierge brain. One resident message goes in, one structured outcome comes out; the app
// draws cards from it and the AI never creates a booking by itself.
//
//   message ─▶ 1. UNDERSTAND  a natural reply; answers questions about Habrio; works out the need:
//                             broad area (query category) → who should do it (provider category).
//                             Until the provider category is clear, it just keeps the conversation going.
//              2. CONCIERGE   the provider category is known: what it and its fulfilment mechanism need, the card
//              3. RULES       decide: ask one more thing, or show the card / places / custom request (rules.js)
//              4. RESOLVER    the exception agent, when 1–3 get stuck (exception.js), then a keyword fallback
//
// The catalogue (query categories, provider categories, fulfilment mechanisms) is edited in the admin dashboard.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { many, one } from '../db.js';
import { callGeminiJSON } from './gemini.js';
import { loadCatalog, outcomeFor, mechanismOf, cardSchemaFor, catalogIndex, mechanismsIndex, categoryBrief, fieldsBrief } from './knowledge.js';
import { understandPrompt, conciergePrompt } from './prompts.js';
import { resolveException } from './exception.js';
import { EMERGENCY_DEFAULTS, EMERGENCY_FALLBACK } from '../lib/catalog.js';
import {
  limitsFrom, readTopic, transcript, cleanCard, resolveSchema, isEmpty, missingRequired, usefulDetails, cardDefaults, stuckFields,
  withoutQuestions, endWithQuestion, assignPending, keywordRoute, keywordCard, questionFor, looksUrgent, routeCertainty, emergencySign, listPrompt,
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
const MAX_EXPLORE_TURNS = 5; // turns of open conversation about one need before the exception agent helps decide
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v, n = 300) => (v && String(v).trim() && String(v) !== 'null' ? String(v).trim().slice(0, n) : '');
const GENERAL_OPTIONS = ['Something needs repair', 'Order groceries', 'Help at home'];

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
    ctx: contextOverride || published.content, published, society, catalog, places, recentRequests, history, photos, text: said.trim(),
    enabledIds: new Set(enabledRows.map((r) => r.category_id)),
    limits: limitsFrom(Object.fromEntries(settingRows.map((r) => [r.key, r.value]))),
    providersByCat: providerRows.reduce((m, r) => ((m[r.category_id] ||= []).push(r), m), {}),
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
 * @param {{pc?: string}|null} p.hint  the resident tapped a provider category (a tile or an option)
 * @param {object} [p.contextOverride]  AI context content to test (admin test chat)
 * @param {boolean} [p.isTest]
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
    result = customOutcome(env, { reply: 'I could not work that out on my own, so I have written it up for the Habrio team. Check it and send it across; they will come back with a plan.', brief: env.text || 'See photos', topic: readTopic(history) });
  }
  result.photos = [...new Set([...(result.new_topic ? [] : readTopic(history).photos), ...photos])].slice(-6);
  result.trace = env.trace;
  result.engine = result.engine || (env.useAI && !env.errors.length ? config.geminiModel : env.useAI ? `${config.geminiModel} + fallback` : 'fallback');
  if (env.errors.length) result.ai_error = env.errors.join(' | ').slice(0, 400);

  await one(
    `INSERT INTO ai_logs (user_id, conversation_id, context_version, is_test, input_text, photo_count, output, engine, latency_ms, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [userId, conversationId, contextOverride ? null : env.published.version, isTest, said || '', photos.length, JSON.stringify(result), result.engine, Date.now() - started, result.ai_error || null],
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
  const d = r.done;
  if (d?.pending?.kind === 'route') return { status: 'asked', candidates: d.pending.options.map((o) => o.pc), errors: env.errors };
  if (d?.pending?.kind === 'explore') return { status: 'asked', candidates: d.pending.candidates || [], errors: env.errors };
  return { status: 'other', outcome: d?.outcome, errors: env.errors };
}

// ---------------------------------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------------------------------

const emptyTopic = () => ({ draft: null, last: null, pending: null, turns: 0, routeAsks: 0, explores: 0, asked: {}, shown: null, said: [], photos: [], queue: [] });

async function converse(env, { hint = null, fresh = false, depth = 0 } = {}) {
  const { catalog, text: said } = env;
  // A fresh topic starts from this message alone; other needs the resident mentioned earlier stay queued.
  const topic = fresh ? { ...emptyTopic(), queue: readTopic(env.history).queue } : readTopic(env.history);
  // A tap on a need the resident mentioned earlier starts that need afresh: nothing of the open card carries over
  if (!fresh && hint?.pc && topic.draft && topic.queue.some((n) => n.pc === hint.pc)) {
    const next = await converse(env, { hint, fresh: true, depth });
    next.new_topic = true;
    return next;
  }

  // 1. Which provider category is this?
  let route = null;
  let routed = { queue: topic.queue };
  const tapped = hint?.pc || optionTapped(topic, said);
  if (tapped && catalog.pcByCode.has(tapped)) {
    route = routeFromPc(catalog, tapped, 1, said);
    env.trace.push({ stage: 'route', how: 'tap', pc: tapped });
  } else if (topic.draft?.route?.pc && !['route', 'explore'].includes(topic.pending?.kind) && !emergencySign(said)) {
    // Same need: an answer to Habrio's question, or a change to the card. No second understanding call;
    // if the resident has moved on to something else, the concierge says so (new_topic) and it starts again.
    // Words like "fire" or "gas leak" always go back to understanding, so an emergency never lands on another card.
    route = topic.draft.route;
    env.trace.push({ stage: 'route', how: 'continue', pc: route.pc_code });
  } else {
    routed = await understand(env, topic);
    if (routed.done) return withQueue(routed.done, topic.queue);
    route = routed.route;
  }
  if (!route) return resolveStuck(env, topic, 'no_route', { depth });

  // 2. Talk about it and fill the card
  const pc = catalog.pcById.get(route.pc);
  if (!pc) return resolveStuck(env, topic, 'unknown_provider_category', { depth });
  // An emergency needs no conversation: the numbers and steps are fixed, so they show at once
  if (outcomeFor(catalog, pc, env.enabledIds).outcome === 'emergency') return withQueue(emergencyOutcome(env, { route, pc, topic }), topic.queue);
  const raw = await converseAbout(env, { route, pc, topic, tapped: Boolean(tapped) });
  if (raw.new_topic && !fresh && !tapped) {
    env.trace.push({ stage: 'topic', note: 'the resident moved to a different need' });
    const next = await converse(env, { fresh: true, depth });
    next.new_topic = true;
    return next;
  }
  if (raw.failed) return resolveStuck(env, topic, 'concierge_failed', { route, depth });

  // 3. Rules decide what happens next
  if (routed.urgency === 'urgent') raw.urgency = 'urgent';
  const queue = mergeQueue(topic.queue, routed.queue, raw.also, route, catalog);
  return withQueue(finish(env, { route, pc, raw, topic }), queue);
}

/** A tap on one of the options offered last turn goes straight to that provider category. */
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

function mergeQueue(old, fromRouter = [], also = [], route, catalog) {
  const out = [];
  const stems = (t) => new Set(String(t).toLowerCase().match(/[a-z]+/g)?.filter((w) => w.length > 2).map((w) => w.replace(/(ing|ers|er|es|s)$/, '')) || []);
  const same = (a, b) => { const x = stems(a); const y = stems(b); const common = [...x].filter((w) => y.has(w)).length; return common >= Math.min(x.size, y.size, 2) && common / Math.max(1, Math.min(x.size, y.size)) >= 0.5; };
  const mine = `${route.pc_name} ${route.summary || ''}`;
  for (const n of [...(old || []), ...(fromRouter || []), ...(Array.isArray(also) ? also : [])]) {
    const pc = n.pc && catalog.pcByCode.has(n.pc) ? n.pc : null;
    const summary = text(n.summary, 120);
    if (!summary || pc === route.pc_code || same(summary, mine)) continue;
    if (out.some((o) => (pc && o.pc === pc) || same(o.summary, summary))) continue;
    out.push({ summary, pc });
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
      const note = ['route', 'explore'].includes(topic.pending?.kind) && topic.last?.reply
        ? `You said to the resident: "${topic.last.reply}". Their new message continues from that.` : '';
      analysis = await askUnderstand(env, topic, note);
    } catch (err) {
      env.errors.push(`understand: ${err.message}`);
      env.trace.push({ stage: 'understand', ok: false, note: err.message });
    }
  }
  if (!analysis) return understandByKeywords(env, topic);

  env.trace.push({ stage: 'understand', ok: true, kind: analysis.kind, qc: analysis.qc, pc: analysis.needs[0]?.pc, confidence: analysis.needs[0]?.confidence });
  if (analysis.kind === 'general') {
    return { done: chatOutcome(env, analysis.reply || 'Hi! I am Habrio. Tell me what you need at home and I will sort it out.', analysis.options.map((o) => o.label).slice(0, 3), topic) };
  }
  if (analysis.kind === 'out_of_scope') return { done: outOfScope(env, analysis.reply, topic) };
  if (analysis.kind === 'status') {
    // Fixed words: the AI must not promise anything the app does not do
    const done = chatOutcome(env, 'That sounds like it is about a booking you already have. Open it to see where it stands, message the Assistant, or report a problem and the Habrio team will pick it up.', [], topic);
    done.action = { label: 'Open my requests', to: '/resident/requests' };
    return { done };
  }

  const sure = routeCertainty(analysis, limits);
  env.trace.push({ stage: 'rules', note: sure.clear ? `provider category clear (${sure.best.pc}, ${Math.round(sure.sure * 100)}%)` : 'provider category not clear yet: conversation continues' });
  if (sure.clear) {
    return {
      route: routeFromPc(catalog, sure.best.pc, sure.sure, sure.best.summary || env.text),
      queue: analysis.needs.slice(1).map((n) => ({ summary: n.summary || catalog.pcByCode.get(n.pc)?.name, pc: n.pc })),
      urgency: analysis.urgency,
    };
  }
  return explore(env, topic, analysis);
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
  const needs = (Array.isArray(raw.needs) ? raw.needs : []).filter((n) => valid(n.pc)).map((n) => ({ pc: n.pc, confidence: conf(n.confidence), summary: text(n.summary, 120) })).slice(0, 4);
  const candidates = (Array.isArray(raw.candidates) ? raw.candidates : []).filter((n) => valid(n.pc)).map((n) => ({ pc: n.pc, confidence: conf(n.confidence) })).slice(0, 4);
  const options = (Array.isArray(raw.options) ? raw.options : []).filter((o) => text(o?.label, 60)).map((o) => ({ label: text(o.label, 60), pc: valid(o.pc) ? o.pc : null })).slice(0, 4);
  const kind = ['need', 'general', 'out_of_scope', 'status'].includes(raw.kind) ? raw.kind : 'need';
  const reply = text(raw.reply, 1200);
  if (kind === 'need' && !needs.length && !candidates.length && !reply) throw new Error('the AI named no provider category and wrote no reply');
  return { kind, reply, qc: catalog.qcByCode.has(raw.qc) ? raw.qc : null, needs, candidates, options, question: text(raw.question, 240), urgency: raw.urgency === 'urgent' ? 'urgent' : 'normal' };
}

/**
 * The provider category is not clear yet: keep the conversation going in the AI's own words.
 * A question with options tied to provider categories counts towards the routing-question limit;
 * open conversation (a party being planned) gets a few turns before the exception agent helps decide.
 */
function explore(env, topic, analysis) {
  const { limits } = env;
  const pcOptions = analysis.options.filter((o) => o.pc);
  const candidates = [...analysis.needs, ...analysis.candidates].map((c) => c.pc).filter((v, i, a) => a.indexOf(v) === i);
  if (pcOptions.length >= 2) {
    if (topic.routeAsks >= limits.maxRouteQuestions) {
      env.trace.push({ stage: 'rules', note: `routing question limit (${limits.maxRouteQuestions}) reached` });
      return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
    }
    // Never the same question twice: the resident typed instead of tapping and it is no clearer, so move on
    const key = (list) => list.slice(0, 4).map((o) => o.pc).sort().join();
    if (topic.pending?.kind === 'route' && topic.pending.options?.length && key(topic.pending.options) === key(pcOptions)) {
      env.trace.push({ stage: 'rules', note: 'same routing question as last time: not asking it again' });
      return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
    }
  } else if (topic.explores >= MAX_EXPLORE_TURNS) {
    env.trace.push({ stage: 'rules', note: `${MAX_EXPLORE_TURNS} turns of conversation without a clear provider category` });
    return resolveStuckDirect(env, topic, 'still_unclear_after_questions', candidates.map((pc) => ({ pc })));
  }
  if (!analysis.reply) {
    if (!pcOptions.length) return resolveStuckDirect(env, topic, 'no_candidates', candidates.map((pc) => ({ pc })));
  }
  const reply = endWithQuestion(analysis.reply || 'Which of these is closest to what you need?', analysis.question || null);
  const routing = pcOptions.length >= 2;
  return {
    done: {
      outcome: 'follow_up', phase: routing ? 'route' : 'explore', reply, route: null, category_id: null, category_name: null, subcategory: null, card: {},
      title: '', quick_replies: analysis.options.map((o) => o.label).slice(0, 4), input_hint: null, ask_photo: false, urgency: analysis.urgency,
      pending: routing ? { kind: 'route', options: pcOptions.slice(0, 4) } : { kind: 'explore', qc: analysis.qc, candidates, options: pcOptions },
      qc: analysis.qc, routeAsks: topic.routeAsks + (routing ? 1 : 0), explores: topic.explores + 1, turns: topic.turns, asked: topic.asked, new_topic: false,
    },
  };
}

/** No AI (or it failed): keywords over the catalogue's names, services and example phrases. */
function understandByKeywords(env, topic) {
  const { catalog } = env;
  const msg = [...(topic.said || []).slice(-3), env.text].filter(Boolean).join('. ');
  const k = keywordRoute(msg, catalog);
  env.trace.push({ stage: 'understand', how: 'keywords', status: k.status, top: k.top?.pc.code });
  if (k.status === 'resolved') return { route: routeFromPc(catalog, k.top.pc.code, k.confidence, msg.slice(0, 80)), queue: [] };
  if (!env.text && env.photos.length) return { done: followUp(env, { reply: 'Thanks for the photo! What would you like done about it?', options: ['Repair it', 'Buy a replacement', 'Something else'], topic }) };
  if (/^(hi|hello|hey|namaste|thanks|thank you|ok|okay)\b/i.test(env.text) && env.text.split(/\s+/).length <= 4) {
    return { done: chatOutcome(env, 'Hi! I am Habrio. Tell me what you need at home: a repair, cleaning, help at home, groceries, medicines, tiffin, or anything else.', GENERAL_OPTIONS, topic) };
  }
  if (k.status === 'ambiguous') {
    return explore(env, topic, { reply: 'Which of these is closest to what you need?', question: null, qc: null, needs: [], candidates: [], urgency: 'normal',
      options: k.candidates.map((c) => ({ label: c.pc.name.replace(/\s*\(.*\)\s*$/, '').slice(0, 60), pc: c.pc.code })) });
  }
  return resolveStuckDirect(env, topic, 'keywords_found_nothing');
}

// ---------------------------------------------------------------------------------------------------
// Stage 2: concierge
// ---------------------------------------------------------------------------------------------------

const isInstant = (pc, mech) => mech.behaviour === 'live_booking' && /instant|immediate|on-demand/i.test(`${pc.timing_modes || ''} ${pc.name}`);

async function converseAbout(env, { route, pc, topic, tapped = false }) {
  const { catalog } = env;
  const sameDraft = topic.draft?.route?.pc === pc.id ? topic.draft : null;
  const schema = cardSchemaFor(catalog, pc);
  const card = sameDraft?.card || {};
  const brief = categoryBrief(pc, catalog, env.enabledIds, env.providersByCat[pc.id] || [], sameDraft?.subcategory || '');
  const behaviour = brief.offered ? brief.mech.behaviour : 'custom_request';
  const said = [...(topic.said || []), env.text].filter(Boolean).join('. ');
  if (env.useAI) {
    try {
      const preset = cardDefaults(card, schema, { urgent: looksUrgent(said), instant: isInstant(pc, brief.mech), text: said });
      const system = conciergePrompt({
        ctx: env.ctx, society: env.society, recentRequests: env.recentRequests, route, brief, behaviour,
        fields: brief.outcome === 'custom' ? '' : fieldsBrief(schema, card, sameDraft?.asked || {}, preset),
        card, places: behaviour === 'self_serve' ? env.places : [], queued: topic.queue || [], limits: env.limits, questionsAsked: sameDraft?.turns || 0,
        shown: Boolean(topic.shown && topic.shown.route?.pc === pc.id),
        nowOutcome: { service: behaviour === 'provider_request' ? 'a request; the Assistant finds a provider' : 'a booking card', custom: 'a custom request for the Habrio team (if feasible)', self_service: 'nearby places, with an Assistant errand on offer' }[brief.outcome] || brief.outcome,
      });
      const parts = await messageParts(env, topic);
      const t0 = Date.now();
      const raw = await callGeminiJSON({ system, parts, deadline: env.deadline }); // retries once by itself on a blip
      env.trace.push({ stage: 'concierge-call', ms: Date.now() - t0, chars: system.length });
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the concierge answer was empty');
      env.trace.push({ stage: 'concierge', ok: true, next: raw.next?.type, feasible: raw.feasible });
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
  const words = sameDraft ? env.text : [...(topic.said || []), tapped && topic.said?.length ? '' : env.text].filter(Boolean).join('. ');
  const isWhen = (k) => schema.find((f) => f.key === k)?.kind === 'when';
  const fromWords = Object.entries(keywordCard(words, schema)).filter(([k]) => !sameDraft || isEmpty(card[k]) || isWhen(k));
  return { reply: '', card: Object.fromEntries(fromWords), next: { type: 'ask' }, urgency: looksUrgent(said) ? 'urgent' : 'normal', fallback: true };
}

async function messageParts(env, topic) {
  const convo = transcript(env.history.slice(-14));
  const parts = [{ text: `${convo ? `Conversation so far:\n${convo}\n\n` : ''}Resident's new message: ${env.text || '(sent a photo)'}${env.photos.length ? `\n(${env.photos.length} photo(s) attached)` : ''}` }];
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

/** "Plumber: kitchen tap leaking": the service, then what the resident said it is about. */
function titleFor(pc, route, card, given) {
  if (given) return given;
  if (!route || !pc) return '';
  const about = ['problem', 'issue', 'need', 'scope', 'brief'].map((k) => card?.[k]).find((v) => v && typeof v === 'string')
    || (Array.isArray(card?.tasks) ? card.tasks.join(', ') : '') || route.summary || '';
  const short = String(about).replace(/\s+/g, ' ').trim();
  return `${pc.name.replace(/\s*\(.*\)\s*$/, '')}${short ? `: ${short.length > 40 ? `${short.slice(0, 39)}…` : short}` : ''}`.slice(0, 80);
}

function baseResult(env, { route, pc, topic, card = {}, urgency = 'normal', title = '', service = null }) {
  const subs = pc ? (env.catalog.subsByPc.get(pc.id) || []).map((s) => s.name) : [];
  const sub = subs.find((n) => n === service) || (topic.draft?.route?.pc === pc?.id ? topic.draft.subcategory : null) || null;
  return {
    route, category_id: pc?.id || null, category_name: pc?.name || null, subcategory: sub, card,
    title: titleFor(pc, route, card, title),
    urgency, quick_replies: [], input_hint: null, ask_photo: false, new_topic: false, pending: null,
    turns: topic.turns, asked: topic.asked, routeAsks: topic.routeAsks, explores: 0,
    mechanism: pc ? mechanismInfo(mechanismOf(env.catalog, pc)) : null,
  };
}

function finish(env, { route, pc, raw, topic, force = false }) {
  const { limits, catalog } = env;
  const { outcome: kind, offered, mech } = outcomeFor(catalog, pc, env.enabledIds);
  const sameDraft = topic.draft?.route?.pc === pc.id ? topic.draft : null;
  const schema = cardSchemaFor(catalog, pc);
  const urgent = raw.urgency === 'urgent' || looksUrgent(env.text) || sameDraft?.urgency === 'urgent';
  const title = text(raw.title, 80);
  const reply = text(raw.reply, 1200);
  const said = [...(topic.said || []), env.text].filter(Boolean);
  const service = text(raw.service, 120) || null;

  if (kind === 'emergency') return emergencyOutcome(env, { route, pc, topic });

  // A custom request only when a Habrio Assistant can really do it; otherwise a kind, helpful answer
  if (kind === 'custom' && raw.feasible === false && !force) {
    env.trace.push({ stage: 'rules', note: `not feasible as a custom request: ${text(raw.infeasible_reason, 160) || 'no reason given'}` });
    const done = chatOutcome(env, reply || 'That is not something a Habrio Assistant can do, I am afraid. Tell me if there is anything else I can help with at home.', [], topic);
    done.not_feasible = { reason: text(raw.infeasible_reason, 300) || null, considered: route };
    return done;
  }

  // Who the resident answered: a tap or typed text belongs to the question just asked
  const pendingFields = topic.last?.pending?.kind === 'detail' ? topic.last.pending.fields : [];
  let card = { ...(sameDraft?.card || {}), ...cleanCard(raw.card || {}, schema) };
  card = assignPending(card, schema, pendingFields, env.text);
  card = describeInOwnWords(card, schema, { route, said, limits });
  card = cardDefaults(card, schema, { urgent, instant: isInstant(pc, mech), text: said.join(' ') });
  const asked = { ...(sameDraft?.asked || {}) };
  const skipped = stuckFields(asked, card);
  if (skipped.size) env.trace.push({ stage: 'rules', note: `stopped asking about ${[...skipped].join(', ')}: asked twice, no answer` });

  // Places nearby (self-serve), with an Assistant errand for the mechanism's fee
  if (kind === 'self_service') {
    const ids = (Array.isArray(raw.place_ids) ? raw.place_ids : []).map(Number);
    let found = env.places.filter((p) => ids.includes(p.id));
    if (!found.length) found = placesByKeyword(env.places, `${pc.name} ${said.join(' ')}`);
    if (found.length) {
      const r = baseResult(env, { route, pc, topic, card, urgency: urgent ? 'urgent' : 'normal', title, service });
      // custom_first: the places are closed now, or this situation needs the team (a lockout at night)
      return { ...r, outcome: 'self_service', phase: 'done', places: found.slice(0, 3), custom_first: raw.custom_instead === true,
        custom_brief: text(raw.custom_brief, 1500) || said.join('. ') || 'See photos',
        reply: withoutQuestions(reply) || pc.fallback_message || 'These nearby places should have it. If you would rather not go, a Habrio Assistant can do it for you.',
        handover: cleanHandover(raw.handover, said, { title: r.title, card, schema, pc, route }) };
    }
    env.trace.push({ stage: 'rules', note: 'no place in the database fits: offering a custom request instead of a dead end' });
    return customOutcome(env, { reply: `I do not have a verified place for that yet. ${pc.fallback_message || ''}`.trim() + ' A Habrio Assistant can get it done for you as a custom request.', brief: said.join('. ') || 'See photos', topic, route, pc, card, raw });
  }

  // Booking or custom request: what is still missing decides whether to ask
  const customKind = kind === 'custom';
  const required = customKind ? [] : missingRequired(schema, card, skipped);
  const turnsUsed = sameDraft?.turns || 0;
  const cardShown = Boolean(topic.shown && topic.shown.route?.pc === pc.id);

  // "Thanks", "ok", a side question after the card is shown: answer it and leave the card where it is
  if (cardShown && !force && kind === 'service' && topic.shown.outcome === 'service' && sameCard(card, topic.shown.card)) {
    const done = chatOutcome(env, withoutQuestions(reply) || 'Your request is ready above: check it and confirm.', [], topic);
    done.note = 'card unchanged';
    return done;
  }
  const canAsk = !force && !cardShown && turnsUsed < limits.maxQuestions;
  let askFields = [];
  let freeQuestion = null;
  if (canAsk && required.length) askFields = required.slice(0, 2);
  else if (canAsk && raw.next?.type === 'ask' && turnsUsed < limits.softQuestions && !(urgent && !required.length)) {
    const wanted = (Array.isArray(raw.next.fields) ? raw.next.fields : []).map((k) => schema.find((f) => f.key === k))
      .filter((f) => f && f.type !== 'photo' && f.kind !== 'when' && f.kind !== 'extra' && isEmpty(card[f.key]) && !skipped.has(f.key));
    const useful = new Set(usefulDetails(schema, card, asked, skipped).concat(required).map((f) => f.key));
    askFields = wanted.filter((f) => useful.has(f.key) || f.required).slice(0, 2);
    // Free-form question for a custom request when the brief is still thin
    if (!askFields.length && customKind && text(raw.next.question) && !(sameDraft?.asked?._q > 0)) freeQuestion = text(raw.next.question, 220);
  }
  // A custom request with almost nothing to go on gets one open question, never more
  if (customKind && canAsk && !askFields.length && !freeQuestion && !(asked._q > 0) && thin(said, env.photos, topic.photos)) {
    freeQuestion = raw.fallback ? 'Could you tell me a bit more about what you need?' : questionFor(pc, schema.filter((f) => f.required));
  }

  if (askFields.length || freeQuestion) {
    return askOutcome(env, { route, pc, topic, schema, card, asked, askFields, freeQuestion, raw, reply, urgent, title, kind, turnsUsed, service });
  }

  // Enough is known: show the card (or the custom request)
  const r = baseResult(env, { route, pc, topic, card, urgency: urgent ? 'urgent' : 'normal', title, service });
  r.asked = asked;
  r.turns = turnsUsed;
  const remaining = missingRequired(schema, card);
  const handover = cleanHandover(raw.handover, said, { title: r.title, card, schema, pc, route, missing: remaining.map((f) => f.key) });
  const behaviour = offered ? mech.behaviour : 'custom_request';
  const lead = withoutQuestions(reply) || (customKind
    ? 'This one is best handled by the Habrio team. I have written it up below: check it and send it across.'
    : behaviour === 'provider_request' ? 'Here is your request. Check it and send it: your Habrio Assistant will find the right person.' : 'Here is your booking. Please check it and confirm.');
  if (customKind) {
    return { ...r, outcome: 'custom', phase: 'done', reply: lead, custom_brief: text(raw.custom_brief, 1500) || briefFrom(said, card, schema) || 'See photos',
      not_offered_here: !offered, handover };
  }
  return { ...r, outcome: 'service', phase: 'done', reply: lead, missing: remaining.map((f) => f.key), handover,
    show_shops: behaviour === 'shop_delivery' && isEmpty(card.items) && isEmpty(card.medicines) };
}

/** "What is the problem?" is already answered when they said "my tap is leaking": do not ask it back. */
const DESCRIBE_KEYS = ['problem', 'issue', 'scope', 'need', 'brief'];
function describeInOwnWords(card, schema, { route, said, limits }) {
  const f = schema.find((x) => DESCRIBE_KEYS.includes(x.key) && ['text', 'textarea'].includes(x.type));
  const own = said.join('. ');
  if (!f || !isEmpty(card[f.key]) || route.confidence < limits.confidence || own.split(/\s+/).filter(Boolean).length < 3) return card;
  return { ...card, [f.key]: (route.summary && route.summary.split(/\s+/).length >= 2 ? route.summary : own).slice(0, 300) };
}

const thin = (said, photos = [], earlierPhotos = []) => said.join(' ').split(/\s+/).filter(Boolean).length < 4 && !photos.length && !earlierPhotos.length;

const sameCard = (a = {}, b = {}) => {
  const canon = (c) => JSON.stringify(Object.keys(c).filter((k) => !isEmpty(c[k])).sort().map((k) => [k, c[k]]));
  return canon(a) === canon(b);
};

/** The next question: natural, one at a time, with tappable answers when there are likely ones. */
function askOutcome(env, { route, pc, topic, schema, card, asked, askFields, freeQuestion, raw, reply, urgent, title, kind, turnsUsed, service }) {
  const first = askFields[0];
  // The AI's own wording is used only when it asks about what the rules chose; otherwise its question is
  // replaced, so the answer is filed under the field that was really asked.
  const aiFields = Array.isArray(raw.next?.fields) ? raw.next.fields : [];
  const aiAsks = raw.next?.type === 'ask' && text(raw.next?.question) && (!askFields.length || askFields.some((f) => aiFields.includes(f.key)));
  const question = freeQuestion || (aiAsks ? text(raw.next.question, 240) : questionFor(pc, askFields));
  const lead = freeQuestion || aiAsks ? text(reply, 900) : withoutQuestions(text(reply, 900));
  const nextAsked = { ...asked };
  for (const f of askFields) nextAsked[f.key] = (nextAsked[f.key] || 0) + 1;
  if (freeQuestion) nextAsked._q = (nextAsked._q || 0) + 1;
  const optionList = aiAsks || freeQuestion ? (Array.isArray(raw.options) ? raw.options : []).map((o) => text(typeof o === 'string' ? o : o?.label, 60)).filter(Boolean) : [];
  let options = optionList.slice(0, 4);
  if (!options.length && first?.type === 'choice') options = (first.options || []).slice(0, 4);
  const shop = mechanismOf(env.catalog, pc).behaviour === 'shop_delivery' && askFields.some((f) => ['items', 'medicines'].includes(f.key));
  const r = baseResult(env, { route, pc, topic, card, urgency: urgent ? 'urgent' : 'normal', title, service });
  return {
    ...r, outcome: 'follow_up', phase: 'details', reply: endWithQuestion(lead, question), quick_replies: options,
    input_hint: (aiAsks || freeQuestion ? text(raw.input_hint, 80) : '') || (first?.type === 'items' ? listPrompt(first).hint : null),
    ask_photo: (aiAsks && raw.ask_photo === true) || shop || askFields.some((f) => f.type === 'items' && /photo|prescription|list/i.test(f.label)),
    show_shops: shop, pending: { kind: 'detail', fields: askFields.map((f) => f.key) }, asked: nextAsked, turns: turnsUsed + 1,
    missing: missingRequired(schema, card).map((f) => f.key), custom_brief: kind === 'custom' ? text(raw.custom_brief, 1500) || null : null,
    handover: null,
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
  const { card = {}, schema = [], pc = null, route = null, missing = [] } = out;
  const label = (k) => schema.find((f) => f.key === k)?.label || k.replace(/_/g, ' ');
  const known = Object.entries(card).filter(([k, v]) => !isEmpty(v) && !/^photos?$/.test(k)).map(([k, v]) => `${label(k)}: ${Array.isArray(v) ? v.join(', ') : v}`);
  const list = (v) => (Array.isArray(v) ? v.map((x) => text(x)).filter(Boolean).slice(0, 10) : []);
  const when = [card.preferred_date, card.time_window, card.delivery_slot, card.start_date].filter((x) => !isEmpty(x)).join(' ');
  const next = route?.behaviour === 'provider_request' ? `Find a suitable provider for ${pc?.name} within 1–2 days and set up a call or visit with the resident`
    : pc ? `Match a provider for ${pc.name}${route?.mechanism_name ? ` (${route.mechanism_name})` : ''} and confirm the slot with the resident` : 'Call the resident to understand the need';
  return {
    summary: text(h?.summary) || out.title || text(said[0]),
    details: [...known, ...said.map((s) => `Resident said: ${text(s)}`)].slice(0, 12),
    timing: text(h?.timing) || when || null,
    budget: text(h?.budget) || text(card.budget) || null,
    next_actions: list(h?.next_actions).length ? list(h.next_actions) : [next],
    open_questions: list(h?.open_questions).length ? list(h.open_questions) : missing.map((k) => `${label(k)}?`),
  };
}

// ---------------------------------------------------------------------------------------------------
// Outcomes that do not need the concierge
// ---------------------------------------------------------------------------------------------------

function followUp(env, { reply, options = [], topic }) {
  return { outcome: 'follow_up', phase: 'explore', reply, route: null, category_id: null, category_name: null, subcategory: null, card: {}, title: '',
    quick_replies: options, input_hint: null, ask_photo: true, urgency: 'normal', pending: { kind: 'explore', candidates: [], options: [] },
    routeAsks: topic.routeAsks, explores: topic.explores + 1, turns: topic.turns, asked: topic.asked, new_topic: false };
}

function chatOutcome(env, reply, options, topic) {
  return { outcome: 'chat', phase: 'chat', reply, route: null, category_id: null, category_name: null, subcategory: null, card: {}, title: '', quick_replies: options || [],
    input_hint: null, ask_photo: false, urgency: 'normal', pending: null, routeAsks: 0, explores: 0, turns: 0, asked: {}, new_topic: false };
}

function outOfScope(env, reply, topic, extra = {}) {
  return { outcome: 'out_of_scope', phase: 'done', reply: text(reply, 600) || env.ctx.out_of_scope_text || 'That is outside what Habrio does. I can help with anything for your home.',
    route: extra.route || null, category_id: extra.pc?.id || null, category_name: extra.pc?.name || null, subcategory: null, card: {}, title: '',
    quick_replies: [], input_hint: null, ask_photo: false, urgency: 'normal', pending: null, routeAsks: 0, explores: 0, turns: 0, asked: {}, new_topic: false };
}

function emergencyOutcome(env, { route, pc, topic }) {
  const info = EMERGENCY_DEFAULTS[pc.code] || EMERGENCY_FALLBACK;
  const r = baseResult(env, { route, pc, topic, urgency: 'urgent', title: `EMERGENCY: ${pc.name}`.slice(0, 80) });
  const said = [...(topic.said || []), env.text].filter(Boolean);
  // Numbers and steps come from the app, never from the AI; the words stay short and calm
  return { ...r, outcome: 'emergency', phase: 'done', reply: `${info.headline}. Please call the number below right now and follow the steps. I am alerting the Habrio Assistant so someone follows up with you.`,
    emergency: info, urgency: 'urgent', custom_brief: said.join('. '), handover: cleanHandover(null, said, { title: r.title, pc, route }) };
}

function customOutcome(env, { reply, brief, topic, route = null, pc = null, card = {}, raw = {} }) {
  const r = baseResult(env, { route, pc, topic, card, urgency: looksUrgent(brief) ? 'urgent' : 'normal', title: text(raw.title, 80) || brief.slice(0, 60) });
  const custom = env.catalog.mechs.find((m) => m.behaviour === 'custom_request' && m.active);
  return { ...r, outcome: 'custom', phase: 'done', reply, custom_brief: text(raw.custom_brief, 1500) || brief.slice(0, 1500), not_offered_here: true,
    mechanism: r.mechanism?.behaviour === 'custom_request' ? r.mechanism : mechanismInfo(custom),
    handover: cleanHandover(raw.handover, [brief], { title: r.title, pc, route, card }) };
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

async function resolveStuck(env, topic, reason, { route = null, candidates = [], depth = 0 } = {}) {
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
  // One extra question from the exception agent at most: after that it is a route, a card or a custom request
  if (action.action === 'ask' && topic.routeAsks > env.limits.maxRouteQuestions) {
    env.trace.push({ stage: 'exception', note: 'question limit reached: choosing a way forward instead of asking again' });
    action = deterministicAction(env, { route, said, candidates, topic: { ...topic, pending: true } });
    if (action.action === 'ask') action = { action: 'custom', via: 'rule', brief: said.join('. ') };
  }
  if (action.action === 'ask' && action.question && !(topic.last?.reply && topic.last.reply === action.question)) {
    const options = (action.options || []).filter((o) => o.label).slice(0, 4);
    return {
      outcome: 'follow_up', phase: route ? 'details' : 'route', reply: action.reply ? `${action.reply} ${action.question}`.trim() : action.question,
      route, category_id: pcRoute?.id || null, category_name: pcRoute?.name || null, subcategory: null, card: topic.draft?.card || {},
      title: '', quick_replies: options.map((o) => o.label), input_hint: null, ask_photo: false, urgency: 'normal',
      pending: options.some((o) => o.pc) ? { kind: 'route', options: options.filter((o) => o.pc) } : { kind: 'detail', fields: [] },
      routeAsks: topic.routeAsks + 1, explores: topic.explores, turns: (topic.turns || 0) + 1, asked: topic.asked, new_topic: false,
    };
  }
  if (action.action === 'proceed' && route && pcRoute) {
    // Show the card with what is known; the resident's own words fill what the AI could not read
    const draftCard = topic.draft?.route?.pc === pcRoute.id ? topic.draft.card || {} : {};
    const fromWords = Object.entries(keywordCard(said.join('. '), cardSchemaFor(catalog, pcRoute))).filter(([k]) => isEmpty(draftCard[k]));
    return finish(env, { route, pc: pcRoute, raw: { reply: action.reply, next: { type: 'ready' }, card: Object.fromEntries(fromWords) }, topic, force: true });
  }
  if (action.action === 'info') return chatOutcome(env, action.reply || 'Tell me what you need at home and I will sort it out.', GENERAL_OPTIONS, topic);
  // Dead end: a custom request for the Habrio team, never "sorry, we can't help"
  const brief = text(action.brief, 1500) || said.join('. ') || 'See photos';
  const pure = pureCustom(catalog);
  const pureRoute = pure ? routeFromPc(catalog, pure.code, 0.3, brief.slice(0, 60)) : null;
  return customOutcome(env, {
    reply: action.reply || 'I want to get this right, so I have written it up for the Habrio team. Check it and send it across: they will come back with a plan, and you pay only if it is done.',
    brief, topic, route: pureRoute, pc: pure, card: topic.draft?.card || {},
  });
}

/** What to do when the exception agent is off or failed. Always ends somewhere useful. */
function deterministicAction(env, { route, said, candidates, topic }) {
  const { catalog } = env;
  if (route) return { action: 'proceed', via: 'rule', reply: '' };
  const k = keywordRoute(said.join('. '), catalog);
  if (k.status === 'resolved') return { action: 'route', pc: k.top.pc.code, via: 'rule' };
  if (k.candidates?.length >= 2 && topic.routeAsks < env.limits.maxRouteQuestions + 1 && !topic.pending) {
    return { action: 'ask', via: 'rule', question: 'Which of these is closest?', options: k.candidates.map((c) => ({ label: c.pc.name.slice(0, 60), pc: c.pc.code })) };
  }
  return { action: 'custom', via: 'rule', brief: said.join('. ') };
}

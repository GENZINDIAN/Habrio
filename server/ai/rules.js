// The rules that run Habrio's AI. The AI reads, understands and words things; these rules decide:
// what is still missing, when to stop asking, which outcome a mechanism leads to, and how to break loops.
// Nothing here calls the AI, so it is predictable and easy to test.
import { TIME_WINDOWS, URGENT_WORDS, EMERGENCY_SIGNS } from '../lib/catalog.js';

const DEFAULT_LIMITS = {
  confidence: 0.6,      // below this the provider category is "not clear" and the conversation continues
  gap: 0.15,            // the best route must beat the next one by this much
  maxQuestions: 4,      // hard stop: after this many questions about one need, show what we have
  softQuestions: 1,     // optional detail questions (not required for the booking) are only asked up to here
  maxRouteQuestions: 3, // "which of these?" questions (with options) about one need before the exception agent steps in
};

/** The limits, from the admin settings (ai_confidence, ai_max_questions, ai_soft_questions), kept in a sane range. */
export const limitsFrom = (settings = {}) => {
  const n = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const clamp = (v, lo, hi, d) => (v === null ? d : Math.min(hi, Math.max(lo, v)));
  return {
    confidence: clamp(n(settings.ai_confidence), 0.3, 0.95, DEFAULT_LIMITS.confidence),
    gap: DEFAULT_LIMITS.gap,
    maxQuestions: Math.round(clamp(n(settings.ai_max_questions), 1, 8, DEFAULT_LIMITS.maxQuestions)),
    softQuestions: Math.round(clamp(n(settings.ai_soft_questions), 0, 6, DEFAULT_LIMITS.softQuestions)),
    maxRouteQuestions: DEFAULT_LIMITS.maxRouteQuestions,
  };
};

/** Outcomes that put something on screen for the resident to act on (a card, places, a banner). */
const SHOWN = ['service', 'custom', 'self_service', 'not_offered', 'emergency'];

// ---------------------------------------------------------------------------------------------------
// The conversation so far
// ---------------------------------------------------------------------------------------------------

/**
 * What the chat has already established about the need being discussed now.
 * A topic starts after the last raised request, or where the AI last saw the resident change subject.
 */
export function readTopic(history = []) {
  let start = 0;
  history.forEach((m, i) => {
    if (m.sender === 'system' || m.request_id) start = i + 1;
    else if (m.sender === 'ai' && m.ai_payload?.new_topic) start = Math.max(start, i - 1);
  });
  const msgs = history.slice(start);
  const ai = msgs.filter((m) => m.sender === 'ai' && m.ai_payload);
  const last = [...ai].reverse()[0]?.ai_payload || null;
  const withRoute = [...ai].reverse().find((m) => m.ai_payload.route?.pc)?.ai_payload || null;
  // A pending routing question carries its options, so a tap maps straight to a provider category
  const pending = last?.pending || null;
  return {
    draft: withRoute,
    last,
    pending,
    turns: withRoute?.turns || 0,
    routeAsks: last?.routeAsks || 0,
    explores: last?.explores || 0,
    asked: withRoute?.asked || {},
    shown: [...ai].reverse().find((m) => SHOWN.includes(m.ai_outcome))?.ai_payload || null,
    said: msgs.filter((m) => m.sender === 'resident' && m.body).map((m) => m.body),
    photos: msgs.filter((m) => m.sender === 'resident').flatMap((m) => m.attachments || []),
    queue: last?.queue || withRoute?.queue || [],
  };
}

/** The conversation as the AI reads it, including what it offered and collected each turn. */
export function transcript(history) {
  return history.map((m) => {
    if (m.sender === 'system') return `[${m.body}]`;
    if (m.sender === 'resident') return `Resident: ${m.body}${m.attachments?.length ? ` [sent ${m.attachments.length} photo(s)]` : ''}`;
    const p = m.ai_payload || {};
    const notes = [
      m.ai_outcome && `outcome=${m.ai_outcome}`,
      p.route?.pc_code && `routed=${p.route.pc_code} ${p.route.pc_name}`,
      p.card && Object.keys(p.card).length && `collected=${JSON.stringify(p.card)}`,
      p.quick_replies?.length && `options offered=${JSON.stringify(p.quick_replies)}`,
    ].filter(Boolean).join('; ');
    return `Habrio: ${m.body}${notes ? ` (${notes})` : ''}`;
  }).join('\n');
}

// ---------------------------------------------------------------------------------------------------
// Booking card helpers
// ---------------------------------------------------------------------------------------------------

export const isEmpty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

const norm = (s) => String(s ?? '').toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

/** The option a value means: exact, or "evening" for "Evening (4–8 pm)", "asap" for "As soon as possible". */
export function matchOption(options = [], value) {
  let want = norm(value);
  if (!want) return null;
  if (/^(asap|now|right now|immediately|urgent(ly)?|abhi)$/.test(want)) want = 'as soon as possible';
  const exact = options.find((o) => norm(o) === want) || options.find((o) => norm(o).replace(/\s*\(.*\)$/, '') === want);
  if (exact) return exact;
  const starts = options.filter((o) => norm(o).startsWith(want));
  return starts.length === 1 ? starts[0] : null;
}

export function cleanCard(card, schema) {
  const clean = {};
  for (const f of schema) {
    const v = card?.[f.key];
    if (isEmpty(v) || v === 'null' || v === 'unknown') continue;
    switch (f.type) {
      case 'choice': {
        const hit = matchOption(f.options, v);
        if (hit) clean[f.key] = hit;
        break;
      }
      case 'items': {
        const list = (Array.isArray(v) ? v : String(v).split(/\n|,|;/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 50);
        if (list.length) clean[f.key] = list;
        break;
      }
      case 'number':
        if (Number.isFinite(Number(v))) clean[f.key] = Number(v);
        break;
      case 'date':
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) clean[f.key] = String(v);
        break;
      case 'photo':
        if (Array.isArray(v)) clean[f.key] = v.filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, 6);
        break;
      default:
        clean[f.key] = String(v).slice(0, 2000);
    }
  }
  return clean;
}

/** A subcategory placeholder ($subcategories) can sit in old hand-made cards; resolve it. */
export function resolveSchema(schema, subNames) {
  return (Array.isArray(schema) ? schema : []).map((f) => {
    if (f.type === 'choice' && Array.isArray(f.options) && f.options.includes('$subcategories')) {
      return { ...f, options: f.options.flatMap((o) => (o === '$subcategories' ? subNames : [o])) };
    }
    return f;
  });
}

const FIELD_TYPES_FOR_TEXT = new Set(['text', 'textarea']);

/** Fields the resident must still give (not time: the card has tap buttons for that). */
export function missingRequired(schema, card, skipped = new Set(), { limit = Infinity } = {}) {
  return schema
    .filter((f) => f.required && f.kind !== 'when' && f.kind !== 'card' && f.type !== 'photo' && isEmpty(card[f.key]) && !skipped.has(f.key))
    .slice(0, limit);
}

/** Optional details that can help a provider, in the order the card lists them. */
export function usefulDetails(schema, card, asked, skipped = new Set()) {
  return schema.filter((f) => !f.required && f.kind === 'detail' && f.type !== 'photo' && isEmpty(card[f.key]) && !skipped.has(f.key) && !(asked[f.key] > 0));
}

const TIME_WORDS = /\b(tomorrow|tonight|evening|morning|afternoon|later|next|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday|kal|shaam|subah|raat|\d{1,2}\s*(am|pm|baje))\b/i;

/**
 * What the card can sensibly pre-select, so the resident does not have to tap it:
 *   "right now" needs (urgent, or an instant service with no time mentioned) get today, as soon as possible;
 *   deliveries go out as soon as possible unless a time was mentioned;
 *   a required choice that is only made on the card (payment) starts on its first option.
 * Anything the resident said always wins: defaults only fill empty fields.
 */
export function cardDefaults(card, schema, { urgent, instant, text }) {
  const out = { ...card };
  const field = (k) => schema.find((f) => f.key === k);
  const set = (k, v) => { const f = field(k); if (f && isEmpty(out[k])) { const val = f.type === 'choice' ? matchOption(f.options, v) : v; if (val) out[k] = val; } };
  const timed = TIME_WORDS.test(text || '');
  if (urgent || (instant && !timed)) {
    set('preferred_date', todayIST());
    set('time_window', TIME_WINDOWS[0]);
  }
  if (urgent || !timed) set('delivery_slot', 'As soon as possible');
  for (const f of schema) {
    if (f.kind === 'card' && f.required && f.type === 'choice' && isEmpty(out[f.key]) && f.options?.length) out[f.key] = f.options[0];
  }
  return out;
}

export function todayIST(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}

export function clockIST() {
  const now = new Date();
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(now);
  return { today: todayIST(), tomorrow: todayIST(1), label: day };
}

/** Which fields were asked twice and are still empty: stop asking, the card (or the Assistant) will cover them. */
export const stuckFields = (asked, card) => new Set(Object.entries(asked).filter(([k, n]) => n >= 2 && isEmpty(card[k])).map(([k]) => k));

// ---------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------

/**
 * Is it clear which provider category this is? Clear when the best guess is sure enough and beats the best
 * guess for any other provider category by a margin. Otherwise the conversation goes on (a natural question).
 */
export function routeCertainty({ needs = [], candidates = [] }, limits) {
  const byPc = new Map();
  for (const c of [...needs.slice(0, 1), ...candidates]) {
    if (!byPc.has(c.pc) || byPc.get(c.pc).confidence < c.confidence) byPc.set(c.pc, { ...byPc.get(c.pc), ...c });
  }
  const ranked = [...byPc.values()].sort((a, b) => b.confidence - a.confidence);
  const best = needs[0] ? byPc.get(needs[0].pc) : ranked[0];
  if (!best) return { clear: false, best: null, sure: 0 };
  const rival = ranked.find((c) => c.pc !== best.pc)?.confidence || 0;
  return { clear: best.confidence >= limits.confidence && best.confidence - rival >= limits.gap, best, sure: best.confidence };
}

// ---------------------------------------------------------------------------------------------------
// Reading replies
// ---------------------------------------------------------------------------------------------------

const sentences = (t) => String(t || '').match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|[^.!?]*[.!?]+/g) || [];

/** A reply that comes with a card must not ask anything: take the questions out. */
export function withoutQuestions(reply) {
  return sentences(reply).filter((s) => !s.trim().endsWith('?')).join('').trim();
}

/** A reply that asks must end with the question, so the resident knows what to answer (but never say it twice). */
export function endWithQuestion(reply, question) {
  const body = String(reply || '').trim();
  if (!question) return body;
  if (body.includes('?')) return body;
  // "Please send the list" already asks what "Please send me the list?" would
  const q = new Set(stems(question));
  const alreadyAsked = q.size > 0 && sentences(body).some((s) => stems(s).filter((w) => q.has(w)).length / q.size >= 0.6);
  return alreadyAsked ? body : `${body}${body ? ' ' : ''}${question}`.trim();
}

/** Safety net: a short answer to a single pending question belongs to that question. */
export function assignPending(card, schema, pendingFields, text, answerValue) {
  const value = String(answerValue ?? text ?? '').trim();
  if (!value || !pendingFields?.length || pendingFields.length !== 1) return card;
  const f = schema.find((x) => x.key === pendingFields[0]);
  if (!f || !isEmpty(card[f.key]) || value.length > 300) return card;
  const cleaned = cleanCard({ [f.key]: value }, schema);
  if (!isEmpty(cleaned[f.key])) return { ...card, ...cleaned };
  // A choice the resident typed in their own words: keep it for free-text and list fields only
  if (FIELD_TYPES_FOR_TEXT.has(f.type)) return { ...card, [f.key]: value };
  return card;
}

// ---------------------------------------------------------------------------------------------------
// Keyword fallback: used when the AI is off, down, or produced nothing usable
// ---------------------------------------------------------------------------------------------------

const STOP = new Set(['need', 'want', 'please', 'from', 'with', 'have', 'there', 'this', 'that', 'some', 'help', 'home', 'what', 'they', 'your', 'about', 'and', 'the', 'for', 'not', 'can', 'get', 'any', 'today', 'tomorrow', 'someone', 'looking', 'would', 'like', 'also', 'work']);
const words = (s) => String(s || '').toLowerCase().match(/[a-z]+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) || [];
const stem = (w) => w.replace(/(ing|ers|er|es|s)$/, '');
const stems = (s) => words(s).map(stem);

/** The emergency provider category (code) that plain words point to: fire, gas, a medical emergency, a break-in. */
export const emergencySign = (text) => EMERGENCY_SIGNS.find((s) => s.re.test(String(text || '')))?.pc || null;

/** Score every provider category against what the resident said. Returns the best, with a rough confidence. */
export function keywordRoute(message, catalog) {
  const msgStems = new Set(stems(message));
  const msg = ` ${String(message || '').toLowerCase()} `;
  if (!msgStems.size) return { status: 'none', candidates: [] };
  // Safety first: fire, gas, a medical emergency or a break-in goes straight to the emergency route
  const sign = emergencySign(message);
  const emergencyPc = sign && catalog.pcByCode?.get(sign);
  if (emergencyPc) return { status: 'resolved', confidence: 0.9, top: { pc: emergencyPc, score: 10 }, candidates: [{ pc: emergencyPc, score: 10 }] };
  const scored = scoreCategories(catalog, msgStems, msg);
  if (!scored.length) return { status: 'none', candidates: [] };
  const [a, b] = scored;
  const clear = a.score >= 5 && (!b || a.score >= b.score * 1.5);
  return {
    status: clear ? 'resolved' : a.score >= 3 ? 'ambiguous' : 'none',
    confidence: clear ? Math.min(0.85, 0.5 + a.score / 30) : 0.4,
    top: a, second: b, candidates: scored.slice(0, 3),
  };
}

function scoreCategories(catalog, msgStems, msg) {
  return catalog.pcs.map((pc) => {
    const hit = (text, weight) => [...new Set(stems(text))].filter((w) => msgStems.has(w)).length * weight;
    const subs = (catalog.subsByPc?.get(pc.id) || []).map((x) => x.name).join(' ');
    const signals = String(pc.example_phrases || '').split('\n').find((l) => /^signal words:/i.test(l)) || '';
    let s = hit(signals.replace(/^signal words:/i, ''), 3) + hit(pc.example_phrases, 2) + hit(pc.name, 3) + hit(subs, 2) + hit(pc.services, 1);
    // A whole phrase from the signal words ("washing machine") is a strong sign
    for (const sig of signals.replace(/^signal words:/i, '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x.includes(' '))) if (msg.includes(` ${sig}`)) s += 4;
    return { pc, score: s };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}

/** Fill a card from plain words, for the no-AI path. Never invents anything. */
export function keywordCard(text, schema) {
  const t = String(text || '').trim();
  const card = {};
  const lower = t.toLowerCase();
  // Only the field that holds "what is wrong / what is needed" can take the resident's words as they are.
  // A shopping or medicine list is never guessed from a sentence: it is asked for, or typed on the card.
  const main = schema.find((f) => ['problem', 'issue', 'scope', 'need', 'brief'].includes(f.key) && f.type !== 'items');
  if (main && t) card[main.key] = t;
  for (const f of schema) {
    if (f.type === 'choice' && f.kind !== 'when') {
      const hit = (f.options || []).find((o) => o !== 'Yes' && o !== 'No' && lower.includes(o.toLowerCase()));
      if (hit) card[f.key] = hit;
    }
  }
  if (schema.some((f) => f.key === 'preferred_date')) {
    if (/\btomorrow\b/.test(lower)) card.preferred_date = todayIST(1);
    else if (/\b(today|tonight|now|asap)\b/.test(lower)) card.preferred_date = todayIST();
  }
  if (schema.some((f) => f.key === 'time_window')) {
    if (/\bmorning\b/.test(lower)) card.time_window = TIME_WINDOWS[1];
    else if (/\bafternoon\b/.test(lower)) card.time_window = TIME_WINDOWS[2];
    else if (/\b(evening|tonight)\b/.test(lower)) card.time_window = TIME_WINDOWS[3];
    else if (/\b(now|asap|urgent)\b/.test(lower)) card.time_window = TIME_WINDOWS[0];
  }
  return cleanCard(card, schema);
}

/** The owner's own questions for a category, as separate questions. */
function clarifyingQuestions(pc) {
  return String(pc?.clarifying || '').split(/(?<=\?)\s+/).map((s) => s.trim()).filter((s) => s.endsWith('?'));
}

const YES_NO = /^(do|does|did|is|are|was|can|could|will|would|have|has|any|same|ok)\b/i;

/** How to ask for a list field (medicines, shopping, tasks, pieces...), and the example shown under the input. */
export function listPrompt(f) {
  if (/medicine|prescription/i.test(`${f.key} ${f.label}`)) {
    return { question: 'Which medicines do you need? Type them one per line, or send a photo of the prescription.', hint: 'one per line, e.g. Paracetamol 500 mg, 10 tablets' };
  }
  if (/^items\b|buy/i.test(f.label)) return { question: 'What should I get? Type the list, one item per line, or send a photo of it.', hint: 'one item per line, e.g. 2 litres milk' };
  const counted = /count|quantit/i.test(f.label);
  return { question: `${f.label.replace(/\s*\(.*?\)/g, '').trim()}? Type them one per line${counted ? ', with the count' : ''}.`, hint: counted ? 'one per line, with the count' : 'one per line' };
}

/** A question for the first missing field, using the owner's wording when it fits. */
export function questionFor(pc, fields) {
  const f = fields[0];
  if (!f) return 'Could you tell me a little more about what you need?';
  // The answer is filed under this field: yes/no wording only asks yes/no fields, and a list is asked for as a list
  const keyWords = new Set(stems(`${f.label} ${f.key.replace(/_/g, ' ')}`));
  const own = clarifyingQuestions(pc).find((q) => stems(q).some((w) => keyWords.has(w)) && (f.type === 'choice' || !YES_NO.test(q)));
  if (own) return own;
  if (f.type === 'items') return listPrompt(f).question;
  return `${f.label.replace(/\?$/, '')}?`;
}

export const looksUrgent = (text) => URGENT_WORDS.test(String(text || ''));

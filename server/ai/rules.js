// The rules that run Habrio's chat. The AI reads, understands and words things; these rules decide: what the resident
// is doing (asking, telling, agreeing), what goes on the card, and what may be said.
// Nothing here calls the AI, so it is predictable and easy to test.
import { TIME_WINDOWS, URGENT_WORDS, EMERGENCY_SIGNS } from '../lib/catalog.js';
import { isEmpty, nameOf, settleTime, timesFor, todayIST } from '../lib/cards.js';

// ---------------------------------------------------------------------------------------------------
// The conversation so far
// ---------------------------------------------------------------------------------------------------

/** What was said since the last request was raised: what belongs to a finished booking is over. */
export function sinceLastRequest(history = []) {
  const cut = history.findLastIndex((m) => m.sender === 'system' || m.request_id);
  return history.slice(cut + 1);
}

/** Only the turns about one need: what the resident wrote, and Habrio's answer to it when that was about this need. */
export function turnsAbout(history = [], needId) {
  const out = [];
  let asked = [];
  let answers = [];
  const close = () => { if (answers.length) out.push(...asked, ...answers); asked = []; answers = []; };
  let last = null;
  for (const m of history) {
    if (m.sender !== 'ai') { if (last === 'ai') close(); asked.push(m); } else if (m.ai_payload?.need?.id === needId) answers.push(m);
    last = m.sender === 'ai' ? 'ai' : 'resident';
  }
  close();
  return out;
}

/** The chips under a message: suggested answers ("say") and go-aheads ("card", "assist", "custom", "next"). */
const chipsOf = (p) => p?.suggestions || [];

/** A resident message that is just the label of a go-ahead chip Habrio offered in the message before it. */
const tappedButton = (m, prev) => m.sender === 'resident' && Boolean(m.body)
  && chipsOf(prev?.ai_payload).some((a) => a.kind !== 'say' && String(a.label).trim().toLowerCase() === m.body.trim().toLowerCase());

/** The conversation as the AI reads it, including what it offered and collected each turn. */
export function transcript(history) {
  return history.map((m, i) => {
    if (m.sender === 'system') return `[${m.body}]`;
    if (m.sender === 'resident') {
      if (tappedButton(m, history[i - 1])) return `Resident: (tapped "${m.body}")`;
      return `Resident: ${m.body}${m.attachments?.length ? ` [sent ${m.attachments.length} photo(s)]` : ''}`;
    }
    const p = m.ai_payload || {};
    const chips = chipsOf(p);
    const notes = [
      m.ai_outcome && `outcome=${m.ai_outcome}`,
      p.route?.pc_code && `routed=${p.route.pc_code} ${p.route.pc_name}`,
      p.card && Object.keys(p.card).length && `collected=${JSON.stringify(p.card)}`,
      chips.length && `chips offered=${JSON.stringify(chips.map((a) => a.label))}`,
      p.pending?.kind === 'offer' && 'asked whether to go ahead',
      p.cart?.lines?.length && `cart=${p.cart.lines.map((l) => `${l.qty} x ${l.name}`).join(', ')} from ${p.cart.shop?.name}`,
      p.places?.length && `places shown=${p.places.map((x) => x.name).join(', ')}`,
      p.gap?.handling && `gap=${p.gap.handling}`,
      p.queue?.length && `still to sort out=${p.queue.map((n) => n.summary).join('; ')}`,
    ].filter(Boolean).join('; ');
    return `Habrio: ${m.body || '(card only)'}${notes ? ` (${notes})` : ''}`;
  }).join('\n');
}

// ---------------------------------------------------------------------------------------------------
// Suggestion chips: like the follow-ups under an answer in Claude or Gemini. Optional, few, and only when they
// help the resident answer a question; the resident can always just type.
// ---------------------------------------------------------------------------------------------------

/** Chips that say nothing ("Other", "Type something") or push a generic action ("Book a service") are dropped. */
const EMPTY_CHIP = /^(other|others|something else|anything else|none|none of these|not sure|type|type it|i'll type|more|options?|help|menu|book( a)? service|repair something|get help)$/i;

/**
 * The AI's suggested answers, made safe: 2 to 4 short labels (a phrase, not a sentence), no duplicates, no empty
 * or generic ones. A suggestion may lead to a provider category ("A few hours today" → PC001). Returns [] when
 * fewer than two remain: a single suggestion is a nudge, not a choice.
 */
export function cleanSuggestions(list, { validPc = () => false, max = 4 } = {}) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    const label = String(typeof s === 'string' ? s : s?.label || '').replace(/^\s*(?:[•\-*]|\d+[.)])\s+/, '').replace(/[.!]+$/, '').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 40 || label.split(' ').length > 6 || EMPTY_CHIP.test(label)) continue;
    if (out.some((o) => o.label.toLowerCase() === label.toLowerCase())) continue;
    const pc = typeof s === 'object' && validPc(s?.pc) ? s.pc : null;
    out.push(pc ? { label, kind: 'say', pc } : { label, kind: 'say' });
  }
  return out.length >= 2 ? out.slice(0, max) : [];
}

// ---------------------------------------------------------------------------------------------------
// Booking card helpers
// ---------------------------------------------------------------------------------------------------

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

/**
 * What the card starts with, so the resident does not have to fill it in. Only what follows from their own words
 * ("it is urgent" is today, as soon as possible) and the first way to pay. What is already known always wins.
 */
export function cardDefaults(values, card, { urgent = false } = {}) {
  const out = { ...values };
  const field = (k) => card.find((f) => f.key === k);
  if (urgent && field('preferred_date') && isEmpty(out.preferred_date)) out.preferred_date = todayIST();
  const time = field('time_window');
  if (urgent && time && isEmpty(out.time_window)) { const [soonest] = timesFor(time.options, out.preferred_date); if (soonest) out.time_window = soonest; }
  const pay = field('payment');
  if (pay?.options?.length && isEmpty(out.payment)) [out.payment] = pay.options;
  return settleTime(card, out);
}

export function clockIST() {
  const now = new Date();
  const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(now);
  return { today: todayIST(), tomorrow: todayIST(1), label: day };
}

// ---------------------------------------------------------------------------------------------------
// Reading replies
// ---------------------------------------------------------------------------------------------------

const sentences = (t) => String(t || '').match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)|[^.!?]*[.!?]+/g) || [];

/** A reply that comes with a card must not ask anything: take the questions out. */
export function withoutQuestions(reply) {
  return sentences(reply).filter((s) => !s.trim().endsWith('?')).join('').trim();
}

/** A sentence that asks for something without a question mark: "Please send the list", "Tell me the flat number". */
const REQUEST = /^(please|kindly|just|do|send|share|tell|type|upload|add|attach|mention|let me know|give)\b|\blet me know\b/i;

/** A reply that asks must end with the question, so the resident knows what to answer (but never say it twice). */
export function endWithQuestion(reply, question) {
  const body = String(reply || '').trim();
  if (!question) return body;
  if (body.includes('?')) return body;
  // "Please send the list" already asks what "Please send me the list?" would. A statement that shares the words
  // ("We can help with decoration, a cake and catering") asks nothing, so the question still goes after it.
  const q = new Set(stems(question));
  const alreadyAsked = q.size > 0 && sentences(body).some((s) => REQUEST.test(s.trim()) && stems(s).filter((w) => q.has(w)).length / q.size >= 0.6);
  return alreadyAsked ? body : `${body}${body ? ' ' : ''}${question}`.trim();
}

/**
 * Safety net: a short answer to a single pending question belongs to that question.
 * @param {boolean} exact  only a value that fits as it is: an option, a number, a date. Never the message itself as text
 */
export function assignPending(card, schema, pendingFields, text, { exact = false } = {}) {
  const value = String(text ?? '').trim();
  if (!value || !pendingFields?.length || pendingFields.length !== 1) return card;
  const f = schema.find((x) => x.key === pendingFields[0]);
  if (!f || !isEmpty(card[f.key]) || value.length > 300) return card;
  if (exact && ['text', 'textarea', 'items'].includes(f.type)) {
    const hit = matchOption(f.options, value);
    return hit ? { ...card, [f.key]: f.type === 'items' ? [hit] : hit } : card;
  }
  // Where a few usual answers fit, a whole sentence is not one of them
  if (f.type === 'text' && f.options?.length && value.split(/\s+/).length > 4) return card;
  const cleaned = cleanCard({ [f.key]: value }, schema);
  if (!isEmpty(cleaned[f.key])) return { ...card, ...cleaned };
  if (['text', 'textarea'].includes(f.type)) return { ...card, [f.key]: value };
  return card;
}

// ---------------------------------------------------------------------------------------------------
// Keyword fallback: used when the AI is off, down, or produced nothing usable
// ---------------------------------------------------------------------------------------------------

const STOP = new Set(['need', 'want', 'please', 'from', 'with', 'have', 'there', 'this', 'that', 'some', 'help', 'home', 'what', 'they', 'your', 'about', 'and', 'the', 'for', 'not', 'can', 'get', 'any', 'today', 'tomorrow', 'someone', 'looking', 'would', 'like', 'also', 'work']);
const SHORT = new Set(['ac', 'tv', 'ro']);
const words = (s) => String(s || '').toLowerCase().match(/[a-z]+/g)?.filter((w) => (w.length > 2 && !STOP.has(w)) || SHORT.has(w)) || [];
const stem = (w) => w.replace(/ies$/, 'y').replace(/(ing|ers|er|es|s)$/, '');
const stems = (s) => words(s).map(stem);

/** Two short descriptions of the same thing ("a cook", "need a cook for lunch"): most of the words in the shorter one are shared. */
export function similarText(a, b) {
  const x = new Set(stems(a));
  const y = new Set(stems(b));
  if (!x.size || !y.size) return false;
  const common = [...x].filter((w) => y.has(w)).length;
  return common >= Math.min(x.size, y.size, 2) && common / Math.min(x.size, y.size) >= 0.5;
}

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
  // Emergencies are found by their own safety words (above), never by a stray "leak" or "fire" in a list of options
  const emergency = (pc) => catalog.mechByCode?.get(pc.mechanism)?.behaviour === 'emergency';
  return catalog.pcs.filter((pc) => !emergency(pc)).map((pc) => {
    const hit = (text, weight) => [...new Set(stems(text))].filter((w) => msgStems.has(w)).length * weight;
    const subs = (catalog.subsByPc?.get(pc.id) || []).map((x) => x.name).join(' ');
    const signals = String(pc.example_phrases || '').split('\n').find((l) => /^signal words:/i.test(l)) || '';
    let s = hit(signals.replace(/^signal words:/i, ''), 3) + hit(pc.example_phrases, 2) + hit(pc.name, 3) + hit(subs, 2) + hit(pc.services, 1);
    // A whole phrase from the signal words ("washing machine") is a strong sign
    for (const sig of signals.replace(/^signal words:/i, '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x.includes(' '))) if (msg.includes(` ${sig}`)) s += 4;
    // The resident names the provider itself ("a plumber for the kitchen sink"): stronger than where it is
    const named = String(pc.name).toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
    if (named.length > 3 && new RegExp(`\\b${named.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`).test(msg)) s += 15;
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
    if (['choice', 'text'].includes(f.type) && f.options?.length && f.key !== 'time_window') {
      const hit = f.options.find((o) => o !== 'Yes' && o !== 'No' && new RegExp(`(^|[^\\p{L}\\d])${o.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\d])`, 'u').test(lower));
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

const SAYS_WHEN = /\b(to-?day|tonight|tomorrow|tmrw?|tom|now|asap|soon|urgent(ly)?|immediate(ly)?|right away|early|earlier|late|later|morning|afternoon|evening|night|noon|midnight|lunch ?time|day|days|week|weekend|month|year|date|time|before|after|by|next|coming|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun|jan\w*|feb\w*|march|april|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|kal|aaj|abhi|parso\w*|subah|shaam|raat|dopahar|baje|jaldi|diwali|holi|christmas|any ?time|whenever|flexible)\b|\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b|\d\s*(am|pm|st|nd|rd|th|baje)\b|\d[:/]\d|\b(in|within) (about |around |the next )?(an?|\d+|one|two|three|four|a few|few|a couple of) (hours?|hrs?|min\w*)\b/i;
/** Does this say anything about when? "For a few hours" says how long, not when. If not, a day or time the AI reads from it is a guess. */
export const saysWhen = (text) => SAYS_WHEN.test(String(text || ''));

/** A coming day named in plain words ("tomorrow", "this sunday", "saturday morning"), as a date. Not "since sunday" or "every monday". */
export function dayIn(text) {
  const t = String(text || '').toLowerCase();
  if (/\bday after tomorrow\b/.test(t)) return todayIST(2);
  if (/\btomorrow\b/.test(t)) return todayIST(1);
  if (/(?<!\b(not|since|from|until|till) )\b(today|tonight|aaj)\b/.test(t)) return todayIST();
  const m = t.match(/(?:\b(\w+) )?\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/);
  if (!m || /^(since|last|every|each|next|alternate|except|not|and|or|to|till|until|from)$/.test(m[1] || '')) return null;
  const today = todayIST();
  const from = new Date(`${today}T00:00:00Z`).getUTCDay();
  const day = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(m[2]);
  return todayIST((day - from + 7) % 7);
}

/** How to ask for a list (medicines, shopping, tasks, clothes...), and the example shown under the input. */
export function listPrompt(f) {
  if (/medicine|prescription/i.test(`${f.key} ${f.label}`)) {
    return { question: 'Which medicines do you need? Type them one per line, or send a photo of the prescription.', hint: 'one per line, e.g. Paracetamol 500 mg, 10 tablets' };
  }
  if (/^items\b/i.test(f.label)) return { question: 'What should I get? Type the list, one item per line, or send a photo of it.', hint: 'one item per line, e.g. 2 litres milk' };
  return { question: `${nameOf(f)}?`, hint: 'one per line' };
}

/** The question for one detail: its label is written as one (Admin → the booking card). */
export const questionFor = (f) => (f.type === 'items' ? listPrompt(f).question : `${nameOf(f)}?`);

export const looksUrgent = (text) => URGENT_WORDS.test(String(text || ''));

const YES = /^\s*(yes|yeah|yep|yup|ya|yea|haan|han|ha|ok(ay)?|k|sure|please|pls|go ahead|go for it|do it|book( it)?|confirm|fine|alright|all right|sounds good|perfect|great|done|definitely|of course|absolutely|why not|let'?s do it|theek hai|thik hai|chalo|correct|right)\b/i;
const NOT_YES = /\b(no|nope|not now|not yet|later|wait|hold on|don'?t|do not|cancel|nahi|nahin|mat|instead|but)\b/i;

/** A plain yes to Habrio's offer ("yes", "ok book it", "haan"). A question or a "but" is not a yes: the AI reads those. */
export function isYes(text) {
  const t = String(text || '').trim();
  return YES.test(t) && !NOT_YES.test(t) && !t.includes('?') && t.split(/\s+/).length <= 8;
}

const GO_AHEAD = /\b(book|send (someone|somebody|a|an|me|him|her|over|one)|arrange|schedule|order|confirm|go ahead|proceed|please do|get (me|someone|somebody|one)|asap|right now|right away|immediately|urgent(ly)?)\b/i;

/** The resident asks Habrio to go ahead in so many words ("book a plumber", "send someone now"). */
export const saysGoAhead = (text) => GO_AHEAD.test(String(text || ''));

/**
 * Words that say something is done ("I have booked a plumber", "your order has been sent", "he is on his way").
 * Habrio never books or sends anything itself: the resident confirms on the card, so such a reply misleads.
 */
const CLAIMS = /\b(i have|i've|we have|we've|has been|have been|is|are|got) (now )?(booked|sent|assigned|placed|arranged|confirmed|ordered|scheduled)\b|\bon (his|her|their|the|its) way\b|\b(i will|i'll|we will|we'll) (now )?(book|schedule|send|arrange|assign|set (this|that|it) up)\b/i;
export const claimsDone = (text) => sentences(text).some((s) => {
  const m = s.match(CLAIMS);
  // "Once it is confirmed, …" is a condition, not a claim
  return Boolean(m) && !/\b(once|when|after|until|unless|if|as soon as|before)\b/i.test(s.slice(0, m.index));
});

// ---------------------------------------------------------------------------------------------------
// What the resident is doing
// ---------------------------------------------------------------------------------------------------

// Words of danger that are about another time, prevention or a repair: the AI reads those ("we had a robbery last year, want a camera")
const NOT_NOW = /\b(prevent|avoid|in case of|what if|last (year|month|week)|(years?|months?|weeks?) ago|used to|install|insurance|when(ever)? (i|we) cook|needs? (a )?(cleaning|servicing?))\b/i;
const RIGHT_NOW = /\b(right now|help|now|can smell|is (leaking|burning)|rushing|hurry)\b/i;

/** The emergency provider category when the message says there is danger now, otherwise null. */
export const emergencyNow = (text) => {
  const pc = emergencySign(text);
  return pc && NOT_NOW.test(text) && !RIGHT_NOW.test(text) ? null : pc;
};

/** "We had a robbery last year, want to install CCTV": a job, even if the AI hears danger. Anything about health, fire or gas stays an emergency. */
export const plansSafety = (text) => /\b(install|prevent|last year|years? ago)\b/i.test(text) && !RIGHT_NOW.test(text) && !emergencyNow(text)
  && !/\b(faint\w*|unconscious|breath\w*|chest|heart|stroke|bleed\w*|blood|fire|smok\w*|burn\w*|gas|collaps\w*|seizure|shock|poison\w*|suicid\w*|hurt|injur\w*|fell)\b/i.test(text);

const NO = /^\s*(no|nope|nah|not now|not yet|no need|nahi|nahin|nai|rehne do|leave it|maybe later|later)\b/i;
/** A plain no to Habrio's offer ("no thanks", "not now"). "No, the fan" is more than that: the AI reads it. */
export const isNo = (text) => NO.test(String(text || '')) && !/^\s*no (idea|clue)/i.test(text) && String(text).trim().split(/\s+/).length <= 4;

/** "Ok thanks", "that's all", "bye": the resident is done for now. Never a yes to an offer, even with an "ok" in front. */
export const isThanks = (text) => {
  const t = String(text || '').trim();
  return /\b(thanks?|thank ?you|thank u|thx|ty|tysm|shukriya|dhanyava?a?d|that'?s all|that is all|bye)\b/i.test(t) && !t.includes('?') && !GO_AHEAD.test(t)
    && !/^\W*(yes|yeah|yep|haan|sure|please)\b/i.test(t) && !t.replace(/\b(thanks?|thank ?(you|u)|thx|ty|tysm|shukriya|dhanyava?a?d|that'?s all|that is all|bye|ok(ay)?|great|good|fine|cool|nice|perfect|alright|all right|got it|no|nope|for now|a lot|so much|very much|then|will|let you know|for|the|info|information|help|you|i|noted|understood|habrio|now)\b/gi, '').replace(/[^\p{L}\d]+/gu, '');
};

/** "Never mind", "not needed any more", "cancel it": and nothing else, since "never mind the tap, I need a cook" is more. */
export const callsOff = (text) => {
  const t = String(text || '').trim();
  const off = /\b(never ?mind|forget (it|that|about it|this)|cancel( (it|that|this))?|not (needed|required|interested)|no longer (needed|required|need (it|this|that))|(do not|don'?t) (need|want|bother)( (it|this|that|with it))?|leave it|drop it|rehne (do|dijiye)|nahi chahiye)\b/gi;
  return off.test(t) && !t.includes('?') && !t.replace(off, '').replace(/\b(ok(ay)?|no|nope|oh|actually|sorry|please|thanks?|thank ?you|any ?more|now|for now|it|it'?s|its|is|ab|bhai|i|we|just|then|all good|sorted|got it done|already|fixed)\b/gi, '').replace(/[^\p{L}\d]+/gu, '');
};

const PERSON = /\b(talk|speak|chat|connect me|transfer me)\s+(to|with)\s+(a|an|the|some|your|any)?\s*(real |actual |live |habrio )?(person|human|someone|somebody|agent|assistant|executive|manager|representative)\b|\b(customer care|real person|human being|not a bot)\b/i;
/** The resident asks for a person instead of the chat. */
export const wantsPerson = (text) => PERSON.test(String(text || ''));

/** "Just asking", "only checking": no offer to book after the answer. */
export const justAsking = (text) => /\b(just|only) (asking|checking|curious|wondering|want(ed)? to know|an? (enquiry|inquiry))\b/i.test(String(text || ''));

const ASKS = /\b(how much|how long|what (is|are|does|do|will)|which|when|price|prices|pricing|cost|costs|charges?|rates?|fees?|kitna|kitne|do you|does (it|the|a|an|habrio)|do (they|babysitters|the)|is (it|there|the)|are (you|there|they)|included?|cover(s|ed)?|open on|available|safe|warranty|guarantee)\b/i;
const WANTS = /\b(need|want|send|book|arrange|get me|get someone|schedule|order|chahiye|bhejo|karwana|(can|could|will) (someone|somebody|you|a|an|he|she|they) (come|send|fix|repair|do|get|arrange|help)|come (today|tomorrow|now|and)|not working|broken|broke|leaking|stuck|not cooling)\b/i;
/** Only asks something ("how much is an AC service?"), as plain words show it. Used without the AI, and to keep a card from opening on a price question. */
export const onlyAsks = (text) => {
  const t = String(text || '');
  return ASKS.test(t) && (t.includes('?') || /\b(how much|kitna|price|cost|charges?)\b/i.test(t)) && !WANTS.test(t);
};

// "Book a plumber", "send someone", "can someone come tomorrow", "kisi ko bhej do": asks for it to be done, in so many words.
// "I need a plumber", "it is urgent" and "my tap is leaking" do not: they get help first, and a Book now button.
const BOOK = new RegExp([
  '\\b(book|schedule|reserve)\\b(?!ing|let|s\\b)', '\\barrange\\b(?!d|ment)', '\\b(place|make|put) (an|the|my|in an|in the) (order|booking)\\b', '\\bmake a booking\\b', '\\bconfirm (it|this|the booking)\\b',
  '\\border (it|this|them|now|a|an|the|some|me|\\d+|grocer\\w*|medicines?|food|milk)\\b', '\\bwant to order\\b', '\\bstart (a|an|the|my|our) [\\w ]{0,30}\\b(subscription|plan|delivery|service)\\b',
  '\\bsend (me |over |us )?(someone|somebody|some ?one|a|an|one|him|her|them|the|your|it)\\b', '\\bsend (the )?(request|plumber|electrician|carpenter|maid|cook)\\b',
  '\\bget me (a|an|someone|somebody|one)\\b', '\\bcall (me )?(a|an) (?!bit\\b)\\w+', '\\b(can|could|will|would) (someone|somebody|anyone|you|he|she|they|an? \\w+) (please |pls )?(come|visit|be sent)\\b', '\\bneed (someone|somebody) to come\\b',
  '^\\W*(please |pls |and )?come (over |by )?(today|tomorrow|tonight|now|on|at|by|this|in the|any ?time|asap)\\b', '\\b(go ahead|proceed|do it|get it done)\\b',
  '\\b(bhej|bhejo|bhejiye|bhejna|bhijwa\\w*|bula|bulao|bulwa\\w*|mangwa\\w*|karwa do|book kar\\w*)\\b', '\\bkoi aa sakta\\b',
].join('|'), 'i');
const NOT_BOOK = /\b(do ?n[o']?t|dont|not|never|without|before i|already|mat|nahi|cancel)\b[^.!?,;]{0,25}\b(book|booked|send|order|schedule|arrange|bhej\w*|go ahead|proceed)\b|\b(how|where|when|can|could|should|do|must) (do |can |should )?(i|we) (need to |have to )?(book|order|schedule|arrange|proceed|reserve)\b|\bif i (book|order)\b|\b(i|we|had|have) (have )?(booked|ordered)\b|\bcook ?book\b|\b(costs?|charges?|prices?|fees?|free|possible|takes?) (to|for|of) (book|send|arrang)\w*|\b(a|the|my|this) (book|order)\b(?! (a|an|the)\b)/i;
/** Does the resident ask to book, in so many words? Only this (or the Book now button) opens the booking card. */
export const asksToBook = (text) => String(text || '').split(/(?<=[.!?;])\s+|,\s*/).some((s) => BOOK.test(s) && !NOT_BOOK.test(s)) && !(onlyAsks(text) && !/\b(can|could|will|would) (someone|somebody|you|they|an? \w+)\b/i.test(text));

// A question, with or without its question mark: "what will the maid do and not do", "is the visit free"
const LEAD = "^\\W*(?:(?:and|so|also|but|ok(?:ay)?|hi|hello|hey|btw|by the way|pls|please|no|yes|sorry|actually|tell me|let me know|i want to know|want to know|can you tell me|could you tell me)[\\s,]+)*";
const ASKS_WHAT = new RegExp(`${LEAD}(?:what|which|whom?|whose|why|kya|kaise|kaun\\w*|kitn[aei]|kab|kahan|kyu[n]?|how (?:much|many|long|often|far|soon|early|late|do|does|is|are|will|can|would|should)|(?:when|where) (?:do|does|did|will|is|are|can|could|would|should))\\b`, 'i');
const ASKS_WHETHER = new RegExp(`${LEAD}(?:is|are|do|does|did|can|could|will|would|should|has|have|am) (?:i|you|they|he|she|it|we|the|a|an|this|that|there|these|those|your|my|any|habrio)\\b|${LEAD}(?:do|can|will) \\w+s\\b`, 'i');
// "Make it 5 pm", "can you come on Sunday instead": a change, whatever the punctuation. "What I need is…" tells something.
const CHANGES = /\b(make (it|that)|change (it|the|to|my)|instead|reschedule|shift (it|to)|move (it|to)|(how|what) about|add|remove|also (do|clean|wash|get|bring|include))\b|^\W*what (i|we) (need|want)\b/i;
/**
 * Is the resident asking something, rather than telling it or wanting it done? While a booking is being filled in, a
 * question gets an answer and leaves the booking alone.
 * @param {boolean} answering  Habrio has just asked for a detail: a few words without a question mark are the answer
 */
export function isQuestion(value, { answering = false } = {}) {
  const t = String(value || '').trim();
  if (!t || asksToBook(t)) return false;
  if (/^\W*(do|does) (they|he|she|it|the|a|an|i|we)\b/i.test(t)) return true;
  if (CHANGES.test(t)) return false;
  if (answering && !t.includes('?') && t.split(/\s+/).length <= 3) return false;
  if (ASKS_WHAT.test(t) || /\b(do|does|will|would|should) (i|we|they|he|she|it) (have|need)\b/i.test(t)) return true;
  if (WANTS.test(t)) return false;
  return /\?\s*$/.test(t) || ASKS_WHETHER.test(t) || /^\W*(is|are) .*\b(included|available|free|safe|verified|covered|allowed|possible|extra)\b/i.test(t) || onlyAsks(t);
}

const NOT_SURE = /\b(not|n[o']?t|never) (really |very |too |so |quite |fully |totally |entirely |yet |at all )*(sure|clear|certain)\b|\b(no|not? any) (idea|clue)\b|\b(do ?n[o']?t|dont|can ?not|can'?t|cant|could ?n[o']?t|unable to|not able to) (really |quite |exactly |fully |even )*(know|understand|tell|say|figure|explain|make out|identify|describe|decide)\b|\b(confus\w+|unclear|unsure|clueless)\b|\bhelp me (understand|figure|decide|find out|work)\b|\b(pata|samajh|samjh|malum|maloom)\b.{0,12}\b(nahi|nahin|nai|ni)\b|\b(nahi|nahin|nai) (pata|malum|maloom|samajh)\b/i;
const ABOUT_IT = /\b(i|i'?m|am|we|we'?re|are|my|mine|me|it|it'?s|its|this|that|there|is|was|be|the|a|an|of|on|about|with|to|for|in|what|which|how|why|if|whether|still|yet|really|very|quite|exactly|exact|actually|clear|sure|idea|clue|say|tell|know|explain|describe|understand|figure|decide|out|wrong|happening|happened|going|cause|reason|going on|should|would|will|do|does|did|can|could|you|he|she|they|them|him|her|choose|pick|select|put|write|give|one|ones|option|options|many|much|long|size|kind|type|but|and|so|ok|okay|hmm+|um+|no|not|any|either|all|myself|right|honestly|sorry|please|pls|bhai|yaar|hai|ho|raha|rahi|aa|ki|ka|ke|kya|mujhe|hua|main|mein)\b/gi;
/** "I'm still not clear about my problem", "no idea how many hours": they do not know, and say nothing about it. Never a detail. */
export const isUnsure = (value, pc = null) => {
  const t = String(value || '').trim();
  return NOT_SURE.test(t) && !asksToBook(t) && !/\b(check|inspect|diagnos\w*)\b/i.test(t) && !saysMoreThan(t.replace(NOT_SURE, ' ').replace(/'(m|re|s|t)\b/gi, ' ').replace(ABOUT_IT, ' '), pc);
};

/** "Let them check it on the visit", "just send someone to have a look": the provider finds out what is wrong. */
export const leavesToVisit = (value) => /\b(let|ask|have|get) (the \w+|them|him|her|someone|somebody)( come)?( and| to)? (check|see|look|find|diagnose|inspect)\b|\b(someone|somebody|him|her|plumber|electrician|technician|they) (can |should |to |and )?(come |visit )?(and |to )?(check|look|inspect|diagnose|have a look|take a look)\b/i.test(String(value || ''));

/** What the message tells about the need, without what it only asks: "the tap leaks, how much is it?" tells "the tap leaks". */
export function tells(value) {
  const out = [];
  for (const line of String(value || '').split(/\n/)) {
    for (const s of sentences(line).map((x) => x.trim()).filter(Boolean)) {
      const parts = s.split(/\s*[,;]\s*|\s+-\s+|\s+(?:and|but|so)\s+(?=(?:what|which|how|when|where|who|is|are|do|does|can|will)\b)/i);
      const asks = parts.findIndex((x) => isQuestion(x));
      const kept = asks < 0 ? (isQuestion(s) ? '' : s) : parts.slice(0, asks).join(', ');
      if (kept && !/^\W*(yes|no|ok(ay)?|hi|hello|hey|and|also|please)\W*$/i.test(kept)) out.push(kept);
    }
  }
  return out.join(' ').trim();
}

const FILLER = new Set(['price', 'pricing', 'charge', 'cost', 'rate', 'fee', 'much', 'enquiry', 'inquiry', 'information', 'please', 'needed', 'wanted', 'requirement', 'somebody', 'person', 'hire', 'booking', 'repair', 'service', 'servicing', 'fix', 'book', 'send', 'urgent', 'urgently', 'now', 'asap', 'problem', 'issue', 'regular', 'good', 'visit', 'habrio', 'assistant', 'provider', 'daily', 'part', 'full', 'time', 'instant', 'demand', 'quick', 'call', 'come', 'require', 'required', 'chahiye', 'yes', 'okay', 'request', 'arrange', 'hourly', 'arranged', 'care',
  // Who comes, when, and how long is not what they come for: "need a maid tomorrow" names no task
  'maid', 'bai', 'cook', 'chef', 'plumber', 'electrician', 'carpenter', 'painter', 'helper', 'handyman', 'mechanic', 'technician', 'driver', 'nurse', 'nanny', 'worker', 'man', 'woman', 'lady', 'guy', 'boy', 'people', 'someone', 'house', 'home', 'household',
  'today', 'tonight', 'tomorrow', 'day', 'week', 'month', 'morning', 'afternoon', 'evening', 'night', 'noon', 'hour', 'few', 'couple', 'every', 'everyday', 'soon', 'possible', 'immediately', 'right', 'away', 'kal', 'aaj', 'subah', 'shaam', 'roz', 'weekend',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'help', 'want', 'need', 'looking', 'look', 'get', 'find', 'hiring', 'make', 'change', 'shift', 'move', 'reschedule', 'instead', 'something', 'some', 'work', 'task', 'job', 'thing', 'stuff', 'done', 'facing', 'trouble'].map(stem));
const TIMES = /\b\d+([:.]\d+)?\s*(am|pm|hours?|hrs?|days?|weeks?|months?|min(ute)?s?|baje|o'?clock)\b|\b\d+\s*(-|to|–)\s*\d+\s*(am|pm|hours?|hrs?)?\b|\b\d{1,2}(st|nd|rd|th)\b/gi;
/**
 * Does this say something about the job, beyond naming the provider? "Kitchen tap leaking" does; "need a plumber",
 * "plumber visit" and "AC repair" do not, so the plumber would still come unprepared.
 */
export function saysMoreThan(value, pc, extra = '') {
  const own = new Set(stems(`${pc?.name || ''} ${extra}`));
  const said = (Array.isArray(value) ? value.join(' ') : String(value ?? '')).replace(TIMES, ' ');
  // "Around 20 clothes" says how many
  return /\b([2-9]|\d{2,})\b/.test(said) || stems(said).some((w) => !own.has(w) && !FILLER.has(w));
}

const ASKING = /^\W*(hi|hello|hey|please|pls|kindly|and|also|so|ok(ay)?|yes|i|we|my|would|like|am|are|'m|looking|look|need(ed|s)?|want(ed|s)?|require[ds]?|get|book|send|arrange|call|find|hire|me|us|for|to|a|an|the|some ?(one|body)|good|regular|daily|full|part|time|live-?in|maid|bai|cook|helper|person|house ?help|help(er|ing)?|who|that|can|could|will|do|with|of|come|in|on|at|his|her|their|basically|mainly|just|only|tasks?|are|is|it'?s|work|things?|like|every|day|today|tomorrow|now|few|hours?|morning|afternoon|evening|night)\b[\s:,-]*/i;
/** The jobs in a message, as a list: "I need a maid for sweeping and mopping" is sweeping, mopping. Asking for someone is not a job. */
export function jobsIn(value, pc) {
  const list = (Array.isArray(value) ? value : [value]).flatMap((v) => String(v ?? '').replace(TIMES, ' ').split(/\s*(?:[,;\n+&.?!]|\band\b|\balso\b|\baur\b|\bplus\b)\s*/i));
  const out = [];
  for (let job of list) {
    let was;
    do { was = job; job = job.replace(ASKING, ''); } while (job !== was);
    job = job.replace(/\b(for (me|us)|please|pls|today|tomorrow|now|daily|every ?day|in the (morning|evening|afternoon)|(tomorrow )?(morning|evening|afternoon)|chahiye|karna hai|(for )?(a )?few hours?|for|to|with|of|the)\s*$/gi, '').replace(/\s+/g, ' ').trim();
    if (job.length > 2 && (saysMoreThan(job, null) || /^\w+ing\b/i.test(job)) && !/\b(did ?n[o']?t|did not|absent|on leave|not coming|not come)\b/i.test(job) && !out.some((x) => x.toLowerCase() === job.toLowerCase())) out.push(job);
  }
  return out.slice(0, 12);
}

/** A list of jobs as the AI read it: its own words stay, what only asks for someone goes. */
export const cleanJobs = (list, pc) => (Array.isArray(list) ? list : [list]).flatMap((v) => {
  const job = String(v ?? '').trim();
  if (!job) return [];
  return /^\W*(i|we|need|want|looking|book|send|get|require|a|an|some ?one)\b/i.test(job) || !(saysMoreThan(job, pc) || /^\w+ing\b/i.test(job)) ? jobsIn(job) : [job];
}).filter((x, i, all) => all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);

const AMOUNT = /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d+)?)|\b([\d,]+(?:\.\d+)?)\s*(?:rupees|rs\b|\/-)/gi;
const amounts = (t) => [...String(t || '').matchAll(AMOUNT)].map((m) => Number((m[1] || m[2]).replace(/,/g, ''))).filter((n) => n > 0);

/**
 * Prices in a reply must be in what Habrio knows (or in what the resident said); a small multiple of a price in the same
 * reply is arithmetic ("₹99 an hour, so ₹198 for two"). Sentences with any other price are taken out.
 * @returns {{reply: string, ungrounded: string[]}}
 */
export function groundPrices(reply, context) {
  const known = new Set((String(context || '').match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, ''))));
  const said = amounts(reply);
  const fine = (n) => known.has(n) || said.some((k) => known.has(k) && k < n && n % k === 0 && n / k <= 12)
    || said.some((a) => known.has(a) && said.some((b) => known.has(b) && a + b === n));
  const bad = [...new Set(said.filter((n) => !fine(n)))];
  if (!bad.length) return { reply: String(reply || ''), ungrounded: [] };
  const kept = sentences(reply).filter((s) => !amounts(s).some((n) => bad.includes(n))).join('').trim();
  return { reply: kept, ungrounded: bad.map((n) => `₹${n}`) };
}

/** Take out sentences that say something is already booked, sent or on its way. */
export const withoutClaims = (reply) => (claimsDone(reply) ? sentences(reply).filter((s) => !claimsDone(s)).join('').trim() : String(reply || ''));

/** Words that only talk about the card or a booking: the card's own lead-in says that. */
export const cardText = (say) => /^(here is|i have|i will|i'll|let me)\b[^.!]*\b(card|booking|request|set (this|it|that) up)\b[^.!]*[.!]?$/i.test(String(say || '').trim());

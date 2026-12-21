// Step 2 of the chat: read a message and name, for each need in it, the area (query category), who could do it
// (provider categories) and what the resident wants (know, do or explore). Then plain rules pick the provider, or say
// that one question is needed first.
import { callGeminiJSON } from './gemini.js';
import { classifyPrompt } from './flow-prompts.js';
import { compactIndex, disambiguationOf, mechanismOf, cardOf } from './knowledge.js';
import { messageParts } from './env.js';
import { num, text, shortName, listWords } from './outcomes.js';
import { asksToBook, plansSafety, cleanSuggestions, keywordRoute, looksUrgent, onlyAsks, similarText } from './rules.js';

const KINDS = ['need', 'general', 'greeting', 'status', 'human', 'out_of_scope', 'emergency'];
const CLEAR = 0.6;
const LEAD = 0.15;

/** @returns {Promise<{kind: string, needs: Array}>} */
export async function classify(env, { notes = '', photos = [] } = {}) {
  if (env.useAI) {
    const started = Date.now();
    try {
      const system = classifyPrompt({ index: compactIndex(env.catalog), notes });
      const raw = await callGeminiJSON({ system, parts: await messageParts(env, { photos, turns: 8 }), temperature: 0.1, deadline: env.deadline });
      env.timing.classify += Date.now() - started;
      env.timing.chars.classify = system.length;
      let out = clean(raw, env.catalog);
      if (plansSafety(env.text) && (out.kind === 'emergency' || out.needs.some((n) => isEmergency(env.catalog, n.candidates[0])))) {
        out = { kind: 'need', needs: out.needs.map((n) => ({ ...n, candidates: n.candidates.filter((c) => !isEmergency(env.catalog, c)) })) };
        if (!out.needs.some((n) => n.candidates.length)) return byKeywords(env);
      }
      env.trace.push({ stage: 'classify', ok: true, kind: out.kind, ms: Date.now() - started, needs: out.needs.map((n) => `${n.summary} → ${n.qc || '?'} ${n.candidates.map((c) => `${c.pc} ${Math.round(c.confidence * 100)}%`).join(', ') || (n.no_fit ? 'nobody does this' : 'not clear')} (${n.intent})`).join('; ') || undefined });
      return out;
    } catch (err) {
      env.timing.classify += Date.now() - started;
      env.errors.push(`classify: ${err.message}`);
      env.trace.push({ stage: 'classify', ok: false, note: err.message });
      env.ladder = 1;
    }
  }
  return byKeywords(env);
}

const isEmergency = (catalog, c) => Boolean(c) && mechanismOf(catalog, catalog.pcByCode.get(c.pc)).behaviour === 'emergency';

function clean(answer, catalog) {
  // Now and then the model leaves out the wrapper and sends the list of needs by itself
  const raw = Array.isArray(answer) ? { kind: 'need', needs: answer } : answer?.summary && !answer.needs ? { kind: 'need', needs: [answer] } : answer;
  const valid = (code) => typeof code === 'string' && catalog.pcByCode.has(code);
  const conf = (v) => Math.max(0, Math.min(1, num(v)));
  const needs = (Array.isArray(raw?.needs) ? raw.needs : []).filter((n) => n && typeof n === 'object').slice(0, 6).map((n) => {
    const candidates = (Array.isArray(n.pc_candidates) ? n.pc_candidates : []).filter((c) => valid(c?.pc)).map((c) => ({ pc: c.pc, confidence: conf(c.confidence) }))
      .filter((c, i, all) => all.findIndex((x) => x.pc === c.pc) === i).sort((a, b) => b.confidence - a.confidence).slice(0, 4);
    const answers = cleanSuggestions((n.question?.answers || []).map((a) => ({ label: a?.label, pc: a?.pc })), { validPc: valid }).filter((a) => a.pc);
    return {
      summary: text(n.summary, 160), when: text(n.when, 60) || null, candidates,
      // The provider's own area wins over the one written next to it
      qc: candidates.length ? catalog.pcByCode.get(candidates[0].pc).qc_code : catalog.qcByCode.has(n.qc) ? n.qc : null,
      intent: ['know', 'do', 'explore'].includes(n.intent) ? n.intent : 'do',
      items: (Array.isArray(n.items) ? n.items : []).map((x) => text(x && typeof x === 'object' ? [/\d/.test(x.quantity || '') ? x.quantity : '', x.name || x.item].filter(Boolean).join(' ') : x, 60)).filter(Boolean).slice(0, 30),
      urgent: n.urgency === 'urgent', book: n.book === true, no_fit: n.no_fit === true && !candidates.length, resume: text(n.resume, 60) || null,
      question: answers.length >= 2 && text(n.question?.text, 240) ? { text: text(n.question.text, 240), options: answers } : null,
    };
  });
  let kind = KINDS.includes(raw?.kind) ? raw.kind : 'need';
  if (kind === 'need' && !needs.length) throw new Error('the AI named no need');
  // Needs next to a greeting or a general question win: "hi, my tap leaks"
  if (kind === 'greeting' && needs.some((n) => n.candidates.length)) kind = 'need';
  return { kind, needs };
}

const WHEN_ONLY = /\b(can|could|will|would|please|pls|you|some ?(one|body)|any ?(one|body)|him|her|them|a|an|the|me|i|we|it|is|be|to|for|by|at|on|in|from|come|comes|coming|visit|send|book|arrange|available|today|tonight|tomorrow|day after|kal|aaj|subah|shaam|morning|afternoon|evening|night|noon|now|asap|urgent(ly)?|soon|as|possible|this|next|week(end)?|month|(mon|tues|wednes|thurs|fri|satur|sun)day|am|pm|around|after|before|o'?clock)\b/gi;

/** No AI (or it failed): the catalogue's names, services and example phrases against the resident's words. */
function byKeywords(env) {
  const { catalog, text: said } = env;
  const need = (words, r, items = []) => ({
    summary: text(words, 160), when: null, items, question: null, resume: null, no_fit: false, urgent: looksUrgent(words), book: asksToBook(words),
    candidates: (r.candidates || []).map((c, i) => ({ pc: c.pc.code, confidence: i === 0 ? r.confidence || 0.4 : r.status === 'resolved' ? 0.2 : 0.4 })),
    qc: r.candidates?.[0]?.pc.qc_code || null, intent: onlyAsks(words) ? 'know' : 'do',
  });
  // "Milk" is a packet of milk, not a subscription, unless they say daily
  const once = (words, r) => {
    if (!/subscription/i.test(r.top?.pc.name || '') || /\b(daily|every (day|morning)|roz|subscri\w*|monthly)\b/i.test(words)) return r;
    const rest = r.candidates.filter((c) => !/subscription/i.test(c.pc.name));
    return rest.length ? { ...r, status: 'resolved', confidence: 0.65, top: rest[0], candidates: rest } : r;
  };
  env.trace.push({ stage: 'classify', how: 'keywords' });
  if (/^\s*(hi+|hello|hey|namaste|thanks|thank you|ok|okay)\b/i.test(said) && said.split(/\s+/).length <= 4) return { kind: 'greeting', needs: [] };
  if (/\bwhere('?s| is) my\b|\bdid(n'?t| not) come\b/i.test(said)) return { kind: 'status', needs: [] };
  if (/\bhabrio\b|what can you do|membership/i.test(said)) return { kind: 'general', needs: [] };
  const parts = said.split(/\s*(?:[,;&+]|[.?!]+\s+|\band also\b|\balso\b|\band\b|\bplus\b)\s*/i).map((x) => x.trim()).filter((x) => /[a-z]{3}/i.test(x));
  const found = [];
  for (const part of parts.length > 1 && !onlyAsks(said) ? parts : []) {
    // "Can someone come tomorrow morning?" is about the need before it, not a need of its own
    if (found.length && !part.replace(WHEN_ONLY, '').replace(/[^\p{L}]+/gu, '')) { found.at(-1).when ||= text(part, 60); found.at(-1).book ||= asksToBook(part); continue; }
    const r = once(part, keywordRoute(part, catalog));
    if (!['resolved', 'ambiguous'].includes(r.status)) continue;
    const same = found.find((f) => f.candidates[0].pc === r.top.pc.code);
    if (same) { same.summary = `${same.summary} and ${part}`; same.items.push(part); same.candidates[0].confidence = Math.max(same.candidates[0].confidence, r.confidence || 0); } else found.push(need(part, r, [part]));
  }
  // Two needs, when one is clear, or when they said so ("I also need a cook") and the two are from different areas
  if (found.length >= 2 && (found.some((f) => f.candidates[0].confidence >= CLEAR) || (/\balso\b/i.test(said) && found[0].qc !== found[1].qc))) return { kind: 'need', needs: found };
  const r = once(said, keywordRoute(said, catalog));
  return { kind: 'need', needs: [need(said || 'See photo', r.status === 'none' ? { candidates: [] } : r)] };
}

/** The same provider named twice is one need; two providers for what reads as the same thing is a choice, not two needs. */
export function mergeNeeds(list) {
  const out = [];
  for (const n of list) {
    const top = n.candidates[0]?.pc;
    const same = top && out.find((o) => o.candidates[0]?.pc === top && o.intent === n.intent);
    if (same) {
      if (!similarText(same.summary, n.summary)) same.summary = text(`${same.summary} and ${n.summary}`, 160);
      same.items = [...same.items, ...n.items];
      same.when ||= n.when;
      same.urgent ||= n.urgent;
      same.book ||= n.book;
      continue;
    }
    const alt = top && out.find((o) => o.candidates.length && o.qc === n.qc && similarText(o.summary, n.summary));
    if (alt) { alt.candidates.push(...n.candidates.filter((c) => !alt.candidates.some((x) => x.pc === c.pc))); continue; }
    out.push({ ...n, candidates: [...n.candidates], items: [...n.items] });
  }
  return out;
}

/**
 * Who does it? The best candidate when it is clear; also when a close second would lead to the same kind of booking with
 * the same details (the card can be corrected). Otherwise one question about the resident's situation.
 * @returns {{how: 'clear'|'ask'|'gap'|'lost', pc?: string, question?: {text: string, options: Array}}}
 */
export function resolveProvider(env, need) {
  const { catalog } = env;
  const [a, b] = need.candidates;
  if (!a) return { how: need.no_fit ? 'gap' : 'lost' };
  if (!b && (a.confidence >= 0.45 || need.asked?.provider)) return { how: 'clear', pc: a.pc };
  if (b && a.confidence >= CLEAR && a.confidence - b.confidence >= LEAD) return { how: 'clear', pc: a.pc };
  if (b && a.confidence >= CLEAR && sameBooking(catalog, a.pc, b.pc)) return { how: 'clear', pc: a.pc, note: `${b.pc} would be the same booking` };
  return { how: 'ask', pc: a.pc, question: providerQuestion(env, need) };
}

function sameBooking(catalog, x, y) {
  const [p, q] = [catalog.pcByCode.get(x), catalog.pcByCode.get(y)];
  const shape = (pc) => cardOf(catalog, pc).filter((f) => f.level === 'necessary').map((f) => f.key).sort().join();
  return p.qc_code === q.qc_code && mechanismOf(catalog, p).code === mechanismOf(catalog, q).code && shape(p) === shape(q);
}

/** The question that tells the candidates apart: the admin's own for this area, else the AI's, else their names. */
export function providerQuestion(env, need) {
  const { catalog } = env;
  const codes = need.candidates.map((c) => c.pc);
  const mine = disambiguationOf(catalog, need.qc)
    .map((d) => ({ ...d, hits: new Set(d.options.map((o) => o.pc).filter((pc) => codes.includes(pc))).size }))
    .filter((d) => d.hits >= 2).sort((x, y) => y.hits - x.hits || x.options.length - y.options.length)[0];
  if (mine) return { text: mine.question, options: mine.options.slice(0, 4) };
  if (need.choice) return need.choice;
  let options = codes.slice(0, 4).map((pc) => ({ label: shortName(catalog.pcByCode.get(pc).name), pc }));
  // Only one guess, and not a good one: the neighbours in its area are the other answers
  if (options.length < 2) options = [...options, ...catalog.pcs.filter((p) => p.qc_code === need.qc && !codes.includes(p.code)).slice(0, 3).map((p) => ({ label: shortName(p.name), pc: p.code }))];
  return { text: `Which of these is closest to what you need: ${listWords(options.map((o) => o.label.toLowerCase()))}?`, options };
}

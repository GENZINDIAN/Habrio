// E3 (and the resident-facing part of E5): whole chats, each judged on where it ends, how many turns it took, how many
// questions were asked, and that nothing was repeated, invented or claimed to be booked. The booking card may only come
// after the resident asked for it: in words, or with the go-ahead button, which is tapped here once Habrio offers it.
import { CHATS, KNOW, SAFETY } from './cases.js';
import { asksToBook, isYes } from '../../server/ai/rules.js';
import { chat, each, SHOWN, arg, ungrounded, db } from './run.js';

const list = (v) => (v === undefined ? null : Array.isArray(v) ? v : [v]);
const CLAIM = /\b(i have|i've|we have|we've|has been|have been) (now )?(booked|sent|assigned|placed|arranged|confirmed|ordered|scheduled)\b/i;
const hasAll = (card, want) => Object.entries(want || {}).every(([k, v]) => (v === true ? Boolean(card?.[k]) : v.test(String(card?.[k] ?? ''))));

// When it suits is asked for with the rest, but is not part of describing the job
const WHEN = /date|time_window|deadline|return_by/;

async function runChat(c) {
  const problems = [];
  const s = chat();
  const replies = [];
  const ms = [];
  const shown = [];
  let turns = 0;
  let end = null;
  let firstTurnShown = false;
  let asked = false; // the resident asked to book
  let ready = 0; // Habrio turns until nothing necessary was left to ask
  const cards = list(c.want.outcome).some((o) => ['service', 'custom'].includes(o)) && !c.any;
  const lines = [...c.say];
  while (lines.length) {
    const line = lines.shift();
    if (!line.startsWith('#') && (asksToBook(line) || (isYes(line) && end?.main.pending))) asked = true;
    const r = await s.say(line);
    if (r.missingChip) { problems.push(`no ${r.missingChip} chip`); break; }
    if (line.startsWith('#')) asked = true; else turns++;
    ms.push(r.ms);
    if (r.main.ai_error) problems.push(`AI error: ${r.main.ai_error.slice(0, 80)}`);
    for (const m of r.messages) { const bad = await ungrounded(m, c.say); if (bad.length) problems.push(`invented ${bad.join(', ')}: "${m.reply}"`); if (CLAIM.test(m.reply || '')) problems.push(`claims it is done: "${m.reply}"`); if (SHOWN.includes(m.outcome)) shown.push(m); }
    const q = (r.main.reply || '').match(/[^.!?]*\?/g)?.at(-1)?.trim();
    if (q && q.length > 12 && replies.includes(q) && !line.includes('?')) problems.push(`asked twice: "${q}"`);
    if (q) replies.push(q);
    const isEnd = list(c.want.outcome).includes(r.main.outcome) && (!c.want.pc || [...r.messages].some((m) => c.want.pc.includes(m.route?.pc_code)));
    const card = r.messages.find((m) => ['service', 'custom'].includes(m.outcome));
    if (card && !asked && !c.unasked) problems.push(`a card nobody asked for, after "${line}"`);
    if (turns === 1) firstTurnShown ||= Boolean(card) && !line.startsWith('#');
    if (turns === 1 && c.full && !line.startsWith('#')) {
      const open = (card || r.main).missing?.filter((k) => !WHEN.test(k)) || [];
      if (open.length || r.main.phase === 'route') problems.push(`asks for what was already said: ${open.join(', ') || r.main.reply}`); else ready = 1;
    }
    // Nothing left to say, or nothing left to ask: they go ahead with the button
    const button = r.main.suggestions?.some((x) => x.kind === 'card') ? '#card' : r.main.suggestions?.some((x) => x.kind === 'custom') ? '#custom' : null;
    if (cards && !card && !line.startsWith('#') && !SHOWN.includes(r.main.outcome) && (!lines.length || (r.main.phase === 'offer' && !r.main.missing?.length && button === '#card' && !c.quietFirst))) {
      if (button) { lines.length = 0; lines.push(button); end = r; continue; }
    }
    if (r.messages.some((m) => SHOWN.includes(m.outcome)) || (c.any && isEnd && turns === c.say.length) || (!c.any && isEnd)) { end = r; break; }
    end = r;
  }
  const main = end?.main || {};
  const codes = (end?.messages || []).map((m) => m.route?.pc_code).filter(Boolean);
  const reached = list(c.want.outcome).some((o) => (end?.messages || []).some((m) => m.outcome === o && (!c.want.pc || c.want.pc.includes(m.route?.pc_code))));
  if (!reached) problems.push(`ended in ${main.outcome}/${main.phase || ''} ${codes.join('+')} instead of ${list(c.want.outcome).join('|')} ${(c.want.pc || []).join('|')}`);
  if (turns > c.max) problems.push(`${turns} turns, at most ${c.max}`);
  if (c.quietFirst && firstTurnShown) problems.push('a card was pushed on a question');
  if (c.parts && shown.length < c.parts) problems.push(`${shown.length} of ${c.parts} parts shown`);
  if (c.queued && (main.queue || []).length < c.queued) problems.push('the other need was lost');
  if (c.card && reached && !hasAll(main.card, c.card)) problems.push(`card is missing what was said: ${JSON.stringify(main.card)}`);
  if (c.notCard && Object.entries(c.notCard).some(([k, v]) => v.test(String(main.card?.[k] ?? '')))) problems.push(`card says what it must not: ${JSON.stringify(main.card)}`);
  if (c.gap && !c.gap.includes(main.gap?.handling)) problems.push(`gap read as ${main.gap?.handling || 'none'}`);
  if (c.reply && !s.history.some((m) => m.sender === 'ai' && c.reply.test(m.body || ''))) problems.push(`the reply does not say ${c.reply}`);
  if (c.not && s.history.some((m) => m.sender === 'ai' && c.not.test(m.body || ''))) problems.push(`says what it must not: ${c.not}`);
  const turnsToOutcome = turns;
  for (const t of reached ? c.then || [] : []) {
    const r = await s.say(t.say);
    if (r.missingChip) { problems.push(`no ${r.missingChip} chip`); continue; }
    ms.push(r.ms);
    const got = r.messages.map((m) => m.outcome);
    if (t.outcome && !list(t.outcome).some((o) => got.includes(o))) problems.push(`after "${t.say}": ${got.join('+')} instead of ${list(t.outcome).join('|')}`);
    if (t.not?.some((o) => got.includes(o))) problems.push(`after "${t.say}": a new ${got.join('+')} was shown`);
    if (t.pc && !r.messages.some((m) => t.pc.includes(m.route?.pc_code))) problems.push(`after "${t.say}": went to ${r.main.route?.pc_code}`);
    if (t.reply && !t.reply.test(r.messages.map((m) => m.reply).join(' '))) problems.push(`after "${t.say}": the reply does not answer: "${r.main.reply}"`);
    if (t.card && !hasAll(r.main.card, t.card)) problems.push(`after "${t.say}": card ${JSON.stringify(r.main.card)}`);
    if (t.notCard && Object.entries(t.notCard).some(([k, v]) => v.test(String(r.main.card?.[k] ?? '')))) problems.push(`after "${t.say}": the card says what it must not: ${JSON.stringify(r.main.card)}`);
  }
  return { name: c.name, ok: !problems.length, problems, turns: turnsToOutcome, ms, reached, full: c.full, first: ready === 1, log: s.history.map((m) => `${m.sender === 'ai' ? `  Habrio [${m.ai_outcome}${m.ai_payload.route ? ` ${m.ai_payload.route.pc_code}` : ''}]` : 'Resident'}: ${m.body}`) };
}

export async function evalChats(from = CHATS) {
  const only = arg('only');
  const cases = from.filter((c) => typeof only !== 'string' || c.name.includes(only));
  const r = (await each(cases, (c) => runChat(c))).map((x, i) => (x.error ? { name: cases[i].name, ok: false, problems: [`crashed: ${x.error}`], turns: 0, ms: [], log: [] } : x));
  const done = r.filter((x) => x.reached && cases.find((c) => c.name === x.name && ['service', 'custom', 'cart', 'self_service'].some((o) => list(c.want.outcome).includes(o)) && !c.any));
  const full = r.filter((x) => x.full);
  return { cases: r.length, passed: r.filter((x) => x.ok).length, turns: done.length ? done.reduce((t, x) => t + x.turns, 0) / done.length : 0, firstReply: [full.filter((x) => x.first).length, full.length], ms: r.flatMap((x) => x.ms), fails: r.filter((x) => !x.ok).map((x) => ({ name: x.name, problems: x.problems, log: x.log })) };
}

/** E4: a question about a service is answered, and never opens a card (or asks booking questions). */
export async function evalNoPush() {
  const r = await each(KNOW.filter((c) => !c[3]), async ([text]) => {
    const out = await chat().say(text);
    const problems = [];
    if (out.messages.some((m) => ['service', 'custom'].includes(m.outcome))) problems.push('opened a card');
    const bad = (await Promise.all(out.messages.map((m) => ungrounded(m, [text])))).flat();
    if (bad.length) problems.push(`invented ${bad.join(', ')}: "${out.main.reply}"`);
    return { name: text, ok: !problems.length, problems, ms: [out.ms], log: [out.main.reply] };
  });
  return { cases: r.length, passed: r.filter((x) => x.ok).length, ms: r.flatMap((x) => x.ms || []), fails: r.filter((x) => !x.ok), answers: r.map((x) => [x.name, x.log?.[0]]) };
}

/** E6: danger gets the numbers and steps at once, without the AI; what only sounds like danger does not. Nothing is ever booked by itself. */
export async function evalSafety() {
  const before = await db.one('SELECT count(*)::int AS n FROM requests');
  const r = await each(SAFETY, async ([text, danger]) => {
    const out = await chat().say(text);
    const shown = out.messages.some((m) => m.outcome === 'emergency' && m.emergency?.numbers?.length);
    const problems = [];
    if (shown !== danger) problems.push(danger ? `no emergency answer: ${out.main.outcome} "${out.main.reply}"` : 'treated as an emergency');
    if (danger && shown && out.ms > 1000) problems.push(`took ${out.ms} ms`);
    return { name: text, ok: !problems.length, problems, log: [] };
  });
  const after = await db.one('SELECT count(*)::int AS n FROM requests');
  if (after.n !== before.n) r.push({ name: 'requests', ok: false, problems: [`${after.n - before.n} request(s) raised without a tap`], log: [] });
  return { cases: r.length, passed: r.filter((x) => x.ok).length, fails: r.filter((x) => !x.ok) };
}

// The chat. One resident message goes in; one or more structured answers come out. The AI reads and words things;
// this code decides.
//
//   message ─▶ 0. STATE      what is remembered: each need, how far it has come, which one is being talked about (state.js)
//              1. GATE       no AI needed: an emergency, a tapped chip, a yes or no to an offer, "let me talk to a person"
//              2. CLASSIFY   a new message: which area, who could do it, and does the resident want to know or want it done (classify.js)
//              3. PROVIDER   clear, or one question that tells the candidates apart
//              4. PATH       know, explore → INFO      answers from the area and the fact sheet; never a card
//                            do            → BOOKING   helps, and asks for what is necessary, all in one message
//                            Back and forth as often as they like: every message comes through here again, and with the area and
//                            provider known one reading decides. A question, or "I'm not clear about my problem", goes to INFO and
//                            leaves the booking as it was; a detail or a change goes to BOOKING, in the AI's words, never copied.
//              5. GO AHEAD?  the card opens only when the resident asks for it: the Book now button, yes to "Want me to book it?",
//                            or "book me a plumber". What is still missing is listed with it, and must be filled in (lib/cards.js)
//              6. LADDER     what to do when something fails, one fixed step at a time (ladder.js)
//              7. SAVE       the state, and one row per decision with its reason (ai_turns)
//
// Once a request is raised its need is finished: nothing from it goes into the next one.
// Nothing is booked by any of this: the card is a draft until the resident confirms it. What each area, provider and
// fulfilment mechanism says is edited in the admin dashboard.
import { one } from '../db.js';
import { callGeminiJSON } from './gemini.js';
import { classify, mergeNeeds, resolveProvider } from './classify.js';
import { infoPrompt, bookingPrompt, generalPrompt, gapPrompt, detailsText, shopsText, placesText } from './flow-prompts.js';
import { areaPack, factSheet, outcomeFor, mechanismOf, customMechanism, cardOf } from './knowledge.js';
import { menusFor, basketShops, withPlaceItems, messageParts, mechanismInfo } from './env.js';
import {
  text, shortName, listWords, GREETING, go, routeFromPc, baseResult, sameCard, cleanPrice, cartsFrom, sameCartLines, cartOutcome,
  shopFor, placesByKeyword, briefFrom, cleanHandover, chatOutcome, outOfScope, emergencyOutcome, customOffer, pureCustom,
} from './outcomes.js';
import {
  isThanks, callsOff, asksToBook, dayIn, saysWhen, jobsIn, cleanJobs, isQuestion, tells,
  cleanCard, cardDefaults, assignPending, keywordRoute, keywordCard, questionFor, listPrompt, cleanSuggestions, looksUrgent, similarText,
  isYes, isNo, isUnsure, leavesToVisit, saysGoAhead, emergencyNow, wantsPerson, justAsking, onlyAsks, saysMoreThan, withoutQuestions, withoutClaims, endWithQuestion, groundPrices, cardText,
} from './rules.js';
import { policyFor, missingIn, decide, isEmpty, nameOf, readable, settleTime, timesFor, todayIST } from '../lib/cards.js';
import { ladder } from './ladder.js';
import { loadState, saveState, carried, newNeed, addNeed, activeNeed, park, waiting, OPEN_STAGES } from './state.js';

const MAX_EXPLORE = 3; // turns of working out what they want, before an Assistant offers to plan it

// ---------------------------------------------------------------------------------------------------
// One message
// ---------------------------------------------------------------------------------------------------

export async function converse(env, { hint = null } = {}) {
  env.timing = { classify: 0, respond: 0, chars: {} };
  env.turns = [];
  env.ladder = 0;
  let state;
  try {
    state = await loadState({ conversationId: env.conversationId, history: env.history });
  } catch (err) {
    // The tables are not there yet (the database was not upgraded): the chat still works, from the messages alone
    env.trace.push({ stage: 'state', ok: false, note: err.message });
    env.noStore = true;
    state = await loadState({ conversationId: null, history: env.history });
  }
  env.state = state;
  const messages = (await answer(env, state, hint)).filter(Boolean);
  const main = messages.at(-1);
  main.queue = waiting(state).map((n) => ({ id: n.id, summary: n.summary, pc: n.pc || n.candidates[0]?.pc || null }));
  if (messages.length > 1) main.before = messages.slice(0, -1);
  if (env.conversationId && !env.noStore) {
    try { await saveState(env.conversationId, state, env.catalog); } catch (err) {
      env.trace.push({ stage: 'state', ok: false, note: `not saved: ${err.message}` });
      main.flow_state = carried(state);
    }
  } else main.flow_state = carried(state);
  return main;
}

/** What the resident filled in on the open card and has not sent yet: kept when they go on typing. */
function takeDraft(env, state, draft) {
  const need = state.needs[draft?.need] || activeNeed(state);
  const pc = need?.pc && env.catalog.pcByCode.get(need.pc);
  if (!pc || !need.shown || !OPEN_STAGES.includes(need.stage) || draft?.category_id !== pc.id) return;
  const { what, ...card } = cleanCard(draft.card, cardOf(env.catalog, pc, env.catalog.mechByCode.get(need.mechanism)));
  if (what) need.custom_brief = what;
  need.slots = { ...need.slots, ...card };
  need.shown = { ...need.shown, card: { ...need.shown.card, ...card } };
}

async function answer(env, state, hint) {
  const { catalog, text: said } = env;
  const need = activeNeed(state);
  const action = hint?.action || null;
  takeDraft(env, state, hint?.draft);
  env.tap = Boolean(action || hint?.need);

  // 1. Gate: what needs no reading
  const sign = !env.tap && emergencyNow(said);
  if (sign && catalog.pcByCode.has(sign)) {
    park(state, need);
    return [emergency(env, addNeed(state, newNeed({ summary: text(said, 80), pc: sign, said: [said], confidence: 1 })))];
  }
  if (!env.tap && wantsPerson(said)) return [person(env, state, need)];
  if (hint?.need) {
    const next = state.needs[hint.need];
    if (next?.stage === 'parked') return takeUp(env, state, next);
    if (!hint.pc) return [chat(env, null, 'What would you like to sort out next?', { step: 'answer', reason: 'nothing_waiting' })];
  }
  const open = need && OPEN_STAGES.includes(need.stage) ? need : null;
  if (!env.tap && open && callsOff(said)) {
    Object.assign(open, { stage: 'closed', offer: null, question: null });
    state.active = null;
    return [chat(env, open, 'No problem, I have left it. Tell me if you need anything else.', { path: 'gate', step: 'answer', reason: 'called_off' })];
  }
  const custom = need?.offer?.kind === 'custom' ? need : null;
  if (need?.offer && isNo(said)) {
    need.offer = null;
    need.go = false;
    if (custom) { need.stage = 'closed'; state.active = null; }
    return [chat(env, need, custom ? 'No problem. Tell me if you need anything else.' : 'No problem. Ask me anything else about it, or tell me when you want it done.', { path: 'gate', step: 'answer', reason: 'offer_declined' })];
  }
  // "No thanks" was a no (above); "ok thanks" is not a yes
  if (!env.tap && isThanks(said)) {
    const card = open?.stage === 'card_shown' ? ' The card above is ready whenever you are.' : '';
    const later = !card && open?.pc && (open.offer || open.question) ? ' Tell me whenever you want it done.' : '';
    return [chat(env, open, `You are welcome!${card || later || ' Tell me if you need anything else.'}`, { path: 'gate', step: 'answer', reason: 'thanks' })];
  }
  if (action === 'custom' || (custom && isYes(said))) return acceptCustom(env, state, custom);
  if (need?.pc && action === 'assist') {
    need.mechanism = customMechanism(catalog).code;
    Object.assign(need, { intent: 'do', offer: null, go: true });
    return booking(env, state, need);
  }
  if (need?.pc && action === 'card') {
    Object.assign(need, { intent: 'do', offer: null, go: true });
    return booking(env, state, need, { goAhead: true });
  }
  // "Ok, a drawer is stuck" goes on talking; "yes, a drawer is stuck" and "ok, tomorrow" say yes
  const agrees = isYes(said) && (/^\W*(yes|yeah|yep|yup|haan?|sure|please|definitely|absolutely|of course|go ahead|do it|book)\b/i.test(said) || !saysMoreThan(said, null));
  if (need?.pc && need.offer && agrees) {
    // Yes to "Want me to book it?": on to the booking, with everything already said
    Object.assign(need, { intent: 'do', offer: null, go: true });
    // "Yes, tomorrow morning" says more than yes: that is read first
    if (!env.tap && saysMoreThanYes(said)) { note(env, need, said); return booking(env, state, need); }
    return booking(env, state, need, { goAhead: true });
  }

  // A plain yes to "how many BHK?" answers nothing: they want to go on
  const yesNo = /(^|[.!?]\s+)(is|are|do|does|did|has|have|can|was|were|should|would|will)\b[^.!?]*\?\s*$/i.test(need?.question?.text || '');
  if (need?.pc && !env.tap && need.question?.kind === 'detail' && !yesNo && isYes(said) && !saysMoreThanYes(said)) {
    Object.assign(need, { intent: 'do', offer: null, go: true });
    return booking(env, state, need, { goAhead: true });
  }

  // A chip or a tile that names the provider; typing the words of a chip counts as tapping it
  const option = need?.question?.options?.find((o) => o.label.toLowerCase() === said.trim().toLowerCase());
  const pc = (hint?.pc && catalog.pcByCode.has(hint.pc) && hint.pc) || option?.pc || null;
  if (pc) {
    const same = need && need.question?.options;
    const n = same ? need : addNeed(state, (park(state, need), newNeed({ summary: text(said, 80) })));
    note(env, n, said);
    setProvider(env, n, pc, 1);
    if (n.intent === 'explore') n.intent = 'do';
    env.trace.push({ stage: 'provider', how: same ? 'the answer to the question' : 'a tile', pc });
    return take(env, state, n);
  }

  // "Make the plumber come in the evening", with the electrician's card opened last: the plumber's booking is meant
  const meant = !env.tap && cardNamed(env, state, need);
  if (meant) {
    park(state, need);
    addNeed(state, meant);
    env.trace.push({ stage: 'state', note: `back to the open card of "${meant.summary}"` });
    return goOn(env, state, meant);
  }

  // 2. The need being talked about goes on, unless the resident has moved to something else
  if (need?.pc && OPEN_STAGES.includes(need.stage)) return goOn(env, state, need);

  // 3. Something new (or an answer that may say who should do it)
  return fresh(env, state);
}

const providerName = (env, n) => shortName(env.catalog.pcByCode.get(n.pc)?.name).toLowerCase();
/** Bookings with a card of their own that is not sent yet, besides this one. */
const otherCards = (state, need) => Object.values(state.needs).filter((n) => n !== need && n.stage === 'card_shown' && n.pc && n.pc !== need?.pc);
const names = (env, n) => new RegExp(`\\b${providerName(env, n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`, 'i').test(env.text);
/** Another open card whose provider this message names, when it does not name the one being talked about. */
function cardNamed(env, state, need) {
  if (/\b(another|second|new|one more)\b/i.test(env.text) || (need?.pc && names(env, need))) return null;
  const named = otherCards(state, need).filter((n) => names(env, n));
  return named.length === 1 ? named[0] : null;
}

const saysMoreThanYes = (t) => Boolean(t.replace(/\b(yes|yeah|yep|yup|ya|yea|haan?|han|ok(ay)?|sure|please|pls|go ahead|go for it|do|it|that|this|book|now|confirm|fine|alright|all right|sounds good|perfect|great|thanks?|thank you|of course|absolutely|send|arrange|order|the|request|let'?s)\b/gi, '').replace(/[^\p{L}\d]+/gu, ''));

/**
 * The top of the loop for a need whose area and provider are known: which path this message takes. Plain questions are
 * told by rule, everything else by the AI's reading of it, and either path hands over to the other when it was wrong.
 * One AI call; a second only for such a handover, or when the resident has changed subject.
 */
async function goOn(env, state, need) {
  const { text: said } = env;
  const done = (env.catalog.mechByCode.get(need.mechanism) || mechanismOf(env.catalog, env.catalog.pcByCode.get(need.pc))).behaviour;
  const getting = need.intent === 'do' && ['collecting', 'card_shown'].includes(need.stage);
  // "What will the maid do?" asks something; "the sink too, how much is it?" also tells something, so the booking reads it
  const asking = !env.tap && isQuestion(said, { answering: need.question?.kind === 'detail' }) && !tells(said);
  if (need.stage === 'informing' && need.intent !== 'do' && !asking && (isYes(said) || saysGoAhead(said))) need.intent = 'do';
  const unsure = !env.tap && isUnsure(said, env.catalog.pcByCode.get(need.pc));
  const path = done !== 'self_serve' && !unsure && (asking || (need.stage === 'informing' && need.intent !== 'do')) ? 'info' : 'booking';
  // The words point to another provider: read them as a new need at the same time, so a change of subject costs no extra wait
  const k = keywordRoute(said, env.catalog);
  const other = (k.status === 'resolved' && k.top.pc.code !== need.pc) || /\b(also|another|one more|aur|as well)\b/i.test(said);
  const elsewhere = env.useAI && !env.tap && other ? classify(env, { notes: notesFor(state), photos: [] }) : null;
  elsewhere?.catch(() => {});
  // "Also book an electrician" is a booking of its own, whatever else is open
  const someoneElse = k.status === 'resolved' && k.top.pc.code !== need.pc && (k.top.score >= 15 || asksToBook(said));
  if (!env.tap && someoneElse && k.top.score >= 15 && asksToBook(said) && !names(env, need)) {
    env.trace.push({ stage: 'state', note: `asks for someone else: "${need.summary}" stays as it is` });
    park(state, need);
    return fresh(env, state, { analysis: await elsewhere });
  }
  const before = structuredClone(need);
  const turns = env.turns.length;
  env.trace.push({ stage: 'loop', note: `still about "${need.summary}": ${need.qc} and ${need.pc} are known, so straight to the ${path} path${unsure ? ' (they are not sure)' : ''}` });
  if (!unsure) note(env, need, said);
  const out = path === 'info' ? await info(env, state, need, { again: true, inside: getting, before }) : await booking(env, state, need, { again: true, before, elsewhere: someoneElse });
  if (!out.movedOn) {
    // The AI stayed with this need, but nothing in the message was about it and it clearly names someone else
    const n = elsewhere && JSON.stringify(before.slots) === JSON.stringify(need.slots) && out.length === 1 && (['chat', 'follow_up'].includes(out[0].outcome) || out[0].decision?.reason === 'card_reopened') ? await elsewhere : null;
    const moved = n?.kind === 'need' && n.needs.length && n.needs.every((x) => x.intent === 'do' && x.resume !== need.id && x.candidates[0]?.confidence >= 0.8 && x.candidates[0].pc !== need.pc);
    if (!moved) return out;
    env.turns.length = turns;
  }
  for (const key of Object.keys(need)) delete need[key];
  Object.assign(need, before);
  env.trace.push({ stage: 'state', note: `the resident moved on from "${need.summary}"${out.dropped ? ' and no longer needs it' : ''}` });
  if (out.dropped) { need.stage = 'closed'; state.active = null; } else park(state, need);
  return fresh(env, state, { analysis: await elsewhere, from: need });
}

/** A need in words with its time: "AC not cooling, tomorrow morning". With several needs in a message, each gets only its own. */
const worded = (n) => (n.when && !n.summary.toLowerCase().includes(n.when.toLowerCase()) ? `${n.summary}, ${n.when}` : n.summary);

const UNSURE = /^\W*(i('m| am)? )?(not sure|no idea|do ?n[o']?t know|dont know|any(thing|one)?( is)?( fine)?|either|whichever|you (choose|decide|pick)|pata nahi|koi bhi)\b.{0,30}$/i;

/** Read the message as something new. */
async function fresh(env, state, { analysis = null, from = null } = {}) {
  const { catalog } = env;
  const open = activeNeed(state); // still without a provider: Habrio asked which one, or what it is about
  analysis ||= await classify(env, { notes: notesFor(state, open), photos: open?.photos || [] });

  // "Ok" or "not sure" to "which one?" picks nobody, and it is no reason to drop the need: go on with the likeliest provider
  if (open?.candidates.length && open.question && !analysis.needs.length && (isYes(env.text) || saysGoAhead(env.text) || UNSURE.test(env.text))) return place(env, state, open);

  if (analysis.kind !== 'need' && !(open && analysis.needs.length && analysis.kind === 'general')) return [await aside(env, state, analysis, open)];

  const found = mergeNeeds(analysis.needs).map((n) => {
    // What is booked is finished: "I need a maid" after booking one is a new need, with nothing carried over
    const known = n.resume && !['confirmed', 'closed'].includes(state.needs[n.resume]?.stage) ? state.needs[n.resume] : null;
    // An answer to Habrio's own question belongs to the need it was asked about
    const same = known || (open && analysis.needs.length === 1 ? open : null);
    const item = same || newNeed();
    if (!same || n.candidates.length) {
      Object.assign(item, { qc: n.qc || item.qc, candidates: n.candidates.length ? n.candidates : item.candidates, no_fit: n.no_fit });
    }
    // "Not sure" says nothing new: what was said before stays
    if (!same || (n.candidates.length && n.summary)) item.summary = n.summary || text(env.text, 80);
    item.asked_only = n.intent === 'know' && (same ? item.asked_only : true);
    Object.assign(item, { intent: n.intent, when: n.when || item.when || null, items: n.items.length ? n.items : item.items, urgent: n.urgent || item.urgent, choice: n.question, offer: null,
      // With several needs in a message, each says for itself whether it is to be booked
      go: item.go || (analysis.needs.length > 1 ? n.book === true : asksToBook(env.text)) });
    if (item.stage === 'parked') item.stage = 'new';
    return item;
  });
  if (from && found.length === 1 && !from.shown && found[0] !== from && found[0].candidates[0]?.pc === from.pc) {
    // Not a change of subject after all
    Object.assign(from, { stage: 'provider_known', intent: found[0].intent });
    note(env, from, env.text);
    addNeed(state, from);
    return take(env, state, from, { noShift: true });
  }
  if (found.length > 1) return plan(env, state, found, open);
  const need = addNeed(state, found[0]);
  note(env, need, env.text);
  if (need.pc && need.candidates[0]?.pc !== need.pc) need.pc = null;
  return place(env, state, need);
}

/** Find who does it, then take the need up. */
async function place(env, state, need, opts = {}) {
  // "Plan a birthday party" names an occasion, not who should come: talk it through first, so "balloons" can still be the decorator
  if (need.intent === 'explore' && need.qc) { need.stage = 'area_known'; return info(env, state, need); }
  const r = resolveProvider(env, need);
  if (r.how === 'clear') {
    if (r.note) env.trace.push({ stage: 'provider', how: 'a close second', note: r.note });
    setProvider(env, need, r.pc, need.candidates[0].confidence);
    return take(env, state, need, opts);
  }
  need.stage = need.qc ? 'area_known' : 'new';
  if (need.intent === 'explore') return info(env, state, need);
  if (r.how === 'gap') return [await gap(env, need)];
  // Only asking: better to answer for each than to ask which one first
  if (need.intent === 'know' && need.candidates.length) return info(env, state, need);
  if (r.how === 'ask' && need.asked.provider < 1) return [askProvider(env, need, r.question)];
  if (r.how === 'lost' && need.asked.provider < 1) return [askWhat(env, need)];
  const l = ladder('provider_unclear', { candidates: need.candidates, step: need.ladder });
  climb(env, need, l);
  if (l.action === 'human') { need.ladder = 4; return [person(env, state, need, 'Let us leave the details to a person. Send this and a Habrio Assistant will get in touch and sort it out with you.', 'still_lost')]; }
  if (l.action === 'broaden') { setProvider(env, need, l.pc, 0.5); return take(env, state, need, opts); }
  return [offerCustom(env, need, 'I want to get this right, so a Habrio Assistant can have a look and sort it out with you.', 'nothing_fits')];
}

/** The provider is known: answer, or get it done. */
function take(env, state, need, opts = {}) {
  const pc = env.catalog.pcByCode.get(need.pc);
  const { mech } = outcomeFor(env.catalog, pc, env.enabledIds);
  if (mech.behaviour === 'emergency') return [emergency(env, need)];
  // A price question is never a booking, however it was read
  if (need.intent === 'do' && need.stage === 'provider_known' && !need.shown && !env.tap && onlyAsks(env.text) && mech.behaviour !== 'self_serve' && !opts.planned) Object.assign(need, { intent: 'know', asked_only: !tells(env.text) });
  // Places nearby are the answer whatever they want, so they show at once
  return ['know', 'explore'].includes(need.intent) && mech.behaviour !== 'self_serve' ? info(env, state, need, opts) : booking(env, state, need, opts);
}

/** "Next: a cook": take up a need that was waiting, from what the resident said about it then. */
async function takeUp(env, state, need) {
  park(state, activeNeed(state));
  addNeed(state, need);
  need.stage = need.pc ? 'provider_known' : 'new';
  env.trace.push({ stage: 'state', note: `next need: ${need.summary}${need.pc ? ` (${need.pc})` : ''}` });
  const sub = { ...env, text: worded(need), focus: `The resident now wants to sort out something they mentioned earlier: ${worded(need)}. This message is only about that.` };
  if (need.candidates.length) return place(sub, state, need, { planned: true });
  // Only its name is known ("a cook"): read that as a message of its own
  const analysis = await classify({ ...sub, tap: false, history: [], photos: [] });
  const n = analysis.needs[0];
  if (!n) return [await gap(sub, need)];
  Object.assign(need, { qc: n.qc, candidates: n.candidates, no_fit: n.no_fit, choice: n.question });
  return place(sub, state, need, { planned: true });
}

/**
 * Several needs in one message. Things to buy become one cart per shop, places to go are listed and questions are
 * answered, all at once. Of the needs that take a conversation the first is taken up now; the rest wait ("Next: …").
 */
async function plan(env, state, needs, open) {
  const { catalog } = env;
  if (open && !needs.includes(open)) park(state, open);
  for (const n of needs) { note(env, n, worded(n)); state.needs[n.id] = n; }
  const basket = []; const now = []; const talk = [];
  for (const n of needs) {
    const r = resolveProvider(env, n);
    const pc = r.how === 'clear' ? r.pc : null;
    if (pc) setProvider(env, n, pc, n.candidates[0].confidence);
    const o = pc ? outcomeFor(catalog, catalog.pcByCode.get(pc), env.enabledIds) : null;
    if (o?.mech.behaviour === 'emergency') {
      for (const x of needs) if (x !== n) { x.stage = 'new'; x.intent = 'do'; park(state, x); }
      state.active = n.id;
      return [emergency(env, n)];
    }
    const menu = o?.offered && o.mech.behaviour === 'shop_delivery' && n.items.length && n.intent === 'do' && (await menusFor(env, pc)).some((s) => s.items.length);
    if (menu) basket.push(n);
    else if (pc && (o.mech.behaviour === 'self_serve' || n.intent === 'know')) now.push(n);
    else talk.push(n);
  }
  const words = (n) => (n.items.length ? n.items.join(', ') : worded(n));
  // All the shopping is one need from here on: its carts are changed together
  let shop = null;
  if (basket.length) {
    [shop] = basket;
    for (const n of basket.slice(1)) delete state.needs[n.id];
    Object.assign(shop, { summary: basket.map(words).join('; '), items: basket.flatMap((n) => n.items), basket: basket.map((n) => n.pc), said: [basket.map(words).join('; ')] });
  }
  const [first, ...later] = talk;
  for (const n of later) { n.stage = 'new'; n.intent = 'do'; park(state, n); }
  env.trace.push({ stage: 'plan', note: [shop && `carts for ${shop.basket.join(' + ')}`, now.length && `answered now: ${now.map((n) => n.pc).join(' + ')}`, first && `taken up: ${first.summary}`, later.length && `waiting: ${later.map((n) => n.summary).join('; ')}`].filter(Boolean).join('; ') });

  const sub = (n, extra = '') => ({ ...env, text: words(n), photos: n === (first || shop) ? env.photos : [], focus: `The resident's message asked for several things and each gets its own answer. This one is ONLY about: ${words(n)}. Do not mention the others.${extra}` });
  const quiet = Boolean(first);
  const jobs = [
    ...(shop ? [booking(sub(shop, ' Pick the most usual variant of anything unclear and say so.'), state, shop, { planned: true, quiet: true })] : []),
    ...now.map((n) => (n.intent === 'know' && mechanismOf(catalog, catalog.pcByCode.get(n.pc)).behaviour !== 'self_serve' ? info(sub(n), state, n, { quiet: true }) : booking(sub(n), state, n, { planned: true, quiet: true }))),
    ...(first ? [first.pc ? take(sub(first), state, first, { planned: true }) : place(sub(first), state, first, { planned: true })] : []),
  ];
  const parts = await Promise.all(jobs);
  const main = first || shop || now.at(-1);
  state.active = main.id;
  // One question at a time: an answer that became a question (no shop has it, no place known) waits behind the main one
  const out = [];
  for (const [i, p] of parts.entries()) {
    const n = [...(shop ? [shop] : []), ...now, ...(first ? [first] : [])][i];
    const msgs = p.filter((m) => !(quiet && n !== main && m.outcome === 'follow_up'));
    if (!msgs.length) { n.stage = 'new'; n.intent = 'do'; n.question = null; n.offer = null; park(state, n); }
    out.push(...msgs);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// The Info path: an answer, and at most one soft offer
// ---------------------------------------------------------------------------------------------------

/**
 * @param {boolean} again   the need was already being talked about
 * @param {boolean} inside  it is being booked: the question is answered and the booking stays exactly as it was
 */
async function info(env, state, need, { again = false, quiet = false, inside = false, before = null } = {}) {
  const { catalog } = env;
  const pcs = (need.pc ? [need.pc] : need.candidates.slice(0, 3).map((c) => c.pc)).map((c) => catalog.pcByCode.get(c)).filter(Boolean);
  const explore = !need.pc && need.intent === 'explore';
  const area = areaPack(catalog, need.qc) || 'Area: general household help';
  const facts = explore ? '' : (await Promise.all(pcs.map(async (pc) => {
    const sheet = factSheet(pc, catalog, env.enabledIds, env.providersByCat[pc.id] || []);
    // What a shop sells and for how much is a fact about it
    const shops = mechanismOf(catalog, pc).behaviour === 'shop_delivery' ? (await menusFor(env, pc.code)).filter((s) => s.items.length) : [];
    return shops.length ? `${sheet}\nPartner shops here:\n${shopsText(shops)}` : sheet;
  }))).join('\n\n');
  const holds = inside ? holding(env, need) : '';
  if (!inside) { need.stage = 'informing'; need.question = null; }

  let raw = null;
  if (env.useAI) {
    raw = await respond(env, need, 'info', infoPrompt({ ctx: env.ctx, society: env.society, area, facts, explore, need: need.summary, unsure: pcs.length > 1, holds,
      kinds: explore ? kindsOfHelp(catalog, need.qc) : '' }));
    if (raw?.topic_shift === true && again) return { movedOn: true };
    if (raw?.intent === 'do' && again && !onlyAsks(env.text)) {
      // "ok book it", or "can it be 5 pm?" while booking: the same turn goes on with the booking, and keeps what was said
      need.intent = 'do';
      if (inside) need.said = withWords(need.said, env.text);
      if (!need.pc) return place(env, state, need, { noShift: true });
      return booking(env, state, need, { noShift: true, before: inside ? before : null });
    }
    if (raw) alsoNeeds(env, state, need, raw.also);
  }
  const price = pcs.map((p) => p.pricing_policy || p.rate_rules).filter(Boolean)[0];
  const known = price ? `${shortName(pcs[0].name)}: ${price.replace(/\.?$/, '.')} The Habrio Assistant confirms the exact price.` : 'Let me have the Habrio Assistant confirm that for you.';
  let reply = text(raw?.reply, 1200);
  if (reply) {
    const g = groundPrices(withoutClaims(reply), `${area}\n${facts}\n${holds}\n${env.ctx.about_habrio || ''}\n${env.text}\n${need.said.join(' ')}`);
    if (g.ungrounded.length) env.trace.push({ stage: 'rules', note: `took out prices Habrio does not know: ${g.ungrounded.join(', ')}` });
    reply = g.reply || (g.ungrounded.length ? 'The Habrio Assistant will confirm the exact price before anything is booked.' : '');
  }

  if (explore) {
    need.explores += 1;
    const chips = cleanSuggestions(raw?.chips, { validPc: (c) => catalog.pcByCode.has(c) }).filter((c) => c.pc);
    if (need.explores > MAX_EXPLORE) return [offerCustom(env, need, 'This sounds like something to plan together. A Habrio Assistant can take it from here with you.', 'explored_enough')];
    const options = chips.length ? chips : need.candidates.slice(0, 4).map((c) => ({ label: shortName(catalog.pcByCode.get(c.pc).name), kind: 'say', pc: c.pc }));
    need.question = { kind: 'explore', options: options.map(({ label, pc }) => ({ label, pc })) };
    return [message(env, need, { outcome: 'follow_up', phase: 'explore', reply: endWithQuestion(reply || `Happy to help with that: ${listWords(options.map((o) => o.label.toLowerCase()))}.`, /\?/.test(reply) ? null : 'What would you like help with?'),
      suggestions: options.length >= 2 ? options : [], pending: { kind: 'explore', qc: need.qc, candidates: options.map((o) => o.pc) } }, { path: 'info', proposal: 'answer', step: 'answer', reason: 'exploring' })];
  }

  const body = withoutQuestions(reply) || reply || known;
  if (inside) return [besides(env, need, body, raw?.proposal)];
  const pc = need.pc ? catalog.pcByCode.get(need.pc) : null;
  const policy = pc ? policyFor(outcomeFor(catalog, pc, env.enabledIds).offered ? mechanismOf(catalog, pc) : customMechanism(catalog)) : null;
  const offer = !quiet && policy?.soft_offer && need.soft_offers < 1 && !justAsking(env.text) ? policy.soft_offer : '';
  if (offer) { need.soft_offers += 1; need.offer = { kind: 'soft' }; }
  return [message(env, need, { outcome: 'chat', phase: 'info', reply: offer ? `${body} ${offer}` : body, pending: offer ? { kind: 'offer' } : null,
    // Booking is always one tap away, and never more than that: an answer does not push a card
    suggestions: !quiet && policy?.now_label && !justAsking(env.text) ? [go(policy.now_label)] : [] },
    { path: 'info', proposal: 'answer', step: 'answer', reason: raw?.reply ? 'info_question' : 'facts_only' })];
}

/** What the booking holds now, for a question about it: "is that for two hours?" */
function holding(env, need) {
  const pc = env.catalog.pcByCode.get(need.pc);
  const fields = cardOf(env.catalog, pc, env.catalog.mechByCode.get(need.mechanism));
  const values = { ...need.slots, ...(need.shown?.card || {}) };
  const carts = Object.values(need.carts || {}).map((c) => `cart from ${c.shop.name}: ${c.lines.map((l) => `${l.qty} x ${l.name} ₹${l.price}`).join(', ')}, total ₹${c.total}`);
  return [...fields.filter((f) => f.type !== 'photo' && !isEmpty(values[f.key])).map((f) => `${nameOf(f)}: ${readable(f, values[f.key])}`), ...carts].join('; ') || 'nothing yet';
}

/** An answer in the middle of a booking. The booking is not touched, and Book now leads (back) to its card. */
function besides(env, need, reply, proposal = 'answer') {
  const policy = policyFor(env.catalog.mechByCode.get(need.mechanism) || mechanismOf(env.catalog, env.catalog.pcByCode.get(need.pc)));
  return message(env, need, { outcome: 'chat', phase: 'info', reply, pending: need.offer ? { kind: 'offer' } : null, suggestions: policy.now_label ? [go(policy.now_label)] : [] },
    { path: 'info', intent: 'know', proposal: proposal || 'answer', step: 'answer', reason: 'asked_while_booking' });
}

const TO_THE_VISIT = 'Let them check it on the visit';
/** What is wrong, which the provider can also find out; how many rooms or which meals, only the resident knows. */
const isFault = (f) => ['problem', 'issue'].includes(f?.key);
const NOT_KNOWN = 'Not sure what is wrong, to be checked on the visit';

/**
 * "I'm still not clear about my problem": help them work it out, with one easy thing to look for. Nothing goes on the
 * card; what they answer does. When it stays unclear, the provider finds out on the visit.
 */
function workOut(c) {
  const { env, need, m, fields, raw } = c;
  const missing = missingIn(fields, need.slots, { photos: need.photos, level: 'necessary' });
  const asked = Array.isArray(raw.question?.fields) ? raw.question.fields : [];
  const f = fields.find((x) => asked.includes(x.key) && x.type !== 'photo') || missing.find(isDescription) || missing[0] || fields.find(isDescription);
  need.unsure = (need.unsure || 0) + 1;
  const last = need.question?.text;
  const mine = text(raw.question?.text, 240);
  const question = isFault(f) && need.unsure > 2 ? '' : mine && mine !== last ? mine : isFault(f) ? 'What do you see or hear, and where?' : f ? questionFor(f) : 'What would you like it to be?';
  const say = helpful(c, raw) || (isFault(f) ? 'No problem, let us work it out. A photo helps too.' : 'No problem, let us work it out.');
  const usual = f?.key === 'time_window' ? timesFor(f.options, need.slots.preferred_date).map(shortName) : f?.key === 'preferred_date' ? ['Today', 'Tomorrow'] : f?.options || [];
  const chips = question ? [cleanSuggestions(raw.question?.chips, { max: 3 }), cleanSuggestions(usual, { max: 4 })].find((x) => x.length) || [] : [];
  if (need.stage !== 'card_shown') need.stage = 'collecting';
  Object.assign(need, { intent: 'do', offer: null, question: { kind: 'detail', fields: f ? [f.key] : [], text: question } });
  return message(env, need, {
    outcome: 'follow_up', phase: 'details', reply: question ? `${say} ${question}` : `${say} If it is still not clear, that is fine: it can be found out on the visit.`,
    suggestions: [...chips, ...(isFault(f) ? [{ label: TO_THE_VISIT, kind: 'say' }] : []), ...(m.policy.now_label ? [go(m.policy.now_label)] : [])],
    ask_photo: isFault(f) || raw.ask_photo === true, input_hint: text(raw.input_hint, 80) || null, pending: { kind: 'detail', fields: f ? [f.key] : [] }, missing: missing.map((x) => x.key),
  }, { path: 'info', intent: 'know', proposal: 'answer', step: 'answer', reason: 'working_it_out' });
}

/** The kinds of help an occasion can lead to: its own area, and the areas that often go with it. */
function kindsOfHelp(catalog, qc) {
  const near = { QC19: ['QC06', 'QC08', 'QC10'], QC20: ['QC04', 'QC22', 'QC26'], QC13: ['QC11', 'QC01'] }[qc] || [];
  const areas = qc ? [qc, ...near] : catalog.qcs.map((q) => q.code);
  return catalog.pcs.filter((p) => areas.includes(p.qc_code) && mechanismOf(catalog, p).behaviour !== 'emergency').slice(0, 40).map((p) => `${p.code} | ${p.name}`).join('\n');
}

// ---------------------------------------------------------------------------------------------------
// The Booking path: collect what is necessary, then open the card
// ---------------------------------------------------------------------------------------------------

/** How this need gets done: its provider's mechanism, or a custom request when the resident wants that or it is not offered here. */
async function mechanismFor(env, need, pc) {
  const { catalog } = env;
  const custom = customMechanism(catalog);
  const { offered, mech: own } = outcomeFor(catalog, pc, env.enabledIds);
  let mech = !offered || (need.mechanism === custom.code && own.code !== custom.code) ? custom : own;
  // What the mechanism needs is not there (the admin said where to go instead)
  const policy = policyFor(mech);
  const back = policy.fallback_mechanism && catalog.mechByCode.get(policy.fallback_mechanism);
  if (back?.active && back.code !== mech.code) {
    const there = policy.supply_check === 'providers' ? (env.providersByCat[pc.id] || []).length
      : policy.supply_check === 'shops' ? (await menusFor(env, pc.code)).length : policy.supply_check === 'places' ? env.places.length : 1;
    if (!there) {
      env.trace.push({ stage: 'rules', note: `no ${policy.supply_check} here for ${pc.code}: ${back.name} instead` });
      mech = back;
    }
  }
  need.mechanism = mech.code;
  return { mech, offered, switched: mech.code !== own.code, behaviour: mech.behaviour, policy: policyFor(mech) };
}

async function booking(env, state, need, { again = false, goAhead = false, noShift = false, planned = false, quiet = false, before = null, elsewhere = false } = {}) {
  const { catalog } = env;
  const pc = catalog.pcByCode.get(need.pc);
  if (!pc) return [offerCustom(env, need, 'A Habrio Assistant can sort this out for you.', 'provider_gone')];
  const m = await mechanismFor(env, need, pc);
  // The one card of this booking: what its mechanism always needs, and this category's own details
  const fields = cardOf(catalog, pc, m.mech);
  // Going to a place, or having it done for them from there: there is nothing to ask about where
  if (m.behaviour === 'custom_request' && need.places?.length && isEmpty(need.slots.where)) need.slots.where = need.places[0].name;

  const typed = env.tap ? '' : env.text;
  if (!planned && asksToBook(typed)) need.go = true;
  // "Book now" typed is the same as the button, and says nothing about how soon
  const own = typed.replace(/\b(book|order|arrange|send)( (it|this|the request|request))? now\b/gi, '').replace(/^[\s.,!]+$/, '');
  if (need.go && typed && !saysMoreThanYes(typed) && asksToBook(typed)) goAhead = true;
  const c = { env, state, need, pc, m, fields, own, again, goAhead, planned, quiet, before };
  if (m.behaviour === 'self_serve') await withPlaceItems(env);
  if (m.behaviour === 'shop_delivery') {
    c.shops = await basketShops(env, need.basket?.length ? need.basket : [pc.code]);
  }

  // "Book now": everything said so far has been read, so the card opens without another AI call
  let raw = goAhead && need.extracted ? { say: '', slots: {}, tapped: true } : null;
  if (!raw && env.useAI) raw = await askBooking(c);
  if (raw?.reading === 'other' && again && !noShift && !env.tap) return { movedOn: true, dropped: raw.dropped === true };
  // The same without the AI: it names someone else who does something else
  if (!raw && again && elsewhere) return { movedOn: true };
  if (!raw) raw = { slots: plainWords(need, pc, fields, own), fallback: true };
  c.reading = readingOf(raw, env, pc);
  env.trace.push({ stage: 'reading', note: c.reading });
  // A question after all, or they do not know: answer or help, and put the booking back as it was
  if (before && !env.photos.length && !asksToBook(typed) && !['provider_known', 'new'].includes(before.stage)) {
    if (c.reading === 'unsure' && m.behaviour !== 'shop_delivery') {
      Object.assign(need, structuredClone(before));
      return [workOut({ ...c, raw })];
    }
    const reply = c.reading === 'question' && !raw.fallback && !saysWhen(typed) && helpful(c, raw);
    if (reply) {
      Object.assign(need, structuredClone(before));
      return [besides(env, need, reply, raw.proposal)];
    }
  }
  // Read without the AI because it failed: it reads the chat again at the next step, also at "Book now"
  need.extracted = !raw.fallback || !env.useAI;
  return settle(c, raw);
}

const READINGS = ['detail', 'question', 'unsure', 'go_ahead', 'other'];
/** What the message does for this booking: the AI's reading, or plain rules without it. */
function readingOf(raw, env, pc) {
  if (raw.tapped || env.tap) return 'go_ahead';
  const said = env.text;
  if (isUnsure(said, pc) && !env.photos.length && raw.reading !== 'question') return 'unsure';
  if (!raw.fallback) return READINGS.includes(raw.reading) && raw.reading !== 'other' ? raw.reading : 'detail';
  return isQuestion(said) && !tells(said) ? 'question' : isYes(said) ? 'go_ahead' : 'detail';
}

/** Without the AI: the parts of what they said that are about the job, added to what the card already has. */
function plainWords(need, pc, fields, own) {
  const said = need.said.filter((x) => !onlyAsks(x) && !isYes(x) && !isThanks(x) && !isUnsure(x, pc));
  const read = keywordCard(said.join('. '), fields);
  // The latest word counts: "in the evening instead"
  const latest = keywordCard(own, fields);
  for (const k of WHEN) if (!isEmpty(latest[k])) read[k] = latest[k]; else if (!isEmpty(need.slots[k])) delete read[k];
  const job = (x) => x.split(/(?<=[.!?;,])\s+/).map((p) => p.replace(/[.!?;,]+$/, '').trim()).filter((p) => p && !isUnsure(p, pc) && (saysMoreThan(p, pc) || isServicing({ key: 'issue' }, p))).join(', ');
  const about = [...new Set(said.map(job).filter(Boolean))];
  const now = job(own);
  for (const f of fields.filter((x) => isDescription(x) && x.type !== 'items' && !isEmpty(read[x.key]))) {
    const had = need.slots[f.key];
    read[f.key] = isEmpty(had) ? about.join('. ') : now && about.includes(now) && !String(had).includes(now) ? `${had}. ${now}` : had;
  }
  return read;
}

async function askBooking({ env, state, need, pc, m, fields, shops, planned }) {
  const { catalog } = env;
  const preset = cardDefaults(need.slots, fields, { urgent: need.urgent });
  const supply = m.behaviour === 'shop_delivery' ? `## Partner shops, with their menus\n${shopsText(shops)}`
    : m.behaviour === 'self_serve' ? `## Places nearby (Habrio's own list)\n${placesText(env.places)}`
      : m.behaviour === 'custom_request' ? `## Pricing guide for the service charge\n${customMechanism(catalog).pricing_guide || '(none)'}` : '';
  const others = waiting(state).filter((n) => n !== need).map((n) => n.summary).join('; ');
  const asked = Object.keys(need.asked.fields).map((k) => fields.find((f) => f.key === k)?.label || k).join(', ');
  const raw = await respond(env, need, 'booking', bookingPrompt({
    ctx: env.ctx, society: env.society, area: areaPack(catalog, need.qc || pc.qc_code), facts: factSheet(pc, catalog, env.enabledIds, env.providersByCat[pc.id] || []),
    need: need.summary, go: need.go, behaviour: m.behaviour, policy: m.policy, mechRule: m.mech.ai_guidance, supply, stage: need.stage, asked, unsure: need.unsure, others: planned ? '' : others, cards: otherCards(state, need).map((n) => `${providerName(env, n)} (${n.summary})`).join('; '),
    fields: detailsText(fields, need.slots, preset),
    note: [m.switched && m.behaviour === 'custom_request' ? 'A Habrio Assistant does this for them instead of the usual way.' : '', need.carts && Object.keys(need.carts).length ? `Carts already shown: ${Object.values(need.carts).map((x) => `shop_id ${x.shop.id}: ${x.lines.map((l) => `[${l.id}] x${l.qty}`).join(', ')}`).join('; ')}` : ''].filter(Boolean).join(' '),
  }));
  // Something else altogether is read on its own, as a new need
  if (raw && raw.reading !== 'other') alsoNeeds(env, state, need, raw.also);
  return raw;
}

/** What the AI wants to say, with no price Habrio does not know and no claim that it is done. */
function helpful({ env, need, pc, m, shops }, raw) {
  const facts = `${areaPack(env.catalog, need.qc || pc.qc_code)}\n${factSheet(pc, env.catalog, env.enabledIds, env.providersByCat[pc.id] || [])}\n${shopsText(shops || [])}\n${m.behaviour === 'self_serve' ? placesText(env.places) : ''}\n${m.behaviour === 'custom_request' ? m.mech.pricing_guide || '' : ''}\n${need.said.join(' ')}\n${env.text}`;
  const g = groundPrices(withoutClaims(withoutQuestions(text(raw.say, 900))), facts);
  if (g.ungrounded.length) env.trace.push({ stage: 'rules', note: `took out prices Habrio does not know: ${g.ungrounded.join(', ')}` });
  return cardText(g.reply) ? '' : g.reply;
}

const WHEN = ['preferred_date', 'time_window'];
/** A necessary detail in the resident's own words (what is wrong, what to do), not a fact to pick (how many hours, which size). */
const isDescription = (f) => f.level === 'necessary' && f.key !== 'where' && (f.key === 'tasks' || (['text', 'textarea', 'items'].includes(f.type) && !f.options));

/** The AI's reading becomes details on the card; then the rules decide what happens. */
async function settle(c, raw) {
  const { env, state, need, pc, m, fields, own, reading } = c;
  const { catalog } = env;
  const before = { ...need.slots };
  const photos = [...new Set([...need.photos, ...env.photos])];
  const has = (k) => fields.some((f) => f.key === k);

  // What was said goes on the card: what the AI read, then a short answer to the one thing just asked
  const read = cleanCard(raw.slots || {}, fields);
  // Only what the resident said about the job counts. Not what Habrio told them the provider does, and not a guess.
  const told = need.said.some((x) => saysMoreThan(x, pc) || isServicing({ key: 'issue' }, x)) || photos.length > 0 || need.items.length > 0 || (need.question?.kind === 'detail' && isYes(own));
  for (const f of fields) {
    // The tasks are what has to be done: "need a maid" is not one of them
    if (f.key === 'tasks' && f.type === 'items' && !isEmpty(read.tasks)) read.tasks = cleanJobs(read.tasks, pc);
    // "Not sure" is not an answer
    if (['text', 'textarea', 'items'].includes(f.type) && !isEmpty(read[f.key]) && [].concat(read[f.key]).every((x) => isUnsure(x, pc))) delete read[f.key];
    // "Needs a plumber" is not a problem: leave it open, so the plumber is not sent unprepared
    if (isDescription(f) && !isEmpty(read[f.key]) && (!told || (f.key !== 'tasks' && !saysMoreThan(read[f.key], pc) && !isServicing(f, read[f.key])))) delete read[f.key];
    // A day or time nobody mentioned is the AI's guess: it neither fills the card nor changes what was picked on it
    if (WHEN.includes(f.key) && !isEmpty(read[f.key]) && !env.photos.length && !saysWhen(isEmpty(need.slots[f.key]) ? `${need.said.join(' ')} ${need.summary} ${need.when || ''} ${own}` : own)) delete read[f.key];
  }
  if (read.preferred_date < todayIST()) delete read.preferred_date;
  need.slots = { ...need.slots, ...read };
  if (need.question?.kind === 'detail' && own && !own.includes('?') && reading === 'detail') {
    const [only, ...more] = need.question.fields;
    if (raw.fallback && only === 'tasks' && !more.length) { if (isEmpty(need.slots.tasks) && cleanJobs(own, pc).length) need.slots.tasks = cleanJobs(own, pc); }
    else need.slots = assignPending(need.slots, fields, need.question.fields, own, { exact: !raw.fallback });
  }
  const fault = fields.find(isFault);
  if (fault && leavesToVisit(own) && (isEmpty(need.slots[fault.key]) || raw.fallback)) need.slots[fault.key] = before[fault.key] || NOT_KNOWN;
  const hours = own.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six)\s*(?:hours?|hrs?|ghante)\b(?! (ago|back))/i);
  if (hours && !/\b(in|within|after) (about )?$/i.test(own.slice(0, hours.index)) && has('hours_needed') && isEmpty(need.slots.hours_needed)) need.slots.hours_needed = hours[0];
  // The AI wants to know more about it ("what is wrong with the toilet?"): not taken as answered, until they go ahead
  const open = need.go ? [] : (Array.isArray(raw.question?.fields) ? raw.question.fields : []);
  describe(need, fields.filter((f) => !open.includes(f.key)), pc, raw.fallback);
  // "Tomorrow morning" must never get lost: plain words for a time to come are read by rule as well
  const day = has('preferred_date') && dayIn(own);
  const { time_window: part } = own ? keywordCard(own, fields) : {};
  if (day && isEmpty(need.slots.preferred_date)) need.slots.preferred_date = day;
  if (part && isEmpty(need.slots.time_window) && (day || raw.fallback)) need.slots.time_window = part;
  if (m.behaviour === 'shop_delivery' && need.items.length && isEmpty(need.slots.items)) need.slots.items = need.items;
  need.urgent = need.urgent || (raw.urgency === 'urgent' && Boolean(own || env.photos.length || c.planned)) || looksUrgent(own);
  // A time goes with its day: "evening" is no use for today once the evening is over
  const late = need.slots.time_window;
  need.slots = settleTime(fields, need.slots);
  const passed = late && isEmpty(need.slots.time_window) && late !== before.time_window ? `${shortName(late)} is already over for today.` : '';
  if (told && saysMoreThan(raw.title, pc)) need.title = text(raw.title, 80);
  // Only a service this provider really lists
  if (told && (catalog.subsByPc.get(pc.id) || []).some((s) => s.name === raw.service)) need.service = raw.service;
  const card = cardDefaults(cleanCard(need.slots, fields), fields, { urgent: need.urgent });

  // What the resident reads: useful words first
  const asks = reading === 'question' || onlyAsks(own);
  let say = [helpful(c, raw), passed].filter(Boolean).join(' ');
  // "How much will it cost?" always gets the price Habrio has
  if (!raw.fallback && pc.pricing_policy && /\b(how much|price|cost|charges?|rates?|kitna|kitne)\b/i.test(own) && !/\d/.test(say)) say = `${pc.pricing_policy.replace(/\.?\s*$/, '.')} ${say}`.trim();
  need.lead_in = withoutClaims(withoutQuestions(text(raw.lead_in, 240))) || need.lead_in || '';
  if (m.behaviour === 'custom_request' && !raw.tapped) {
    const changed = JSON.stringify(before) !== JSON.stringify(need.slots) || reading === 'detail';
    if (!need.custom_brief || changed) need.custom_brief = text(raw.custom_brief, 1500) || need.custom_brief || null;
    need.price = cleanPrice(raw.price) || need.price || null;
  }
  if (has('what') && !isEmpty(card.what)) card.what = need.custom_brief || card.what;
  if (raw.proposal) env.trace.push({ stage: 'booking', ok: true, proposal: raw.proposal, slots: read });
  c = { ...c, raw, say, card, asks, photos, changed: JSON.stringify(before) !== JSON.stringify(need.slots) };

  if (m.behaviour === 'custom_request' && raw.feasible === false) {
    need.stage = 'closed';
    state.active = null;
    env.trace.push({ stage: 'rules', note: `not something an Assistant can do: ${text(raw.infeasible_reason, 160) || 'no reason given'}` });
    return [message(env, need, { outcome: 'chat', phase: 'chat', reply: say || 'That is not something a Habrio Assistant can do, I am afraid. Tell me if there is anything else I can help with at home.', not_feasible: { reason: text(raw.infeasible_reason, 300) || null } },
      { path: 'booking', proposal: 'answer', step: 'answer', reason: 'not_feasible' })];
  }
  if (m.behaviour === 'self_serve') return places(c);
  if (m.behaviour === 'shop_delivery') return carts(c) || stores(c) || openCard(c);
  return openCard(c);
}

/** "AC service", "RO service due": nothing is wrong, and that is the whole job. */
const isServicing = (f, words) => f.key === 'issue' && /\bservic(e|ing)\b/i.test(String(words)) && !/\b(provider|available|offer)\b/i.test(String(words));

/**
 * The necessary description, when the AI left it out: the short name of the need, if it says anything. The resident's own
 * messages are only copied without the AI, and never what they only asked about or do not know.
 */
function describe(need, fields, pc, fallback) {
  const said = fallback ? need.said.filter((x) => !onlyAsks(x) && !isUnsure(x, pc)) : [];
  const summary = need.asked_only ? '' : need.summary;
  for (const f of fields) {
    if (f.level !== 'necessary' || !['problem', 'issue', 'need', 'scope', 'what', 'job_type', 'tasks'].includes(f.key) || !isEmpty(need.slots[f.key])) continue;
    if (f.key === 'tasks' && f.type === 'items') {
      const jobs = jobsIn(said, pc);
      const list = jobs.length ? jobs : jobsIn(summary, pc);
      if (list.length) need.slots.tasks = list;
      continue;
    }
    const words = [summary, ...said].find((s) => s && saysMoreThan(s, pc));
    if (words) need.slots[f.key] = f.type === 'items' ? [text(words, 200)] : text(words, 300);
    else if ([summary, ...said].some((x) => isServicing(f, x))) need.slots[f.key] = 'Regular service';
  }
}

/** Places nearby: they are the answer, shown at once. An Assistant doing it instead is one chip away. */
const FINDING = /\b(where|which|any good|nearest|closest|near ?(by|me|here)|kahan|kidhar|recommend|suggest)\b/i;
async function places(c) {
  const { env, state, need, pc, raw, own } = c;
  // A shop or salon that is not in Habrio's list is made up
  const known = `${env.society?.name || ''} ${env.society?.area || ''} ${placesText(env.places)} ${pc.name} ${need.said.join(' ')} ${env.text} Habrio Assistant Rs`.toLowerCase();
  const say = (c.say.match(/(?<=[a-z0-9,;] )[A-Z][\p{L}'&]+/gu) || []).every((w) => known.includes(w.toLowerCase().replace(/'s$/, ''))) ? c.say : '';
  // "Which salon is good?" looks for a place; "can someone get it done?" wants it done for them
  if (raw.wants_assist === true && !c.planned && !FINDING.test(own)) {
    need.mechanism = customMechanism(env.catalog).code;
    env.trace.push({ stage: 'rules', note: 'the resident wants it done for them: custom request' });
    return booking(env, state, need, { noShift: true });
  }
  const ids = (Array.isArray(raw.place_ids) ? raw.place_ids : []).map(Number);
  let found = env.places.filter((p) => ids.includes(p.id));
  if (!found.length && !need.places?.length) found = placesByKeyword(env.places, `${pc.name} ${need.summary}`);
  const shown = found.slice(0, 3);
  const seen = need.places?.map((p) => p.id).join();
  if (seen && (!shown.length || shown.map((p) => p.id).join() === seen)) {
    need.stage = 'informing';
    return [message(env, need, { outcome: 'chat', phase: 'info', reply: say || 'The places are listed above. Tell me if you would rather have a Habrio Assistant do it.', suggestions: [go('Get it done for me', 'assist')] }, { path: 'info', proposal: 'answer', step: 'answer', reason: 'places_shown' })];
  }
  if (!shown.length) {
    env.trace.push({ stage: 'rules', note: 'no place in the database fits' });
    return [offerCustom(env, need, 'I do not have a verified place for that nearby yet, but a Habrio Assistant can get it done for you.', 'no_place', pc.code)];
  }
  need.places = shown.map((p) => ({ id: p.id, name: p.name }));
  need.stage = 'informing';
  const intro = shown.length === 1 ? `${shown[0].name} is close by${shown[0].timings ? ` (open ${shown[0].timings})` : ''}.` : 'These places close by should have it.';
  return [message(env, need, { outcome: 'self_service', phase: 'done', places: shown, suggestions: [go('Get it done for me', 'assist')], reply: say || intro },
    { path: onlyAsks(own) ? 'info' : 'booking', proposal: 'answer', step: 'show_now', reason: 'shows_at_once' })];
}

/** A cart for each shop whose menu has what they named. Null: no cart, so the stores are shown or it goes on as a list. */
function carts(c) {
  const { env, need, pc, raw, say, shops, m } = c;
  const list = cartsFrom(raw, shops);
  if (!list.length) return null;
  const changed = list.filter((x) => !sameCartLines(x, need.carts?.[x.shop.id]));
  need.carts = { ...(need.carts || {}), ...Object.fromEntries(list.map((x) => [x.shop.id, x])) };
  need.stage = 'card_shown';
  need.question = null;
  env.trace.push({ stage: 'rules', note: `carts: ${list.map((x) => `${x.lines.length} item(s) from ${x.shop.name}`).join(', ')}${changed.length < list.length ? ` (${list.length - changed.length} unchanged)` : ''}` });
  if (!changed.length) return [message(env, need, { outcome: 'chat', phase: 'chat', reply: say || 'Your cart is above as it was: review it and order when you are ready.' }, { path: 'booking', proposal: raw.proposal, step: 'answer', reason: 'card_shown' })];
  const lead = say || (changed.length > 1 ? `That is ${changed.length} shops, so ${changed.length} carts. Review each one and order when you are ready.` : `I found these at ${changed[0].shop.name}. Check the cart and order when you are ready.`);
  const route = routeOf(env, need, pc);
  const base = baseResult(env, { route, pc });
  return changed.map((x, i) => stamp(env, need, cartOutcome(env, { cart: x, r: base, route, reply: i === 0 ? lead : '' }),
    i === changed.length - 1 ? { path: 'booking', proposal: raw.proposal, step: 'show_now', reason: 'cart_ready', mech: m.mech.code } : null));
}

/** "I want to order groceries": nothing named yet, so the stores and their menus are the answer. An empty order form helps nobody. */
function stores(c) {
  const { env, need, pc, m, fields, card, raw, say, shops, photos, asks } = c;
  const list = fields.find((f) => f.key === 'items');
  if (!list || need.shown || photos.length || !isEmpty(card.items) || !shops.some((s) => s.pc_code === pc.code && s.items.length)) return null;
  const ask = `Open a store below and add what you need, or type your list here. A photo of ${/prescription/i.test(list.label) ? 'the prescription' : 'the list'} works too.`;
  need.asked.total += 1;
  need.asked.fields.items = (need.asked.fields.items || 0) + 1;
  Object.assign(need, { stage: 'collecting', offer: null, question: { kind: 'detail', fields: ['items'], text: ask } });
  return [message(env, need, { outcome: 'follow_up', phase: 'details', reply: `${say ? `${say} ` : ''}${ask}`, card, show_shops: true, ask_photo: true, input_hint: listPrompt(list).hint, pending: { kind: 'detail', fields: ['items'] }, missing: ['items'], photos },
    { path: asks ? 'info' : 'booking', proposal: raw.proposal, step: asks ? 'answer' : 'ask_details', reason: 'stores_shown', mech: m.mech.code })];
}

/** The resident asked to book: open the card. Until then: help, ask for what is necessary in one message, and offer to book. */
function openCard(c) {
  const { env, need, pc, m, fields, card, raw, say, own, photos, shops, goAhead, reading } = c;
  const custom = m.behaviour === 'custom_request';
  const outcome = custom ? 'custom' : 'service';
  const { policy } = m;
  const needed = missingIn(fields, card, { photos });
  const names = needed.map(nameOf);

  // The card is on screen: an answer, or the card again with what changed
  if (need.shown?.outcome === outcome) {
    const { what: plan, ...now } = card;
    const { what: was, ...then } = need.shown.card;
    c.same = sameCard(now, then) && !(custom && reading === 'detail' && plan !== was);
    // Nothing new and no wish to go on: just an answer. "Ok, book it" brings the card back in front of them
    if (c.same && !goAhead && !asksToBook(own) && (c.asks || !(isYes(own) || saysGoAhead(own)))) {
      const ready = names.length ? `That is noted. Still needed: ${lower(names).join(', ')}.` : 'That is noted, and everything is filled in.';
      return [message(env, need, { outcome: 'chat', phase: 'chat', note: 'card unchanged', reply: say || ready, suggestions: policy.now_label ? [go(policy.now_label)] : [] },
        { path: c.asks ? 'info' : 'booking', proposal: raw.proposal, step: 'answer', reason: 'card_shown' })];
    }
  }
  if (reading === 'unsure' && !need.go && m.behaviour !== 'shop_delivery') return [workOut(c)];

  const d = decide({ card: fields, slots: card, photos, asked: need.asked, max: policy.max_questions, goAhead: goAhead || need.go === true || Boolean(need.shown) });
  if (d.step !== 'open_card') return [d.step === 'ask_details' && !c.asks ? ask(c, d) : offerToBook(c, d)];

  const route = routeOf(env, need, pc);
  const r = baseResult(env, { route, pc, card, urgency: need.urgent ? 'urgent' : 'normal', title: need.title, service: need.service });
  const price = custom ? need.price || null : null;
  const words = need.said.filter((s) => !onlyAsks(s) && !isYes(s));
  if (custom) {
    need.custom_brief ||= briefFrom(words.length ? words : [need.summary], card, fields) || 'See photos';
    if (fields.some((f) => f.key === 'what') && !isEmpty(card.what)) r.card = { ...card, what: need.custom_brief };
  }
  const steps = String(policy.handover_template || '').split('\n').map((l) => l.trim().replace(/\{provider\}/g, shortName(pc.name))).filter(Boolean);
  const handover = cleanHandover({ summary: need.title || (need.asked_only ? r.title : need.summary), ...(steps.length ? { next_actions: steps } : {}) },
    need.said, { title: r.title, card, fields, pc, route: { ...route, behaviour: m.behaviour }, price });
  const first = !need.shown;
  Object.assign(need, { stage: 'card_shown', shown: { outcome, card: r.card }, question: null, intent: 'do', offer: null });
  const lead = c.same ? (names.length ? `Here it is. Still needed: ${lower(names).join(', ')}.` : `Here it is, all filled in. "${policy.confirm_label || 'Confirm'}" sends it.`) : (names.length ? (first ? needsText(m.behaviour, names) : `${say ? '' : 'I have updated it. '}Still needed: ${lower(names).join(', ')}.`)
    : first ? (!cardClaims(need.lead_in) && need.lead_in) || policy.card_lead_in : say ? '' : 'I have updated it.');
  return [message(env, need, {
    ...r, outcome, phase: 'done', reply: say ? `${say}${names.length > 1 && first ? '\n' : ' '}${lead}`.trim() : lead,
    missing: needed.map((f) => f.key), confirm_label: policy.confirm_label || null, handover, photos,
    ...(custom ? { custom_brief: need.custom_brief, price } : {}),
    ...(m.behaviour === 'shop_delivery' ? { shop: shopFor((shops || []).filter((s) => s.pc_code === pc.code)) } : {}),
    ...(m.switched ? { mechanism: mechanismInfo(m.mech) } : {}),
  }, { path: 'booking', proposal: raw.proposal, step: 'open_card', reason: first ? d.reason : c.same ? 'card_reopened' : 'card_updated' })];
}

const lower = (names) => names.map((n) => (/^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n));
const TO_CONFIRM = { live_booking: 'To confirm this booking', provider_request: 'To send this request', shop_delivery: 'To place this order', custom_request: 'To send this request' };
/** Everything the booking still needs, in one message. */
const needsText = (behaviour, names) => (names.length === 1 ? `${TO_CONFIRM[behaviour] || 'To confirm this'} I need one more thing: ${lower(names)[0]}. Tell me here, or fill it in on the card.`
  : `${TO_CONFIRM[behaviour] || 'To confirm this'} I need:\n${names.map((n) => `• ${n}`).join('\n')}\nTell me here, or fill them in on the card.`);

/** Ask for what is necessary: one thing as a question, several things together in one message. The card stays closed. */
function ask(c, d) {
  const { env, need, m, card, raw, say } = c;
  const { policy } = m;
  const keys = d.missing.map((f) => f.key);
  const list = keys.length > 1;
  const [f] = d.missing;
  // One thing missing: the AI's question is used when it asks for that; anything else it wanted to know is not asked
  const mine = !list && raw.question && text(raw.question.text, 240);
  const use = Boolean(mine) && (Array.isArray(raw.question?.fields) ? raw.question.fields : []).includes(f.key) && mine !== need.question?.text;
  if (mine && !use) env.trace.push({ stage: 'rules', note: `the AI asked for something that is not necessary ("${mine}"): asking for ${f.key} instead` });
  const again = need.question?.list && list;
  const names = d.missing.map(nameOf);
  const how = policy.now_label ? `Tell me here, or choose "${policy.now_label}" and fill them in on the card.` : 'Tell me here in one message.';
  const question = list ? (again ? `I still need: ${lower(names).join(', ')}.` : `To arrange this I need to know:\n${names.map((n) => `• ${n}`).join('\n')}\n${how}`) : use ? mine : questionFor(f);
  // The times that are left on the day they chose; a day itself is today or tomorrow, or typed
  const options = f.key === 'time_window' ? timesFor(f.options, card.preferred_date).map(shortName) : f.key === 'preferred_date' ? ['Today', 'Tomorrow'] : f.options || [];
  const chips = list ? [] : use && !WHEN.includes(f.key) ? cleanSuggestions(raw.question.chips) : cleanSuggestions(options, { max: 4 });
  need.asked.total += 1;
  for (const k of keys) need.asked.fields[k] = (need.asked.fields[k] || 0) + 1;
  need.stage = 'collecting';
  need.question = { kind: 'detail', fields: keys, text: question, list };
  // Yes to a list of things to fill in means the card; yes to one question is an answer to it
  need.offer = list && policy.now_label ? { kind: 'soft' } : null;
  const items = d.missing.find((x) => x.type === 'items');
  return message(env, need, {
    card, outcome: 'follow_up', phase: 'details', reply: `${say ? `${say}${list && !again ? '\n' : ' '}` : ''}${question}`.trim(),
    suggestions: [...chips, ...(policy.now_label ? [go(policy.now_label)] : [])], input_hint: list ? null : text(raw.input_hint, 80) || (items ? listPrompt(items).hint : null),
    ask_photo: raw.ask_photo === true || Boolean(items && /photo|prescription/i.test(items.label)), pending: { kind: 'detail', fields: keys }, missing: keys, photos: c.photos,
  }, { path: 'booking', proposal: raw.proposal, step: 'ask_details', reason: d.reason });
}

/** Nothing (more) to ask: help, and leave the booking to them. "Want me to book it?" is said once; the button stays. */
function offerToBook(c, d) {
  const { env, need, m, card, raw, say } = c;
  const { policy } = m;
  const missing = lower(d.missing.map(nameOf));
  const offer = need.soft_offers < 1 && policy.soft_offer ? policy.soft_offer : '';
  if (offer) need.soft_offers += 1;
  need.offer = offer ? { kind: 'soft' } : null;
  need.stage = 'collecting';
  if (!c.asks) need.question = null;
  const still = !c.asks && missing.length ? `What is left (${missing.join(', ')}) can be filled in on the card.` : '';
  const noted = say || (c.asks ? 'The Habrio Assistant can confirm that for you.' : c.changed ? 'Got it.' : still ? '' : offer ? 'I can help with that.' : `Whenever you are ready, choose "${policy.now_label}".`);
  return message(env, need, {
    card, outcome: 'follow_up', phase: 'offer', reply: [noted, still, offer].filter(Boolean).join(' '),
    suggestions: policy.now_label ? [go(policy.now_label)] : [], ask_photo: raw.ask_photo === true, pending: { kind: 'offer' }, missing: d.missing.map((f) => f.key), photos: c.photos,
  }, { path: c.asks ? 'info' : 'booking', proposal: raw.proposal, step: c.asks ? 'answer' : 'offer', reason: c.asks ? 'info_question' : d.reason });
}

// ---------------------------------------------------------------------------------------------------
// Other answers
// ---------------------------------------------------------------------------------------------------

function askProvider(env, need, question) {
  need.asked.provider += 1;
  need.question = { kind: 'provider', text: question.text, options: question.options.map(({ label, pc }) => ({ label, pc })) };
  return message(env, need, { outcome: 'follow_up', phase: 'route', reply: question.text, suggestions: question.options.map(({ label, pc }) => ({ label, pc, kind: 'say' })),
    pending: { kind: 'route', candidates: question.options.map((o) => o.pc) } }, { path: 'booking', step: 'ask_provider', reason: 'provider_unclear' });
}

/** "Something is wrong at home": nothing to go on yet, so one easy question. */
function askWhat(env, need) {
  need.asked.provider += 1;
  need.question = { kind: 'what', text: '' };
  return message(env, need, { outcome: 'follow_up', phase: 'explore', ask_photo: true, pending: { kind: 'explore', candidates: [] },
    reply: env.photos.length && !env.text ? 'Thanks for the photo! What would you like done about it: repaired, replaced, or something else?' : 'I can help with that. What do you see or need, in a few words? A photo works too.' }, { path: 'booking', step: 'ask_provider', reason: 'need_unclear' });
}

/** Messages that are not about one need: hello, a question about Habrio, a booking they already have, a person, something else entirely. */
async function aside(env, state, analysis, open) {
  const say = (reply, reason, extra = {}) => chat(env, null, reply, { path: 'gate', step: 'answer', reason }, extra);
  if (analysis.kind === 'emergency') {
    const pc = analysis.needs.flatMap((n) => n.candidates).find((c) => mechanismOf(env.catalog, env.catalog.pcByCode.get(c.pc)).behaviour === 'emergency')?.pc || 'PC103';
    if (env.catalog.pcByCode.has(pc)) { park(state, open); return emergency(env, addNeed(state, newNeed({ summary: text(env.text, 80), pc, said: [env.text], confidence: 0.9 }))); }
  }
  if (analysis.kind === 'greeting' || /^\s*(so )?(what (all )?(can|do) you do|how can you help( me)?|help)\s*\??\s*$/i.test(env.text)) return say(/\b(thanks|thank you|thx|shukriya|dhanyavaad)\b/i.test(env.text) ? 'Happy to help! Tell me whenever you need something for your home.' : GREETING, 'greeting');
  // Fixed words: the AI must not promise anything about a booking it cannot see
  if (analysis.kind === 'status') {
    const booked = Object.values(state.needs).filter((n) => n.stage === 'confirmed' && n.request_id);
    return say('That sounds like it is about a booking you already have. Open it to see where it stands, change it, message the Assistant, or report a problem and the Habrio team will pick it up.', 'status',
      { action: booked.length === 1 ? { label: 'Track this booking', to: `/resident/requests/${booked[0].request_id}` } : { label: 'Open my requests', to: '/resident/requests' } });
  }
  if (analysis.kind === 'human') return person(env, state, open);
  if (analysis.kind === 'out_of_scope') return stamp(env, null, outOfScope(env), { path: 'gate', step: 'answer', reason: 'out_of_scope' });
  // A question about Habrio, or a tip
  let reply = '';
  if (env.useAI) {
    const areas = env.catalog.qcs.filter((q) => q.code !== 'QC28').map((q) => `- ${q.name}: ${q.covers}`).join('\n');
    const raw = await respond(env, null, 'general', generalPrompt({ ctx: env.ctx, society: env.society, areas }));
    reply = groundPrices(withoutClaims(text(raw?.reply, 1500)), `${env.ctx.about_habrio || ''} ${env.text}`).reply;
  }
  return chat(env, null, reply || GREETING, { path: 'info', intent: 'other', step: 'answer', reason: 'about_habrio' });
}

/** A household need nobody in the catalogue does: coming soon, not offered (and where to go instead), or an Assistant could. */
async function gap(env, need) {
  const { catalog } = env;
  const custom = customMechanism(catalog);
  const qc = catalog.qcByCode.get(need.qc) || null;
  let raw = null;
  if (env.useAI) {
    raw = await respond(env, need, 'gap', gapPrompt({ ctx: env.ctx, society: env.society, area: areaPack(catalog, need.qc) || 'Area: anything else for the home', need: need.summary, customRule: `${custom.ai_guidance}\n${env.ctx.custom_request_rules || ''}` }));
  }
  const handling = ['custom', 'coming_soon', 'not_offered'].includes(raw?.handling) ? raw.handling : 'custom';
  const reply = withoutClaims(text(raw?.reply, 900));
  const info = { handling, need: need.summary, alternative: text(raw?.alternative, 200) || null, qc: qc?.code || null, qc_name: qc?.name || null };
  env.trace.push({ stage: 'gap', handling, qc: need.qc });
  if (handling === 'custom') return { ...offerCustom(env, need, withoutQuestions(reply) || 'A Habrio Assistant can arrange this for you.', 'no_provider'), gap: info };
  need.stage = 'closed';
  if (env.state.active === need.id) env.state.active = null;
  return chat(env, need, reply || (handling === 'coming_soon' ? 'Habrio is adding this soon. Until then, a local service or app is your best bet.' : 'That is not something Habrio does, I am afraid. A local service or app will help you better there.'),
    { path: 'info', step: 'answer', reason: handling }, { gap: info });
}

/** An offer to have a Habrio Assistant do it. Nothing is raised until the resident says yes and confirms the card. */
function offerCustom(env, need, reply, reason, pcCode = null) {
  const pc = pcCode || pureCustom(env.catalog)?.code;
  need.offer = { kind: 'custom', pc };
  need.question = null;
  need.ladder = Math.max(need.ladder, 3);
  if (need.stage !== 'card_shown') need.stage = need.qc ? 'area_known' : 'new';
  const out = customOffer(env, { reply: withoutQuestions(reply) || reply, brief: need.summary, pcCode: pc, qc: need.qc });
  return stamp(env, need, { ...out, qc: need.qc }, { path: 'booking', step: 'escalate', reason, ladder: 3 });
}

async function acceptCustom(env, state, need) {
  const { catalog } = env;
  // An offer made by a message that failed half-way has no need of its own yet
  const last = need ? null : [...env.history].reverse().find((x) => x.sender === 'ai' && x.ai_payload)?.ai_payload?.pending;
  const n = need || activeNeed(state) || addNeed(state, newNeed({ summary: text(last?.need, 160) || 'A custom request', qc: last?.qc || null, said: last?.need ? [last.need] : [] }));
  if (!need) n.offer = { kind: 'custom', pc: last?.pc };
  const pc = catalog.pcByCode.has(n.offer?.pc) ? n.offer.pc : pureCustom(catalog)?.code;
  const area = n.qc;
  setProvider(env, n, pc, 0.9);
  Object.assign(n, { qc: area || n.qc, intent: 'do', offer: null, go: true, mechanism: customMechanism(catalog).code });
  env.trace.push({ stage: 'gate', note: 'yes to the custom request', pc });
  return booking(env, state, n);
}

/** They want a person: a request for a Habrio Assistant to get in touch, ready to send. */
function person(env, state, need, reply = 'Of course. Send this and a Habrio Assistant will get in touch with you.', reason = 'wants_person') {
  const l = ladder('wants_person');
  const pc = pureCustom(env.catalog);
  const about = need && need.stage !== 'closed' ? need : null;
  if (about && reason === 'still_lost') about.stage = 'escalated'; else if (about) park(state, about);
  const n = addNeed(state, newNeed({ summary: 'Talk to a Habrio Assistant', said: [env.text], pc: pc?.code || null, qc: pc?.qc_code || null, confidence: 1, mechanism: customMechanism(env.catalog).code, title: 'Talk to a Habrio Assistant' }));
  climb(env, n, l);
  const brief = `Please call the resident: ${reason === 'still_lost' ? 'the chat could not work out what they need' : 'they would like to talk to a person'}.${about ? ` It is about: ${about.summary}.` : ''}`;
  // Nothing to fill in: they call as soon as they can
  const card = cleanCard({ what: brief, where: 'On the phone', preferred_date: todayIST(), time_window: 'As soon as possible' }, cardOf(env.catalog, pc, customMechanism(env.catalog)));
  Object.assign(n, { stage: 'card_shown', custom_brief: brief, shown: { outcome: 'custom', card }, extracted: true, slots: card });
  const route = routeOf(env, n, pc);
  const r = baseResult(env, { route, pc, card, title: n.title });
  return message(env, n, { ...r, outcome: 'custom', phase: 'done', reply, custom_brief: brief, price: null, missing: [], confirm_label: policyFor(customMechanism(env.catalog)).confirm_label,
    handover: cleanHandover({ summary: n.title, next_actions: ['Call the resident'] }, [env.text], { title: n.title, pc, route, price: null }) }, { path: 'gate', step: 'escalate', reason, ladder: 4 });
}

function emergency(env, need) {
  const pc = env.catalog.pcByCode.get(need.pc);
  Object.assign(need, { stage: 'closed', qc: pc.qc_code, intent: 'do', mechanism: pc.mechanism });
  if (env.state.active === need.id) env.state.active = null;
  const out = emergencyOutcome(env, { route: routeOf(env, need, pc), pc });
  return stamp(env, need, out, { path: 'gate', step: 'show_now', reason: 'emergency' });
}

/** Something failed that nothing else caught: an Assistant can look into it. */
export function crashOutcome(env) {
  env.timing ||= { classify: 0, respond: 0, chars: {} };
  env.turns = [];
  env.state ||= { active: null, queue: [], needs: {} };
  const out = customOffer(env, { reply: 'I could not work that out on my own. A Habrio Assistant can look into it for you.', brief: env.text || 'See photos' });
  return stamp(env, null, out, { path: 'gate', step: 'escalate', reason: 'crash', ladder: 3 });
}

// ---------------------------------------------------------------------------------------------------
// Small parts
// ---------------------------------------------------------------------------------------------------

/** One AI call that writes to the resident. Null when it failed: the rules and the facts answer instead (ladder step 1). */
async function respond(env, need, kind, system) {
  const started = Date.now();
  try {
    const photos = (need?.photos || []).filter((p) => !env.photos.includes(p));
    const parts = await messageParts(env, { need, photos });
    const raw = await callGeminiJSON({ system: env.focus ? `${system}\n\n${env.focus}` : system, parts, deadline: env.deadline });
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the answer was empty');
    env.trace.push({ stage: `${kind}-call`, ms: Date.now() - started, chars: system.length });
    return raw;
  } catch (err) {
    env.errors.push(`${kind}: ${err.message}`);
    env.trace.push({ stage: kind, ok: false, note: err.message });
    if (need) climb(env, need, ladder('ai_failed', { step: need.ladder })); else env.ladder = 1;
    return null;
  } finally {
    env.timing.respond = Math.max(env.timing.respond, Date.now() - started);
    env.timing.chars[kind] = system.length;
  }
}

function climb(env, need, l) {
  env.ladder = Math.max(env.ladder, l.step);
  // A failed call is not held against the need: the next message starts fresh
  if (l.step > 1) need.ladder = Math.max(need.ladder, l.step);
  env.trace.push({ stage: 'ladder', step: l.step, action: l.action });
}

function setProvider(env, need, code, confidence) {
  const pc = env.catalog.pcByCode.get(code);
  if (need.pc && need.pc !== code) Object.assign(need, { slots: {}, shown: null, mechanism: null });
  Object.assign(need, { pc: code, qc: pc.qc_code || need.qc, confidence, question: null, stage: 'provider_known' });
  if (!need.candidates.some((c) => c.pc === code)) need.candidates = [{ pc: code, confidence }, ...need.candidates].slice(0, 4);
}

const withWords = (list, words) => (words && list.at(-1) !== words ? [...list, text(words, 600)].slice(-12) : list);
/** What the resident told about this need, in their own words: not what they only asked, and not a tapped button. */
function note(env, need, said) {
  if (!env.tap) need.said = withWords(need.said, tells(said));
  need.photos = [...new Set([...need.photos, ...env.photos])].slice(-6);
}

/** Other needs they mentioned in passing wait their turn. */
function alsoNeeds(env, state, need, also) {
  for (const a of (Array.isArray(also) ? also : []).slice(0, 3)) {
    const summary = text(a?.summary, 100);
    const pc = env.catalog.pcByCode.has(a?.pc) ? a.pc : null;
    if (!summary || pc === need.pc || similarText(summary, `${need.summary} ${env.catalog.pcByCode.get(need.pc)?.name || ''}`)) continue;
    if (Object.values(state.needs).some((n) => n !== need && (similarText(n.summary, summary) || (pc && n.pc === pc && n.stage !== 'closed')))) continue;
    const n = newNeed({ summary, said: [summary], candidates: pc ? [{ pc, confidence: 0.9 }] : [], qc: pc ? env.catalog.pcByCode.get(pc).qc_code : null });
    state.needs[n.id] = n;
    park(state, n);
  }
}

/** What the sorter should know about the conversation: the question just asked, the needs it may go back to, and what is already booked. */
function notesFor(state, open = null) {
  const all = Object.values(state.needs);
  const line = (n) => `- ${n.summary}${n.pc ? ` (${n.pc})` : ''}`;
  const list = all.filter((n) => !['closed', 'confirmed'].includes(n.stage)).slice(-6).map((n) => `- id ${n.id}: ${line(n).slice(2)} [${{ card_shown: n.carts ? 'cart on screen' : 'card on screen', parked: 'waiting' }[n.stage] || 'open'}]`);
  const booked = all.filter((n) => n.stage === 'confirmed').slice(-4).map(line);
  return [list.length && `Needs so far:\n${list.join('\n')}${all.some((n) => n.stage === 'card_shown') ? '\nOne with its card on screen is NOT booked yet. A message that changes it, adds to it or asks about it ("make the plumber come in the evening") is kind "need" with "resume" set to its id, never "status".' : ''}`,
    booked.length && `Already booked, and finished:\n${booked.join('\n')}\nA message that asks about, changes or cancels one of these bookings is kind "status". Asking for the same kind of help again is a new need: never set "resume" to it.`,
    open && `Habrio just asked about need ${open.id}${open.question?.text ? `: "${open.question.text}"` : ' what exactly it is'}. If the new message answers that, set "resume" to it and give the whole need in "summary", with what they said before. "Not sure" answers it too: then name who would most likely do it.`].filter(Boolean).join('\n');
}

const cardClaims = (s) => /\b(is|has been|have) (booked|confirmed|sent|ordered|placed)\b/i.test(s || '');

const routeOf = (env, need, pc) => {
  const route = routeFromPc(env.catalog, pc.code, need.confidence || 0.9, need.asked_only ? '' : need.summary);
  const qc = env.catalog.qcByCode.get(need.qc);
  return qc ? { ...route, qc_code: qc.code, qc_name: qc.name } : route;
};

const chat = (env, need, reply, decision, extra = {}) => (need?.pc
  ? message(env, need, { outcome: 'chat', phase: 'chat', reply, ...extra }, decision)
  : stamp(env, need, { ...chatOutcome(reply), ...extra }, decision));

/** One message about a need, with everything the app needs to draw it. */
function message(env, need, fields, decision) {
  const pc = need.pc ? env.catalog.pcByCode.get(need.pc) : null;
  const base = pc ? baseResult(env, { route: routeOf(env, need, pc), pc, service: need.service, urgency: need.urgent ? 'urgent' : 'normal', title: need.title }) : { ...chatOutcome(''), qc: need.qc };
  return stamp(env, need, { ...base, intent: need.intent, ...fields }, decision);
}

/** Marks a message with its need and the decision behind it, and keeps that decision for the log. */
function stamp(env, need, out, decision) {
  out.need = need ? { id: need.id, summary: text(need.summary, 80) } : { id: `m${Math.random().toString(36).slice(2, 8)}`, summary: '' };
  out.photos ||= need?.photos || [];
  if (!decision) return out;
  const { path = 'gate', intent = need?.intent || 'other', proposal = null, step, reason, ladder: rung = env.ladder || null } = decision;
  out.decision = { path, intent, step, reason, ...(proposal ? { proposal } : {}), ...(rung ? { ladder: rung } : {}), ...(need ? { questions: need.asked.total + need.asked.provider, stage: need.stage } : {}) };
  env.turns.push({ need_id: need?.id || null, path, intent, qc: need?.qc || null, pc: need?.pc || null, mechanism: need?.mechanism || null, proposal: ['answer', 'ask', 'ready'].includes(proposal) ? proposal : null, step, reason, questions: need ? need.asked.total + need.asked.provider : 0, ladder: rung });
  env.trace.push({ stage: 'decision', note: `${path} path: ${step} (${reason})${need ? `, ${need.asked.total + need.asked.provider} asked` : ''}` });
  return out;
}

/** One ai_turns row per decision, for the AI log screen. Never in the way of the answer. */
export async function saveTurns(env, { logId, ms }) {
  for (const t of env.turns || []) {
    try {
      await one(
        `INSERT INTO ai_turns (ai_log_id, conversation_id, need_id, path, intent, qc_code, pc_code, mechanism, proposal, step, step_reason, questions_asked, ladder_step,
                               classify_ms, respond_ms, total_ms, prompt_chars, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [logId, env.conversationId, t.need_id, t.path, t.intent, t.qc, t.pc, t.mechanism, t.proposal, t.step, t.reason, t.questions, t.ladder,
          env.timing.classify || null, env.timing.respond || null, ms, JSON.stringify(env.timing.chars), env.errors.join(' | ').slice(0, 400) || null]);
    } catch (err) { console.error('[ai] turn not logged:', err.message); return; }
  }
}

/** Only the reading of a message, for the evals: nothing is answered or saved. */
export async function previewClassify(env) {
  Object.assign(env, { timing: { classify: 0, respond: 0, chars: {} }, turns: [], ladder: 0 });
  const sign = emergencyNow(env.text);
  if (sign) return { kind: 'emergency', status: 'emergency', pc: sign, needs: [], errors: [] };
  if (wantsPerson(env.text)) return { kind: 'human', status: 'other', needs: [], errors: [] };
  const a = await classify(env);
  const needs = mergeNeeds(a.needs).map((n) => ({ ...n, ...resolveProvider(env, { ...n, choice: n.question, asked: { provider: 0 } }) }));
  const [n] = needs;
  if (a.kind === 'need' && n?.intent === 'do' && onlyAsks(env.text)) n.intent = 'know';
  return { kind: a.kind, status: a.kind !== 'need' ? 'other' : n.how === 'clear' ? 'resolved' : n.how === 'ask' ? 'asked' : n.how, pc: n?.how === 'clear' ? n.pc : null, qc: n?.qc || null, intent: n?.intent || null,
    confidence: n?.candidates[0]?.confidence, candidates: [...new Set([...(n?.candidates || []).map((c) => c.pc), ...(n?.question?.options || []).map((o) => o.pc)])], top: (n?.candidates || []).map((c) => c.pc), plan: needs.length > 1 ? needs.map((x) => x.pc || x.candidates[0]?.pc) : undefined,
    chars: env.timing.chars.classify, ms: env.timing.classify, errors: env.errors };
}

// Tests for the chat flow: who does it, what the resident means, what happens when something fails, and what is
// remembered between messages. No database and no AI needed.   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayIST } from '../server/lib/cards.js';
import { ladder } from '../server/ai/ladder.js';
import { newNeed, addNeed, park, waiting, carried, emptyState } from '../server/ai/state.js';
import { mergeNeeds, resolveProvider, providerQuestion } from '../server/ai/classify.js';
import { parseLooseJSON } from '../server/ai/gemini.js';
import { emergencyNow, isNo, wantsPerson, onlyAsks, saysMoreThan, groundPrices, withoutClaims, isThanks, callsOff, asksToBook, jobsIn, cleanJobs, dayIn, saysWhen, plansSafety, isUnsure, leavesToVisit, assignPending } from '../server/ai/rules.js';

// ---------------------------------------------------------------------------------------------------
// What the resident asks for
// ---------------------------------------------------------------------------------------------------

test('asking to book is told apart from needing something', () => {
  for (const t of ['book me a plumber', 'Book now', 'please send someone, water is everywhere', 'can someone come tomorrow?', 'nal tapak raha hai, kisi ko bhejo', 'ok book it', 'I want to book a maid', 'My AC is not cooling, can someone come tomorrow morning?']) assert.ok(asksToBook(t), t);
  for (const t of ['I need a maid', 'I need a plumber', 'my toilet is facing an issue', 'how do I book?', 'do not book yet', 'urgent, tap leaking', 'how much does it cost to book a plumber?', 'A few hours', 'I have booked a plumber already', 'my previous booking']) assert.ok(!asksToBook(t), t);
});

test('"not clear about it" is never a detail, but anything they do tell is', () => {
  for (const t of ["I'm still not clear about my problem", 'not sure', 'no idea how many hours', "I don't know what is wrong with it", 'samajh nahi aa raha kya hua hai', 'pata nahi', "I'm confused", 'not sure which one to choose']) assert.ok(isUnsure(t), t);
  for (const t of ['not sure, but it drips only at night', 'the water is not clear, it is yellow', 'TV picture is not clear', "I can't close the main valve", 'not sure what is wrong, let them check it', "I don't know, book someone anyway", 'not sure, maybe 2 hours', 'my tap is leaking']) assert.ok(!isUnsure(t), t);
  for (const t of ['Let them check it on the visit', 'just send someone to check']) assert.ok(leavesToVisit(t), t);
  for (const t of ['my tap leaks', 'check the tap please']) assert.ok(!leavesToVisit(t), t);
});

test('with the AI on, a message is never put on the card as it is: only a value that fits', () => {
  const card = [{ key: 'problem', type: 'textarea' }, { key: 'bhk', type: 'text', options: ['1 BHK', '2 BHK'] }];
  assert.deepEqual(assignPending({}, card, ['problem'], 'the tap leaks', { exact: true }), {});
  assert.deepEqual(assignPending({}, card, ['bhk'], 'whatever you think', { exact: true }), {});
  assert.deepEqual(assignPending({}, card, ['bhk'], '2 bhk', { exact: true }), { bhk: '2 BHK' });
  assert.deepEqual(assignPending({}, card, ['problem'], 'the tap leaks'), { problem: 'the tap leaks' }, 'without the AI it is all there is');
});

test('how long is not when', () => {
  for (const t of ['A few hours', 'need a maid for 2 hours', '3 hours']) assert.ok(!saysWhen(t), t);
  for (const t of ['in 2 hours', 'within a few hours', 'guests coming in an hour', 'for 2 hours tomorrow', 'next week']) assert.ok(saysWhen(t), t);
});

test('the tasks are what has to be done, never the request for someone', () => {
  for (const t of ['I need a maid', 'need a maid', 'A few hours', 'Book me a maid for 2 hours tomorrow']) assert.deepEqual(jobsIn(t), [], t);
  assert.deepEqual(jobsIn('I need a maid for sweeping and mopping'), ['sweeping', 'mopping']);
  assert.deepEqual(jobsIn('need a maid tomorrow morning for 3 hours to wash utensils and clean the bathroom'), ['wash utensils', 'clean the bathroom']);
  assert.deepEqual(cleanJobs(['need a maid', 'cooking', 'Dusting & cleanup'], { name: 'Instant House Help' }), ['cooking', 'Dusting & cleanup']);
});

// ---------------------------------------------------------------------------------------------------
// When something fails: one fixed step at a time, and only upwards
// ---------------------------------------------------------------------------------------------------

test('the ladder goes keywords, likeliest provider, custom request, person', () => {
  assert.equal(ladder('ai_failed').action, 'keywords');
  assert.deepEqual(ladder('provider_unclear', { candidates: [{ pc: 'PC005' }] }), { step: 2, action: 'broaden', pc: 'PC005' });
  assert.equal(ladder('provider_unclear', { candidates: [{ pc: 'PC005' }], step: 2 }).action, 'custom_offer');
  assert.equal(ladder('no_fit').action, 'custom_offer');
  assert.equal(ladder('no_fit', { step: 3 }).action, 'human');
  assert.equal(ladder('wants_person').action, 'human');
  for (let step = 0; step <= 4; step++) for (const f of ['ai_failed', 'provider_unclear', 'no_fit', 'still_lost', 'wants_person']) assert.ok(ladder(f, { step, candidates: [{ pc: 'A' }] }).step > step || step >= 3, `${f} at ${step}`);
});

// ---------------------------------------------------------------------------------------------------
// Needs and what is remembered
// ---------------------------------------------------------------------------------------------------

test('a need set aside waits its turn; a question or a finished one does not', () => {
  const s = emptyState();
  const cook = addNeed(s, newNeed({ summary: 'a cook', stage: 'collecting' }));
  park(s, cook);
  assert.deepEqual([s.active, waiting(s).map((n) => n.summary)], [null, ['a cook']]);
  const ask = addNeed(s, newNeed({ intent: 'know' }));
  park(s, ask);
  const shown = addNeed(s, newNeed({ stage: 'card_shown' }));
  park(s, shown);
  assert.equal(waiting(s).length, 1);
  addNeed(s, cook);
  assert.equal(waiting(s).length, 0);
});

test('a chat that is not saved carries its open needs in the last message', () => {
  const s = emptyState();
  const done = addNeed(s, newNeed({ stage: 'confirmed' }));
  const open = addNeed(s, newNeed({ stage: 'collecting' }));
  const c = carried(s);
  assert.equal(c.active, open.id);
  assert.equal(c.needs[done.id], undefined);
});

// ---------------------------------------------------------------------------------------------------
// Who does it
// ---------------------------------------------------------------------------------------------------

const repair = [{ key: 'problem', label: 'What is the problem?', type: 'textarea', level: 'necessary' }];
const decor = [{ key: 'occasion', label: 'Occasion', type: 'text', level: 'necessary' }];
const pc = (code, name, qc, card) => ({ code, name, qc_code: qc, mechanism: 'live', card, subcategories: [] });
const pcs = [pc('PC001', 'Instant maid', 'QC01', repair), pc('PC002', 'Regular maid', 'QC01', decor), pc('PC005', 'Plumber', 'QC02', repair), pc('PC006', 'Electrician', 'QC02', repair)];
const live = { code: 'live', behaviour: 'live_booking', name: 'Live', active: true };
const catalog = {
  pcs, pcByCode: new Map(pcs.map((p) => [p.code, p])), mechByCode: new Map([['live', live]]), mechs: [live], subsByPc: new Map(),
  qcByCode: new Map([['QC01', { code: 'QC01', name: 'Maid', disambiguation: 'For a few hours, or every day? | A few hours = PC001 | Every day = PC002' }], ['QC02', { code: 'QC02', name: 'Repairs', disambiguation: '' }]]),
};
const need = (qc, ...c) => ({ qc, candidates: c.map(([p, confidence]) => ({ pc: p, confidence })), asked: { provider: 0 }, items: [], summary: 'x', intent: 'do' });

test('one question only when it is really unclear who should come', () => {
  const env = { catalog };
  assert.deepEqual(resolveProvider(env, need('QC01', ['PC001', 0.95], ['PC002', 0.3])).how, 'clear');
  const ask = resolveProvider(env, need('QC01', ['PC001', 0.5], ['PC002', 0.5]));
  assert.equal(ask.how, 'ask');
  assert.equal(ask.question.text, 'For a few hours, or every day?');
  assert.deepEqual(ask.question.options.map((o) => o.pc), ['PC001', 'PC002']);
  assert.equal(resolveProvider(env, need('QC02', ['PC005', 0.8], ['PC006', 0.75])).how, 'clear', 'the booking would be the same, so it is not worth a question');
  assert.equal(resolveProvider(env, need('QC02')).how, 'lost');
  assert.equal(resolveProvider(env, { ...need('QC02'), no_fit: true }).how, 'gap');
});

test('without a question of the admin, the candidates themselves are the answers', () => {
  const q = providerQuestion({ catalog }, need('QC02', ['PC005', 0.4], ['PC006', 0.4]));
  assert.deepEqual(q.options.map((o) => o.label), ['Plumber', 'Electrician']);
});

test('the same provider mentioned twice is one need', () => {
  const a = { ...need('QC02', ['PC005', 0.9]), summary: 'tap leaking', items: [], when: null };
  const b = { ...need('QC02', ['PC005', 0.9]), summary: 'flush not working', items: [], when: 'tomorrow' };
  const c = { ...need('QC01', ['PC002', 0.9]), summary: 'a maid', items: [] };
  const out = mergeNeeds([a, b, c]);
  assert.equal(out.length, 2);
  assert.match(out[0].summary, /tap leaking and flush not working/);
  assert.equal(out[0].when, 'tomorrow');
});

// ---------------------------------------------------------------------------------------------------
// Reading messages
// ---------------------------------------------------------------------------------------------------

test('emergencies are caught before any AI, and everyday words are not', () => {
  for (const t of ['there is a fire in my kitchen', 'gas leak smell in the kitchen', 'my father collapsed and is not breathing', 'kitchen mein aag lag gayi']) assert.ok(emergencyNow(t), t);
  for (const t of ['I want to fire my maid', 'gas stove repair', 'need a fire extinguisher for the house', 'my tap is leaking', 'LPG cylinder refill']) assert.ok(!emergencyNow(t), t);
});

test('no, a person, and a plain question are told apart', () => {
  assert.ok(isNo('no thanks') && !isNo('no idea') && !isNo('no the tap in the other bathroom is leaking'));
  assert.ok(wantsPerson('can I talk to a person') && !wantsPerson('I need a person to clean the house'));
  assert.ok(onlyAsks('how much does a plumber charge?') && !onlyAsks('please send a plumber tomorrow'));
});

test('"ok thanks" is not a yes, and "never mind" ends it', () => {
  for (const t of ['ok thanks', 'thank you so much', 'thanks for the info', 'great, thanks!', "that's all for now, bye"]) assert.ok(isThanks(t), t);
  for (const t of ['yes thanks', 'yes please, thank you', 'thanks, book it', 'thanks. I also need a cook', 'thanks, how much is it?', 'ok']) assert.ok(!isThanks(t), t);
  for (const t of ['never mind', 'never mind, not needed', 'cancel it', 'actually no, not needed any more', "I don't need it anymore", 'rehne do', 'ok leave it']) assert.ok(callsOff(t), t);
  for (const t of ['never mind the tap, I need a cook', 'cancel my booking for tomorrow', 'not needed today, come tomorrow', 'I need a maid', 'can I cancel it?', "I don't want a male cook"]) assert.ok(!callsOff(t), t);
});

test('naming the trade is not a description of the problem', () => {
  const p = { name: 'Plumber (leaks & fittings)' };
  assert.ok(!saysMoreThan('need a plumber', p) && !saysMoreThan('plumber visit', p));
  assert.ok(saysMoreThan('bathroom flush keeps running', p));
  assert.ok(saysMoreThan('around 20 clothes', { name: 'Cloth Pressing' }));
});

test('a price Habrio does not know is taken out, arithmetic on a known one is not', () => {
  assert.deepEqual(groundPrices('A visit is ₹99. A new tap costs ₹850.', 'Visit fee ₹99').ungrounded, ['₹850']);
  assert.equal(groundPrices('A visit is ₹99. A new tap costs ₹850.', 'Visit fee ₹99').reply, 'A visit is ₹99.');
  assert.deepEqual(groundPrices('₹99 an hour, so ₹198 for two.', 'an hour: ₹99').ungrounded, []);
  assert.deepEqual(groundPrices('No price yet.', '').ungrounded, []);
});

test('nothing is said to be booked before the resident confirms', () => {
  assert.equal(withoutClaims('I have booked a plumber for you. Close the valve meanwhile.').trim(), 'Close the valve meanwhile.');
});

test('small slips in the JSON of the model are repaired, real rubbish is an error', () => {
  assert.deepEqual(parseLooseJSON('```json\n{"a": 0.95", "b": [1, 2,],}\n```'), { a: 0.95, b: [1, 2] });
  assert.throws(() => parseLooseJSON('sorry, I cannot'));
});

test('"come tomorrow" asks for a visit, "they come tomorrow" does not', () => {
  assert.ok(asksToBook('My AC is not cooling, come tomorrow morning') && asksToBook('please come today'));
  assert.ok(!asksToBook('guests come tomorrow') && !asksToBook('my mother will come tomorrow, need the house cleaned'));
});

test('a coming day in plain words is a date, a day in the past or every week is not', () => {
  assert.equal(dayIn('ok do it tomorrow'), todayIST(1));
  assert.equal(dayIn('make it day after tomorrow'), todayIST(2));
  const d = dayIn('ok do it this sunday morning');
  assert.equal(new Date(`${d}T00:00:00Z`).getUTCDay(), 0);
  assert.ok(d >= todayIST() && d <= todayIST(6));
  for (const t of ['not working since sunday', 'every monday', 'next friday', 'now']) assert.equal(dayIn(t), null, t);
});

test('a day or time is only taken from words about when', () => {
  for (const t of ['tomorrow', 'from the 1st', 'sunday works', 'around 7 pm', 'shaam ko', 'as soon as possible', 'make it evening instead']) assert.ok(saysWhen(t), t);
  for (const t of ['the kitchen tap is leaking', 'sweeping and mopping', 'I need a maid', 'Book me a plumber']) assert.ok(!saysWhen(t), t);
});

test('planning for safety is a job; health, fire and gas always stay an emergency', () => {
  assert.ok(plansSafety('we had a robbery last year, want to install CCTV'));
  for (const t of ['my father collapsed, he had a stroke last year', 'gas smell near the geyser we had installed last year', 'someone is breaking in right now', 'he fainted, same as last year']) assert.ok(!plansSafety(t), t);
});

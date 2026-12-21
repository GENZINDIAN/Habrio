// Tests for the rules that run Habrio's chat: no database and no AI needed.   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIME_WINDOWS } from '../server/lib/catalog.js';
import { STANDARD_CARDS, todayIST } from '../server/lib/cards.js';
import { outcomeFor, mechanismOf } from '../server/ai/knowledge.js';
import {
  matchOption, cleanCard, cardDefaults, keywordCard, keywordRoute, withoutQuestions, endWithQuestion, emergencySign, questionFor, assignPending, isYes, saysGoAhead,
  cleanSuggestions, similarText, transcript, claimsDone, sinceLastRequest, turnsAbout, isQuestion, tells,
} from '../server/ai/rules.js';

const repair = [{ key: 'problem', label: 'What is the problem?', type: 'textarea', level: 'necessary' }, ...STANDARD_CARDS.live_booking];
const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
const me = (body) => ({ sender: 'resident', body, attachments: [] });

// ---------------------------------------------------------------------------------------------------
// Reading values into the card
// ---------------------------------------------------------------------------------------------------

test('an option is recognised however it is written', () => {
  assert.equal(matchOption(TIME_WINDOWS, 'evening'), 'Evening (4–8 pm)');
  assert.equal(matchOption(TIME_WINDOWS, 'Evening (4-8 pm)'), 'Evening (4–8 pm)');
  assert.equal(matchOption(TIME_WINDOWS, 'ASAP'), 'As soon as possible');
  assert.equal(matchOption(['Yes', 'No'], 'yes'), 'Yes');
  assert.equal(matchOption(['Yes', 'No'], 'maybe'), null);
  assert.equal(matchOption(['Lunch', 'Dinner', 'Lunch and dinner'], 'lunch'), 'Lunch');
});

test('the card keeps only valid values', () => {
  const schema = [
    { key: 'when', type: 'date' }, { key: 'n', type: 'number' }, { key: 'list', type: 'items' }, { key: 'pick', type: 'choice', options: ['A', 'B'] },
    { key: 'pics', type: 'photo' },
  ];
  const c = cleanCard({ when: 'tomorrow', n: '3', list: 'milk, bread', pick: 'C', pics: ['/uploads/a.jpg', 'http://x/y.jpg'], extra: 'x' }, schema);
  assert.deepEqual(c, { n: 3, list: ['milk', 'bread'], pics: ['/uploads/a.jpg'] });
});

test('a short answer to a single question goes into that field', () => {
  const schema = [{ key: 'brand', type: 'text' }, { key: 'trial', type: 'choice', options: ['Yes', 'No'] }];
  assert.deepEqual(assignPending({}, schema, ['brand'], 'Voltas'), { brand: 'Voltas' });
  assert.deepEqual(assignPending({}, schema, ['trial'], 'yes please'), {}, 'not a clear option: left for the card');
  assert.deepEqual(assignPending({}, schema, ['trial'], 'yes'), { trial: 'Yes' });
  assert.deepEqual(assignPending({ brand: 'LG' }, schema, ['brand'], 'Voltas'), { brand: 'LG' }, 'never overwrites');
  assert.deepEqual(assignPending({}, schema, ['brand', 'trial'], 'Voltas'), {}, 'two pending fields: the AI decides');
});

// ---------------------------------------------------------------------------------------------------
// What the card starts with
// ---------------------------------------------------------------------------------------------------

test('a day or time is never guessed: only "urgent" means today, as soon as possible', () => {
  assert.deepEqual(cardDefaults({}, repair), {});
  assert.deepEqual(cardDefaults({}, repair, { urgent: true }), { preferred_date: todayIST(), time_window: TIME_WINDOWS[0] });
  const kept = { preferred_date: todayIST(1), time_window: 'Morning (8 am–12 pm)' };
  assert.deepEqual(cardDefaults(kept, repair, { urgent: true }), kept);
});

test('payment starts on cash on delivery', () => {
  assert.deepEqual(cardDefaults({ items: ['milk'] }, STANDARD_CARDS.shop_delivery), { items: ['milk'], payment: 'Cash on delivery' });
});

// ---------------------------------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------------------------------

test('a reply shown with a card asks nothing; a reply that asks ends with the question', () => {
  assert.equal(withoutQuestions('A worn washer, most likely. Shall I book it? The plumber brings spares.'), 'A worn washer, most likely. The plumber brings spares.');
  assert.equal(endWithQuestion('A worn washer, most likely.', 'Where is it leaking?'), 'A worn washer, most likely. Where is it leaking?');
  assert.equal(endWithQuestion('Where is it leaking?', 'Where is it leaking?'), 'Where is it leaking?');
  const ask = 'I can get these from the chemist. Please send me the list of medicines or a photo of the prescription.';
  assert.equal(endWithQuestion(ask, 'Please send the medicine list or a photo of your prescription.'), ask, 'never asks the same thing twice');
  const party = 'Happy birthday to her! We can help with balloon decoration, a custom cake, catering and a photographer.';
  assert.equal(endWithQuestion(party, 'Which of these would you like help with: decoration, a cake, catering or a photographer?'),
    `${party} Which of these would you like help with: decoration, a cake, catering or a photographer?`, 'a statement with the same words does not ask it');
});

test('the keyword fallback does not read "know" as "now"', () => {
  const c = keywordCard("I don't know what is wrong", repair);
  assert.equal(c.preferred_date, undefined);
  assert.equal(c.time_window, undefined);
  const t = keywordCard('tap leaking, come tomorrow morning', repair);
  assert.equal(t.preferred_date, todayIST(1));
  assert.equal(t.time_window, 'Morning (8 am–12 pm)');
});

test('a question is made from the label of the detail', () => {
  assert.match(questionFor({ key: 'items', label: 'Items (with quantity)', type: 'items' }), /\?/);
  assert.equal(questionFor({ key: 'other', label: 'Colour', type: 'text' }), 'Colour?');
  assert.equal(questionFor({ key: 'hours', label: 'For how many hours?', type: 'text' }), 'For how many hours?');
});

test('the keyword fallback never guesses a shopping or medicine list from a sentence', () => {
  const list = [{ key: 'medicines', label: 'Medicines', type: 'items', required: true, kind: 'detail' }];
  assert.deepEqual(keywordCard('need some medicines delivered, urgently', list), {});
});

// ---------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------

const mech = (code, behaviour, extra = {}) => ({ code, name: code, behaviour, active: true, ...extra });
const fakeCatalog = () => {
  const pcs = [
    { id: 1, code: 'PC037', name: 'Pharmacy / Chemist', mechanism: 'shop_delivery', example_phrases: 'Need my BP medicines\nSignal words: prescription, medicine, crocin', active: true },
    { id: 2, code: 'PC005', name: 'Plumber', mechanism: 'live_booking', example_phrases: 'Kitchen tap leaking\nSignal words: leak, tap, drip', active: true, card: repair.slice(0, 1) },
    { id: 3, code: 'PC006', name: 'Electrician', mechanism: 'live_booking', example_phrases: 'Switch sparking\nSignal words: switch, socket, spark', active: true },
    { id: 4, code: 'PC103', name: 'Fire, Gas Leak & Electrical Hazard', mechanism: 'emergency', example_phrases: 'Fire in kitchen', active: true },
    { id: 5, code: 'PC057', name: 'Ambulance & Medical Emergency', mechanism: 'emergency', example_phrases: 'My father collapsed', active: true },
    { id: 6, code: 'PC104', name: 'Security Threat / Police', mechanism: 'emergency', example_phrases: 'Someone trying to break in', active: true },
    { id: 7, code: 'PC031', name: 'Gas Cylinder', mechanism: 'shop_delivery', example_phrases: 'Need to book LPG cylinder\nSignal words: cylinder, LPG, gas booking', active: true },
    { id: 8, code: 'PC081', name: 'Decoration (balloon, flower, theme)', mechanism: 'provider_request', example_phrases: 'Balloon decoration', active: true },
  ];
  const mechs = [
    mech('shop_delivery', 'shop_delivery'), mech('live_booking', 'live_booking'), mech('emergency', 'emergency'), mech('custom_request', 'custom_request'),
    mech('provider_request', 'provider_request'),
  ];
  return {
    pcs, mechs, pcById: new Map(pcs.map((p) => [p.id, p])), pcByCode: new Map(pcs.map((p) => [p.code, p])),
    mechByCode: new Map(mechs.map((m) => [m.code, m])), subsByPc: new Map(), qcByCode: new Map(),
  };
};

test('the keyword fallback finds the plumber for a leaking tap', () => {
  const k = keywordRoute('my kitchen tap is leaking', fakeCatalog());
  assert.equal(k.status, 'resolved');
  assert.equal(k.top.pc.code, 'PC005');
  assert.equal(keywordRoute('hello there', fakeCatalog()).status, 'none');
  // A leak is not offered as a gas emergency; real emergency words still are (next test)
  assert.ok(!keywordRoute('tap leaking from the base', fakeCatalog()).candidates.some((c) => c.pc.code === 'PC103'));
  // "groceries" and "medicines" are read like "grocery" and "medicine"
  assert.equal(keywordRoute('need medicines', fakeCatalog()).top?.pc.code, 'PC037');
  // Naming the provider beats where the job is: an electrician for the kitchen, even if "kitchen" says plumber
  const named = keywordRoute('I need an electrician in the kitchen, near the tap', fakeCatalog());
  assert.equal(named.top.pc.code, 'PC006');
  assert.equal(named.status, 'resolved');
});

test('without the AI, an emergency still goes straight to the emergency route', () => {
  const c = fakeCatalog();
  for (const [text, pc] of [
    ['Fire in kitchen', 'PC103'], ['smoke coming from the switchboard', 'PC103'], ['I can smell gas in the kitchen', 'PC103'],
    ['the gas cylinder is leaking', 'PC103'], ['my father collapsed', 'PC057'], ['someone is breaking in', 'PC104'],
  ]) {
    const r = keywordRoute(text, c);
    assert.equal(r.status, 'resolved', text);
    assert.equal(r.top.pc.code, pc, text);
  }
  // Everyday requests that only share a word are not emergencies
  for (const text of ['need to book an LPG cylinder', 'the fire alarm keeps beeping', 'kitchen tap is leaking', 'smoke detector battery is low',
    'neighbour cigarette smoke comes into my flat', 'clean the fireplace', 'fire-place cleaning', 'I know a good plumber']) {
    assert.equal(emergencySign(text), null, text);
  }
  assert.equal(keywordRoute('need to book an LPG cylinder', c).top.pc.code, 'PC031');
});

// ---------------------------------------------------------------------------------------------------
// Fulfilment mechanisms
// ---------------------------------------------------------------------------------------------------

test('the mechanism decides what the resident sees; a category not offered here becomes a custom request', () => {
  const c = fakeCatalog();
  const on = new Set([1, 2, 8]);
  assert.equal(outcomeFor(c, c.pcByCode.get('PC005'), on).outcome, 'service');
  assert.equal(outcomeFor(c, c.pcByCode.get('PC081'), on).outcome, 'service');
  assert.equal(outcomeFor(c, c.pcByCode.get('PC006'), on).outcome, 'custom', 'electrician switched off in this society');
  assert.equal(outcomeFor(c, c.pcByCode.get('PC103'), new Set()).outcome, 'emergency', 'emergencies work everywhere');
  assert.equal(mechanismOf(c, { mechanism: 'gone' }).behaviour, 'custom_request', 'no mechanism: handled as a custom request');
});

// ---------------------------------------------------------------------------------------------------
// Reading the conversation: what belongs to the need being talked about, and what does not
// ---------------------------------------------------------------------------------------------------

const plumber = [me('my kitchen tap is leaking'), ai({ need: { id: 'n1' } }), me('book it'), ai({ need: { id: 'n1' } }, 'service')];
const raised = { sender: 'system', body: 'Booking HB-1001 created', request_id: 1 };

test('once a request is raised, what was said for it is over', () => {
  assert.deepEqual(sinceLastRequest([...plumber, raised, me('I need a maid')]).map((m) => m.body), ['I need a maid']);
  assert.deepEqual(sinceLastRequest([...plumber, raised]), []);
  assert.equal(sinceLastRequest(plumber).length, 4);
});

test('a need only sees its own turns', () => {
  const history = [...plumber.slice(0, 2), me('do you also do birthdays?'), ai({ need: { id: 'n2' } }), me('back to the tap'), ai({ need: { id: 'n1' } })];
  assert.deepEqual(turnsAbout(history, 'n1').filter((m) => m.sender === 'resident').map((m) => m.body), ['my kitchen tap is leaking', 'back to the tap']);
  assert.deepEqual(turnsAbout(history, 'n2').filter((m) => m.sender === 'resident').map((m) => m.body), ['do you also do birthdays?']);
});

test('a question while booking is told apart from a detail or a change', () => {
  for (const t of ['what will the maid do and not do?', 'what all does she do', 'do they bring their own tools?', 'is it safe', 'how much will it cost?', 'will they clean the fridge?', "what's included"]) assert.ok(isQuestion(t), t);
  for (const t of ['sweeping and mopping', 'tomorrow morning', '2 hours', 'make it 5 pm', 'also clean the bathroom', 'can you add dusting?', 'book it', 'kitchen tap is leaking', 'yes']) assert.ok(!isQuestion(t), t);
  assert.ok(!isQuestion('around 2', { answering: true }));
});

test('what is asked is never taken as a detail of the job', () => {
  assert.equal(tells('what will the maid do and not do?'), '');
  assert.equal(tells('the tap leaks, how much is it?'), 'the tap leaks');
  assert.equal(tells('sweeping and mopping'), 'sweeping and mopping');
});

// ---------------------------------------------------------------------------------------------------
// The resident decides when the card appears
// ---------------------------------------------------------------------------------------------------

test('a plain yes to the offer is a yes; a question or a "but" is not', () => {
  for (const t of ['yes', 'Yes please', 'ok book it', 'haan', 'sure, go ahead', 'Yep', 'theek hai']) assert.ok(isYes(t), t);
  for (const t of ['yes but how much?', 'no', 'not now', 'ok wait', 'what time will he come?', 'yes, but tomorrow instead', 'Hmm let me think about it']) assert.ok(!isYes(t), t);
});

test('describing a problem is not a go-ahead; asking for someone is', () => {
  assert.ok(!saysGoAhead('my kitchen tap is leaking'));
  assert.ok(!saysGoAhead('I need a part-time maid'));
  assert.ok(saysGoAhead('Book a plumber for tomorrow morning'));
  assert.ok(saysGoAhead('please send someone, water is everywhere'));
  assert.ok(saysGoAhead('need an electrician right now'));
});

// ---------------------------------------------------------------------------------------------------
// Suggestion chips: optional answers under Habrio's question, like the follow-ups in Claude or Gemini
// ---------------------------------------------------------------------------------------------------

test('suggested answers are short, useful and few; empty or pushy ones are dropped', () => {
  const pcs = new Set(['PC001', 'PC002', 'PC004']);
  const chips = cleanSuggestions([{ label: 'A few hours today', pc: 'PC001' }, { label: '• Someone every day.', pc: 'PC002' }, { label: 'Other' }, { label: 'Full-time or live-in', pc: 'PC999' }, 'someone every day'],
    { validPc: (c) => pcs.has(c) });
  assert.deepEqual(chips, [
    { label: 'A few hours today', kind: 'say', pc: 'PC001' },
    { label: 'Someone every day', kind: 'say', pc: 'PC002' },
    { label: 'Full-time or live-in', kind: 'say' },
  ], 'bullets and full stops go, "Other" goes, a duplicate goes, an unknown provider category is dropped from the chip');
  assert.deepEqual(cleanSuggestions(['Book a service', 'Repair something', 'Something else']), [], 'generic actions are not answers');
  assert.deepEqual(cleanSuggestions(['Yes, please']), [], 'one chip is a nudge, not a choice');
  assert.equal(cleanSuggestions(['a', 'b', 'c', 'd', 'e', 'f']).length, 4, 'at most four');
  assert.deepEqual(cleanSuggestions(['2 kg', '1 kg']).map((c) => c.label), ['2 kg', '1 kg'], 'quantities keep their numbers');
  assert.deepEqual(cleanSuggestions(['Could you please tell me exactly where the leak is coming from', 'At the base']), [], 'a sentence is not a chip');
});

test('the transcript shows the chips that were offered, and which one was tapped', () => {
  const chips = [{ label: 'At the base', kind: 'say' }, { label: 'Book now', kind: 'card' }];
  const t = transcript([me('my kitchen tap is leaking'), ai({ route: { pc: 2, pc_code: 'PC005', pc_name: 'Plumber' }, suggestions: chips }), me('Book now')]);
  assert.match(t, /chips offered=\["At the base","Book now"\]/);
  assert.match(t, /Resident: \(tapped "Book now"\)/);
});

test('two descriptions of the same need are told apart from two needs', () => {
  assert.ok(similarText('a cook', 'need a cook for lunch'));
  assert.ok(!similarText('milk and eggs', 'eggs and fish'));
  assert.ok(!similarText('kitchen tap leaking', 'kitchen light not working'));
  assert.ok(!similarText('', 'a cook'));
});

test('Habrio never says something is booked or sent before the resident confirms it on the card', () => {
  for (const t of ['Awesome, I\'ve sent this to our team.', 'Your plumber has been booked!', 'Done, I have booked it for 5 pm.', 'The plumber is on his way.', 'Your order is placed.']) {
    assert.ok(claimsDone(t), t);
  }
  for (const t of ['Here is your booking. Please check it and confirm.', 'I am setting up the plumber booking for you now.', 'Once it is confirmed, the plumber will be assigned shortly.', 'Shall I book it?']) {
    assert.ok(!claimsDone(t), t);
  }
});

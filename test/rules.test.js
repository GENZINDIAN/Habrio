// Tests for the rules that run Habrio's chat: no database and no AI needed.   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIME_WINDOWS, DELIVERY_SLOTS } from '../server/lib/catalog.js';
import { outcomeFor, cardSchemaFor, mechanismOf } from '../server/ai/knowledge.js';
import {
  matchOption, cleanCard, cardDefaults, limitsFrom, keywordCard, keywordRoute, routeCertainty, withoutQuestions, endWithQuestion, emergencySign, questionFor,
  readTopic, assignPending, missingRequired, todayIST, stuckFields, isYes, saysGoAhead, nextStep, conclusive,
  cleanSuggestions, splitPlan, similarText, transcript, claimsDone,
} from '../server/ai/rules.js';

// Booking cards as the catalogue holds them
const repair = [
  { key: 'problem', label: 'What is the problem?', type: 'textarea', required: true, kind: 'detail' },
  { key: 'photos', label: 'Photos', type: 'photo', required: false, kind: 'extra' },
  { key: 'preferred_date', label: 'Preferred date', type: 'date', required: true, kind: 'when' },
  { key: 'time_window', label: 'Time', type: 'choice', options: TIME_WINDOWS, required: true, kind: 'when' },
];
const scheduled = [
  { key: 'issue', label: 'What is wrong?', type: 'textarea', required: true, kind: 'detail' },
  { key: 'preferred_date', label: 'Preferred date', type: 'date', required: false, kind: 'when' },
  { key: 'time_window', label: 'Time', type: 'choice', options: TIME_WINDOWS, required: false, kind: 'when' },
];
const shop = [
  { key: 'items', label: 'Items (with quantity)', type: 'items', required: true, kind: 'detail' },
  { key: 'delivery_slot', label: 'Deliver', type: 'choice', options: DELIVERY_SLOTS, required: true, kind: 'when' },
  { key: 'payment', label: 'Payment', type: 'choice', options: ['Cash on delivery', 'UPI on delivery'], required: true, kind: 'card' },
];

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
// What the card pre-selects
// ---------------------------------------------------------------------------------------------------

test('an instant service with no time mentioned goes as soon as possible, today', () => {
  const c = cardDefaults({}, repair, { urgent: false, instant: true, text: 'my tap is leaking' });
  assert.equal(c.preferred_date, todayIST());
  assert.equal(c.time_window, 'As soon as possible');
});

test('a time the resident mentioned is never replaced by a default', () => {
  const c = cardDefaults({}, repair, { urgent: false, instant: true, text: 'plumber tomorrow evening please' });
  assert.equal(c.preferred_date, undefined);
  const kept = cardDefaults({ time_window: 'Morning (8 am–12 pm)' }, repair, { urgent: true, instant: true, text: 'now' });
  assert.equal(kept.time_window, 'Morning (8 am–12 pm)');
});

test('a scheduled visit is left for the resident to pick, unless it is urgent', () => {
  assert.equal(cardDefaults({}, scheduled, { urgent: false, instant: false, text: 'AC not cooling' }).preferred_date, undefined);
  assert.equal(cardDefaults({}, scheduled, { urgent: true, instant: false, text: 'AC not cooling, urgent' }).preferred_date, todayIST());
});

test('a delivery goes as soon as possible and payment starts on cash on delivery', () => {
  const c = cardDefaults({ items: ['milk'] }, shop, { urgent: false, text: 'milk' });
  assert.equal(c.delivery_slot, 'As soon as possible');
  assert.equal(c.payment, 'Cash on delivery');
  assert.deepEqual(missingRequired(shop, c), []);
  assert.equal(cardDefaults({}, shop, { urgent: false, text: 'deliver in the evening' }).delivery_slot, undefined);
});

// ---------------------------------------------------------------------------------------------------
// Limits, loops and replies
// ---------------------------------------------------------------------------------------------------

test('limits come from the settings and stay in range', () => {
  assert.deepEqual(limitsFrom({}), { confidence: 0.6, gap: 0.15, wrapUpAfter: 4, maxRouteQuestions: 3 });
  const l = limitsFrom({ ai_confidence: 2, ai_wrap_up_after: 0 });
  assert.equal(l.confidence, 0.95);
  assert.equal(l.wrapUpAfter, 1);
  assert.equal(limitsFrom({ ai_wrap_up_after: 'abc' }).wrapUpAfter, 4);
  assert.equal(limitsFrom({ ai_max_questions: 6 }).wrapUpAfter, 6, 'the old setting still sets when the nudge starts');
});

test('a field asked twice without an answer is not asked again', () => {
  assert.deepEqual([...stuckFields({ brand: 2, tasks: 2, size: 1 }, { tasks: ['mop'] })], ['brand']);
});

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

test('a list is asked for as a list; the owner\'s yes/no hints only ask yes/no fields', () => {
  const chemist = { clarifying: 'Do you have the prescription photo? Same brand only?' };
  const medicines = { key: 'medicines', label: 'Medicines (one per line) or a prescription photo', type: 'items' };
  assert.match(questionFor(chemist, [medicines]), /^Which medicines do you need\?/);
  const notes = { key: 'brand_note', label: 'Brand', type: 'text' };
  assert.equal(questionFor(chemist, [notes]), 'Brand?', 'a yes/no question is not used to fill a text field');
  const brand = { key: 'same_brand', label: 'Same brand only', type: 'choice', options: ['Yes', 'No'] };
  assert.equal(questionFor(chemist, [brand]), 'Same brand only?');
  const maid = { clarifying: 'Which tasks and what time? Flat size? Days off?' };
  assert.equal(questionFor(maid, [{ key: 'tasks', label: 'Tasks', type: 'items' }]), 'Which tasks and what time?');
  assert.equal(questionFor({}, [{ key: 'items', label: 'Pieces (with count)', type: 'items' }]), 'Pieces? Type them one per line, with the count.');
  assert.match(questionFor({}, [{ key: 'items', label: 'Items (with quantity)', type: 'items' }]), /^What should I get\?/);
});

test('the keyword fallback never guesses a shopping or medicine list from a sentence', () => {
  const list = [{ key: 'medicines', label: 'Medicines', type: 'items', required: true, kind: 'detail' }];
  assert.deepEqual(keywordCard('need some medicines delivered, urgently', list), {});
});

// ---------------------------------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------------------------------

const mech = (code, behaviour, extra = {}) => ({ code, name: code, behaviour, active: true, required_fields: [], ...extra });
const fakeCatalog = () => {
  const pcs = [
    { id: 1, code: 'PC037', name: 'Pharmacy / Chemist', mechanism: 'shop_delivery', example_phrases: 'Need my BP medicines\nSignal words: prescription, medicine, crocin', active: true },
    { id: 2, code: 'PC005', name: 'Plumber', mechanism: 'live_booking', example_phrases: 'Kitchen tap leaking\nSignal words: leak, tap, drip', active: true, card_schema: repair },
    { id: 3, code: 'PC006', name: 'Electrician', mechanism: 'live_booking', example_phrases: 'Switch sparking\nSignal words: switch, socket, spark', active: true },
    { id: 4, code: 'PC103', name: 'Fire, Gas Leak & Electrical Hazard', mechanism: 'emergency', example_phrases: 'Fire in kitchen', active: true },
    { id: 5, code: 'PC057', name: 'Ambulance & Medical Emergency', mechanism: 'emergency', example_phrases: 'My father collapsed', active: true },
    { id: 6, code: 'PC104', name: 'Security Threat / Police', mechanism: 'emergency', example_phrases: 'Someone trying to break in', active: true },
    { id: 7, code: 'PC031', name: 'Gas Cylinder', mechanism: 'shop_delivery', example_phrases: 'Need to book LPG cylinder\nSignal words: cylinder, LPG, gas booking', active: true },
    { id: 8, code: 'PC081', name: 'Decoration (balloon, flower, theme)', mechanism: 'provider_request', example_phrases: 'Balloon decoration', active: true, card_schema: [{ key: 'occasion', label: 'Occasion', type: 'text', required: true, kind: 'detail' }] },
  ];
  const mechs = [
    mech('shop_delivery', 'shop_delivery'), mech('live_booking', 'live_booking'), mech('emergency', 'emergency'), mech('custom_request', 'custom_request'),
    mech('provider_request', 'provider_request', { required_fields: [{ key: 'preferred_date', label: 'When', type: 'date', kind: 'when' }, { key: 'occasion', label: 'Ignored', type: 'text' }] }),
  ];
  return {
    pcs, mechs, pcById: new Map(pcs.map((p) => [p.id, p])), pcByCode: new Map(pcs.map((p) => [p.code, p])),
    mechByCode: new Map(mechs.map((m) => [m.code, m])), subsByPc: new Map(), qcByCode: new Map(),
  };
};
const limits = limitsFrom({});

test('the provider category is clear only when the best guess is sure and ahead', () => {
  const unsure = routeCertainty({ candidates: [{ pc: 'PC005', confidence: 0.5 }, { pc: 'PC006', confidence: 0.45 }] }, limits);
  assert.equal(unsure.clear, false);
  const close = routeCertainty({ needs: [{ pc: 'PC001', confidence: 0.65 }], candidates: [{ pc: 'PC002', confidence: 0.6 }] }, limits);
  assert.equal(close.clear, false, 'instant help or a regular maid: too close to call');
  const sure = routeCertainty({ needs: [{ pc: 'PC005', confidence: 0.9, summary: 'tap leaking' }], candidates: [{ pc: 'PC006', confidence: 0.1 }] }, limits);
  assert.equal(sure.clear, true);
  assert.equal(sure.best.summary, 'tap leaking');
});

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

test('a mechanism adds its required fields to the card, unless the category has its own', () => {
  const c = fakeCatalog();
  const card = cardSchemaFor(c, c.pcByCode.get('PC081'));
  assert.deepEqual(card.map((f) => f.key), ['occasion', 'preferred_date']);
  assert.equal(card[0].label, 'Occasion', "the category's own field wins");
});

// ---------------------------------------------------------------------------------------------------
// Reading the conversation
// ---------------------------------------------------------------------------------------------------

test('a new topic starts after a request is raised, or where the resident changed subject', () => {
  const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
  const me = (body) => ({ sender: 'resident', body, attachments: [] });
  const history = [
    me('tap leaking'), ai({ route: { pc: 2 }, card: { problem: 'tap' }, turns: 0 }, 'service'),
    { sender: 'system', body: 'Booking HB-1001 created', request_id: 1 },
    me('need a maid'), ai({ route: { pc: 9 }, pending: { kind: 'detail', fields: ['tasks'] }, turns: 1, asked: { tasks: 1 } }),
  ];
  const t = readTopic(history);
  assert.deepEqual(t.said, ['need a maid']);
  assert.equal(t.draft.route.pc, 9);
  assert.deepEqual(t.pending, { kind: 'detail', fields: ['tasks'] });
  assert.equal(t.shown, null, 'the plumber card belongs to the finished topic');

  const moved = readTopic([...history, me('actually, a cook'), ai({ new_topic: true, route: null, pending: { kind: 'route', options: [] } })]);
  assert.deepEqual(moved.said, ['actually, a cook']);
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

test('the card never appears before the resident is ready', () => {
  // First message, the AI wants the card: an offer instead
  assert.equal(nextStep({ ai: 'card', goAhead: true, firstTurn: true, text: 'my kitchen tap is leaking from the base' }), 'offer');
  // First message that asks for it in so many words: the card
  assert.equal(nextStep({ ai: 'card', goAhead: true, firstTurn: true, text: 'book a plumber for my leaking tap' }), 'card');
  // Later in the conversation the AI reads the go-ahead ("yes, go on then")
  assert.equal(nextStep({ ai: 'card', goAhead: true, firstTurn: false, text: 'go on then' }), 'card');
  // The AI says card but read no go-ahead: offer
  assert.equal(nextStep({ ai: 'card', goAhead: false, firstTurn: false, text: 'at the base' }), 'offer');
  // The button or a yes to the offer always shows it
  assert.equal(nextStep({ ai: 'ask', consent: true }), 'card');
  // A usable question is asked; an unusable one becomes an offer
  assert.equal(nextStep({ ai: 'ask', canAsk: true }), 'ask');
  assert.equal(nextStep({ ai: 'ask', canAsk: false }), 'offer');
  assert.equal(nextStep({ ai: 'chat' }), 'chat');
  // Once the card is up: re-shown only when something changed
  assert.equal(nextStep({ ai: 'card', cardShown: true, changed: false }), 'chat');
  assert.equal(nextStep({ ai: 'card', cardShown: true, changed: true }), 'card');
});

test('a custom request accepted in the chat carries on as one', () => {
  const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
  const me = (body) => ({ sender: 'resident', body, attachments: [] });
  const t = readTopic([me('duplicate key'), ai({ route: { pc: 9 }, places: [{ id: 7 }] }, 'self_service'), me('can someone get it done for me?'),
    ai({ route: { pc: 9 }, fulfil: 'custom', pending: { kind: 'offer' } })]);
  assert.equal(t.fulfil, 'custom');
  assert.equal(t.pending.kind, 'offer');
  assert.equal(t.shown.places[0].id, 7, 'the places shown stay on screen');
});

test('a tapped button is not something the resident said', () => {
  const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
  const me = (body) => ({ sender: 'resident', body, attachments: [] });
  const t = readTopic([me('my kitchen tap is leaking'), ai({ route: { pc: 2 }, actions: [{ label: 'Book now', kind: 'card' }] }), me('Book now')]);
  assert.deepEqual(t.said, ['my kitchen tap is leaking'], '"Book now" is a button, not "now" as in urgent');
  const typed = readTopic([me('my kitchen tap is leaking'), ai({ route: { pc: 2 }, actions: [] }), me('book it now please')]);
  assert.deepEqual(typed.said, ['my kitchen tap is leaking', 'book it now please'], 'typed words always count');
});

test('the button to book shows only when it is conclusive that the resident wants this provider', () => {
  assert.ok(conclusive({ confidence: 0.95, intent: 'needs_this_service' }), 'a leaking tap: plumber, and they want it fixed');
  assert.ok(conclusive({ confidence: 1, intent: 'needs_this_service' }), 'picked on a home-screen tile');
  assert.ok(!conclusive({ confidence: 0.95, intent: 'asking' }), 'only asked the price');
  assert.ok(!conclusive({ confidence: 0.95, intent: 'exploring' }), 'still working out what they want');
  assert.ok(!conclusive({ confidence: 0.7, intent: 'needs_this_service' }), 'not sure enough which provider it is');
  assert.ok(!conclusive({ confidence: 0.95 }), 'no reading of intent (AI off): no button, they say yes in words');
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

test('a tapped answer counts as the resident\'s words; a tapped go-ahead does not', () => {
  const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
  const me = (body) => ({ sender: 'resident', body, attachments: [] });
  const chips = [{ label: 'At the base', kind: 'say' }, { label: 'From the spout', kind: 'say' }, { label: 'Book now', kind: 'card' }];
  const answered = readTopic([me('my kitchen tap is leaking'), ai({ route: { pc: 2 }, suggestions: chips }), me('At the base')]);
  assert.deepEqual(answered.said, ['my kitchen tap is leaking', 'At the base'], 'the answer chip is what they would have typed');
  const went = readTopic([me('my kitchen tap is leaking'), ai({ route: { pc: 2 }, suggestions: chips }), me('Book now')]);
  assert.deepEqual(went.said, ['my kitchen tap is leaking'], '"Book now" is a go-ahead, not "now" as in urgent');
  const t = transcript([me('my kitchen tap is leaking'), ai({ route: { pc: 2, pc_code: 'PC005', pc_name: 'Plumber' }, suggestions: chips }), me('Book now')]);
  assert.match(t, /chips offered=\["At the base","From the spout","Book now"\]/);
  assert.match(t, /Resident: \(tapped "Book now"\)/);
});

// ---------------------------------------------------------------------------------------------------
// Several needs in one message
// ---------------------------------------------------------------------------------------------------

test('several needs: shop items for any number of shops go together, places too, conversations one at a time', () => {
  const kinds = {
    PC025: { behaviour: 'shop_delivery', offered: true, menu: true }, // kirana, with a store
    PC028: { behaviour: 'shop_delivery', offered: true, menu: true }, // meat and fish, with a store
    PC038: { behaviour: 'shop_delivery', offered: true, menu: false }, // hardware: no store menu yet
    PC009: { behaviour: 'self_serve', offered: true, menu: false }, // key maker nearby
    PC005: { behaviour: 'live_booking', offered: true, menu: false }, // plumber
    PC003: { behaviour: 'live_booking', offered: true, menu: false }, // cook
    PC103: { behaviour: 'emergency', offered: true, menu: false },
  };
  const info = (pc) => kinds[pc];
  const milk = { pc: 'PC025', items: ['milk', 'eggs'] };
  const fish = { pc: 'PC028', items: ['fish'] };
  const shopping = splitPlan([milk, fish], info);
  assert.deepEqual(shopping.basket, [milk, fish], '"milk, eggs and fish": a cart from each shop, both at once');
  assert.deepEqual(shopping.talk, []);

  const mixed = splitPlan([{ pc: 'PC005', summary: 'tap leaking' }, milk, { pc: 'PC009', summary: 'duplicate key' }, { pc: 'PC003', summary: 'a cook' }], info);
  assert.deepEqual(mixed.basket, [milk]);
  assert.deepEqual(mixed.places.map((n) => n.pc), ['PC009'], 'the places are shown at once: nothing to ask');
  assert.deepEqual(mixed.talk.map((n) => n.pc), ['PC005', 'PC003'], 'bookings come one at a time, in the order they were said');

  const noMenu = splitPlan([{ pc: 'PC038', items: ['bulbs'] }, { pc: 'PC025', summary: 'groceries' }], info);
  assert.deepEqual(noMenu.basket, [], 'a shop without a store menu, or a shop need with no items named, needs a conversation');
  assert.deepEqual(noMenu.talk.map((n) => n.pc), ['PC038', 'PC025']);

  const fire = splitPlan([milk, { pc: 'PC103', summary: 'gas smell' }], info);
  assert.equal(fire.emergency.pc, 'PC103', 'an emergency comes before everything else');
});

test('the needs still to come outlive a raised request; each card knows its need', () => {
  const ai = (payload, outcome = 'follow_up') => ({ sender: 'ai', body: '…', ai_outcome: outcome, ai_payload: payload });
  const me = (body) => ({ sender: 'resident', body, attachments: [] });
  const queue = [{ id: 'n2', summary: 'a cook', pc: 'PC003' }];
  const cart = { shop: { id: 15, name: 'Kirana' }, lines: [{ id: 5, qty: 1 }], not_found: [] };
  const history = [
    me('milk, and my tap is leaking, and I need a cook'),
    ai({ route: { pc: 25 }, cart, need: { id: 'b1', plan: true }, queue, basket: ['PC025', 'PC028'] }, 'cart'),
    ai({ route: { pc: 5 }, need: { id: 'n1', plan: true }, queue }, 'service'),
    { sender: 'system', body: 'Booking HB-1002 created', request_id: 2 },
  ];
  const after = readTopic(history);
  assert.deepEqual(after.queue, queue, 'the cook is still waiting after the plumber is booked');
  assert.equal(after.draft, null, 'the booked plumber is not the topic any more');
  const during = readTopic(history.slice(0, 3));
  assert.equal(during.need.id, 'n1');
  assert.deepEqual(during.carts, { 15: cart }, 'the cart shown for each shop, to tell what changed');
  assert.deepEqual(readTopic(history.slice(0, 2)).basket, ['PC025', 'PC028'], 'a follow-up to the carts goes back to all of their shops');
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

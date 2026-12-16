// Tests for the rules that run Habrio's chat: no database and no AI needed.   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIME_WINDOWS, DELIVERY_SLOTS } from '../server/lib/catalog.js';
import { outcomeFor, cardSchemaFor, mechanismOf } from '../server/ai/knowledge.js';
import {
  matchOption, cleanCard, cardDefaults, limitsFrom, keywordCard, keywordRoute, routeCertainty, withoutQuestions, endWithQuestion, emergencySign, questionFor,
  readTopic, assignPending, missingRequired, todayIST, stuckFields,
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
  assert.deepEqual(limitsFrom({}), { confidence: 0.6, gap: 0.15, maxQuestions: 4, softQuestions: 1, maxRouteQuestions: 3 });
  const l = limitsFrom({ ai_confidence: 2, ai_max_questions: 0, ai_soft_questions: 0 });
  assert.equal(l.confidence, 0.95);
  assert.equal(l.maxQuestions, 1);
  assert.equal(l.softQuestions, 0, 'zero optional questions is allowed');
  assert.equal(limitsFrom({ ai_max_questions: 'abc' }).maxQuestions, 4);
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

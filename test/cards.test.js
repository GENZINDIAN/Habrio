// Tests for the booking card: what each kind of fulfilment asks for, what a category changes, the day and its times,
// and when the card opens. No database and no AI needed.   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TIME_WINDOWS } from '../server/lib/catalog.js';
import { LEVELS, POLICY_DEFAULTS, STANDARD_CARDS, cardFor, decide, hasCard, missingIn, policyFor, readable, settleTime, standardCard, timesFor, todayIST } from '../server/lib/cards.js';

const live = { code: 'live_booking', behaviour: 'live_booking' };
const request = { code: 'provider_request', behaviour: 'provider_request' };
const delivery = { code: 'shop_delivery', behaviour: 'shop_delivery' };
const selfServe = { code: 'self_serve', behaviour: 'self_serve' };
const custom = { code: 'custom_request', behaviour: 'custom_request' };
const problem = { key: 'problem', label: 'What is the problem?', type: 'textarea', level: 'necessary' };
const levels = (card) => Object.fromEntries(card.map((f) => [f.key, f.level]));
const needed = (card) => card.filter((f) => f.required).map((f) => f.key);

// ---------------------------------------------------------------------------------------------------
// One standard card for each kind of fulfilment
// ---------------------------------------------------------------------------------------------------

test('a live booking needs a day and a time, a delivery neither, places and emergencies have no card', () => {
  assert.deepEqual(needed(cardFor({ card: [problem] }, live)), ['problem', 'preferred_date', 'time_window']);
  const shop = cardFor(null, delivery);
  assert.deepEqual(needed(shop), ['items', 'payment']);
  assert.ok(!shop.some((f) => ['preferred_date', 'time_window'].includes(f.key)));
  assert.ok(!hasCard('self_serve') && !hasCard('emergency') && hasCard('live_booking'));
  assert.deepEqual(cardFor(null, selfServe), []);
});

test('every behaviour has a standard card and a full set of rules', () => {
  assert.deepEqual(Object.keys(STANDARD_CARDS).sort(), Object.keys(POLICY_DEFAULTS).sort());
  for (const [name, p] of Object.entries(POLICY_DEFAULTS)) assert.deepEqual(Object.keys(p).sort(), Object.keys(POLICY_DEFAULTS.live_booking).sort(), name);
  for (const card of Object.values(STANDARD_CARDS)) for (const f of card) assert.ok(LEVELS[f.level] && f.type && f.label, f.key);
});

test('every category that comes with Habrio follows its kind of fulfilment', () => {
  const { mechanisms, categories } = JSON.parse(fs.readFileSync(new URL('../db/seed/catalog.json', import.meta.url), 'utf8'));
  for (const pc of categories.filter((c) => c.active)) {
    const mech = mechanisms.find((m) => m.code === pc.mechanism);
    const card = cardFor(pc, mech);
    const keys = card.map((f) => f.key);
    assert.equal(new Set(keys).size, keys.length, `${pc.code}: no detail twice`);
    for (const f of pc.card) assert.ok(f.type || standardCard(mech).some((s) => s.key === f.key), `${pc.code}.${f.key} changes a detail its card does not have`);
    if (mech.behaviour === 'live_booking') assert.ok(card.find((f) => f.key === 'preferred_date')?.required, `${pc.code} needs a day`);
    if (mech.behaviour === 'shop_delivery') assert.ok(keys.includes('items') && !keys.includes('time_window'), `${pc.code}: a list, and no time`);
    if (!hasCard(mech.behaviour)) assert.deepEqual(card, [], pc.code);
  }
});

// ---------------------------------------------------------------------------------------------------
// What a category adds and changes
// ---------------------------------------------------------------------------------------------------

test("a category's own details come first, and it can change the wording or the level of a standard one", () => {
  const card = cardFor({ card: [{ key: 'preferred_date', label: 'Pickup day' }, { key: 'time_window', level: 'off' }, { key: 'budget', level: 'optional' }, problem] }, live);
  assert.deepEqual(card.map((f) => f.key), ['problem', 'preferred_date', 'budget', 'photos', 'notes']);
  assert.equal(card[1].label, 'Pickup day');
  assert.equal(card[1].level, 'necessary', 'only the wording was changed');
  assert.ok(cardFor({ card: [{ key: 'time_window', level: 'off' }] }, live, live, { all: true }).some((f) => f.key === 'time_window'), 'the admin still sees what is off');
});

test('changing the standard card of a mechanism changes every category that did not set it itself', () => {
  const mine = { ...live, card: STANDARD_CARDS.live_booking.map((f) => (f.key === 'time_window' ? { ...f, level: 'optional' } : f)) };
  assert.equal(levels(cardFor({ card: [problem] }, mine)).time_window, 'optional');
  assert.equal(levels(cardFor({ card: [problem, { key: 'time_window', level: 'necessary' }] }, mine)).time_window, 'necessary');
  assert.equal(standardCard({ ...live, card: [] }), STANDARD_CARDS.live_booking, 'an empty one follows the default');
});

test('a Habrio Assistant does it instead: what and where are only asked when nothing says them yet', () => {
  assert.deepEqual(needed(cardFor(null, custom)), ['what', 'where', 'preferred_date']);
  // Something booked at home has an address, and its own details say what to do
  assert.deepEqual(needed(cardFor({ card: [problem] }, custom, live)), ['problem', 'preferred_date']);
  // A shop's list is still the job
  assert.deepEqual(needed(cardFor({ card: [] }, custom, delivery)), ['items', 'preferred_date']);
});

test('the tasks a provider does are there to tap', () => {
  const f = cardFor({ services: 'Sweeping & mopping, utensils, dusting; booked by the hour', card: [{ key: 'tasks', label: 'What should they do?', type: 'items', level: 'necessary' }] }, live)[0];
  assert.deepEqual(f.options, ['Sweeping & mopping', 'Utensils', 'Dusting']);
});

test('a photo of the list is the list, but a photo of the tap is not the problem', () => {
  assert.deepEqual(missingIn(cardFor(null, delivery), { payment: 'UPI on delivery' }, { photos: ['/uploads/a.jpg'] }), []);
  assert.ok(missingIn(cardFor({ card: [problem] }, live), {}, { photos: ['/uploads/a.jpg'] }).some((f) => f.key === 'problem'));
});

// ---------------------------------------------------------------------------------------------------
// First the day, then the time
// ---------------------------------------------------------------------------------------------------

const at = (hour, minute = 0) => Date.parse(`${todayIST()}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`);

test('the times follow the day: none without one, what is left of today, every window of a coming day', () => {
  const [soon, morning, afternoon, evening] = TIME_WINDOWS;
  assert.deepEqual(timesFor(TIME_WINDOWS, ''), []);
  assert.deepEqual(timesFor(TIME_WINDOWS, todayIST(-1)), []);
  assert.deepEqual(timesFor(TIME_WINDOWS, todayIST(), at(9)), TIME_WINDOWS);
  assert.deepEqual(timesFor(TIME_WINDOWS, todayIST(), at(13, 30)), [soon, afternoon, evening]);
  assert.deepEqual(timesFor(TIME_WINDOWS, todayIST(), at(21)), [soon]);
  assert.deepEqual(timesFor(TIME_WINDOWS, todayIST(1), at(21)), [morning, afternoon, evening], '"as soon as possible" is not tomorrow');
});

test('a time that does not go with the new day is dropped', () => {
  const card = cardFor(null, live);
  const asap = { preferred_date: todayIST(1), time_window: TIME_WINDOWS[0] };
  assert.deepEqual(settleTime(card, asap), { preferred_date: todayIST(1) });
  const evening = { preferred_date: todayIST(1), time_window: TIME_WINDOWS[3] };
  assert.deepEqual(settleTime(card, evening), evening);
  assert.deepEqual(settleTime(card, { time_window: TIME_WINDOWS[3] }), { time_window: TIME_WINDOWS[3] }, 'said before the day: it waits for one');
  assert.deepEqual(settleTime(card, { time_window: TIME_WINDOWS[3] }, { strict: true }), {}, 'but it is never booked without a day');
});

test('a day reads as a person would say it, and a note that is kept names the date', () => {
  const f = { key: 'preferred_date', type: 'date' };
  assert.equal(readable(f, todayIST()), 'Today');
  assert.equal(readable(f, todayIST(1)), 'Tomorrow');
  assert.ok(!/today/i.test(readable(f, todayIST(), { relative: false })));
  assert.equal(readable({ type: 'items' }, ['a', '', 'b']), 'a, b');
});

// ---------------------------------------------------------------------------------------------------
// Ask, offer, or open the card
// ---------------------------------------------------------------------------------------------------

test('a rule left empty follows the default of the behaviour', () => {
  assert.equal(policyFor({ behaviour: 'live_booking', confirm_label: '' }).confirm_label, 'Confirm booking');
  assert.equal(policyFor({ behaviour: 'live_booking', confirm_label: 'Book' }).confirm_label, 'Book');
  assert.equal(policyFor({ behaviour: 'live_booking', max_questions: 0 }).max_questions, 0);
  assert.equal(policyFor({ behaviour: 'live_booking', max_questions: null }).max_questions, 2);
});

test('the card opens only when the resident asks to book, however much is known', () => {
  const card = cardFor({ card: [problem] }, live);
  const all = { problem: 'tap leaking', preferred_date: todayIST(1), time_window: TIME_WINDOWS[1] };
  assert.equal(decide({ card, slots: {} }).step, 'ask_details');
  assert.deepEqual(decide({ card, slots: all }), { step: 'offer', reason: 'all_necessary_known', missing: [] });
  assert.equal(decide({ card, slots: {}, asked: { total: 2 }, max: 2 }).reason, 'cap_reached');
  assert.equal(decide({ card, slots: {}, max: 0 }).step, 'offer');
  assert.deepEqual(decide({ card, slots: all, goAhead: true }), { step: 'open_card', reason: 'go_ahead_complete', missing: [] });
});

test('everything necessary is asked for together, and what is missing is still named when the card opens', () => {
  const card = cardFor({ card: [problem] }, live);
  assert.deepEqual(decide({ card, slots: {} }).missing.map((x) => x.key), ['problem', 'preferred_date', 'time_window']);
  assert.deepEqual(decide({ card, slots: { problem: 'x' }, goAhead: true }).missing.map((x) => x.key), ['preferred_date', 'time_window']);
  // Needed on the card, but not asked in the chat
  assert.deepEqual(decide({ card: cardFor(null, request), slots: {} }).missing, []);
});

// The booking card: which details it has, which of them are necessary, and when it may open or be confirmed.
//
//   fulfilment mechanism ─▶ its STANDARD CARD (a home visit: day, time, photos, notes; a delivery: items, payment…)
//   provider category    ─▶ its own details (what is wrong, how many rooms…), and changes to the standard ones by key
//   cardFor()            ─▶ the two together: the one card used by the chat, the screen, the server and the admin preview
//
// Plain functions with no database and no AI. The resident and admin apps import this file too, so it must stay
// importable from the browser.
import { TIME_WINDOWS } from './catalog.js';

/** Every detail on a card has one level. It alone decides what the chat asks and what the resident must fill in. */
export const LEVELS = {
  necessary: { label: 'Necessary', explain: 'Asked in the chat, and the card cannot be confirmed without it' },
  on_card: { label: 'Needed on the card', explain: 'Not asked in the chat, but the card cannot be confirmed without it' },
  optional: { label: 'Optional', explain: 'Never asked: filled if the resident mentions it' },
  meeting: { label: 'For the meeting', explain: 'Never asked: the provider goes through it with the resident' },
  off: { label: 'Not on this card', explain: 'Left out' },
};

export const FIELD_TYPES = { text: 'Short text', textarea: 'Long text', number: 'Number', date: 'Date', choice: 'Choice', items: 'List', photo: 'Photos' };

const day = { key: 'preferred_date', label: 'Which day?', type: 'date' };
const time = { key: 'time_window', label: 'What time?', type: 'choice', options: TIME_WINDOWS };
const budget = { key: 'budget', label: 'Rough budget (₹)', type: 'text' };
const photos = { key: 'photos', label: 'Photos', type: 'photo', level: 'optional' };
const notes = { key: 'notes', label: 'Anything else to know?', type: 'textarea', level: 'optional' };

/** The standard card of each kind of fulfilment, until the admin changes it (Admin → Fulfilment mechanisms). */
export const STANDARD_CARDS = {
  live_booking: [{ ...day, level: 'necessary' }, { ...time, level: 'necessary' }, { ...budget, level: 'off' }, photos, notes],
  provider_request: [{ ...day, label: 'When do you need it?', level: 'on_card' }, { ...time, level: 'optional' }, { ...budget, level: 'optional' }, photos, notes],
  // Delivered as soon as it is ordered: a cart (or a list) and how to pay, no day or time
  shop_delivery: [
    { key: 'items', label: 'Items (with quantity)', type: 'items', level: 'necessary' },
    { ...day, label: 'Needed by', level: 'off' }, { ...time, level: 'off' },
    { key: 'payment', label: 'How would you like to pay?', type: 'choice', options: ['Cash on delivery', 'UPI on delivery'], level: 'on_card' },
    { ...photos, label: 'Photo of the list' }, { ...notes, label: 'Note for the shop' },
  ],
  custom_request: [
    { key: 'what', label: 'What should the Assistant do?', type: 'textarea', level: 'necessary' },
    { key: 'where', label: 'Where is it?', type: 'text', level: 'necessary' },
    { ...day, label: 'When should it be done?', level: 'necessary' }, { ...time, level: 'optional' }, { ...budget, level: 'off' }, photos,
  ],
  // Nearby places are a list to look at, and an emergency is numbers to call: no card
  self_serve: [],
  emergency: [],
};

export const hasCard = (behaviour) => (STANDARD_CARDS[behaviour] || []).length > 0;

export const isEmpty = (v) => v === undefined || v === null || String(v).trim() === '' || (Array.isArray(v) && !v.some((x) => String(x ?? '').trim()));

/** A mechanism's standard card: what the admin set, or the default of its behaviour. */
export const standardCard = (mech) => (Array.isArray(mech?.card) && mech.card.length ? mech.card : STANDARD_CARDS[mech?.behaviour] || []);

// What the job is comes first; when, where and the rest come last, always in the same order
const FIRST = ['what', 'items'];

/** "Sweeping & mopping, utensils, dusting; booked by the hour": what a provider does, as tasks to tap. */
const jobsOffered = (services) => String(services || '').split(/\s*;\s*/)[0].split(/\s*,\s*/).map((x) => x.trim())
  .filter((x) => x.length > 2 && x.length <= 32).map((x) => x[0].toUpperCase() + x.slice(1)).slice(0, 8);

/**
 * The card of one provider category, as the resident gets it.
 * @param {{card?: Array, services?: string}} pc  its own details, and changes to the standard ones (same key)
 * @param {object} mech  the mechanism that fulfils it now
 * @param {object} [home]  its usual mechanism, when a Habrio Assistant does it instead this time
 * @param {boolean} [all]  keep the ones that are switched off (for the admin)
 * @returns {Array<{key, label, type, options?, level, required, standard}>}
 */
export function cardFor(pc, mech, home = mech, { all = false } = {}) {
  const own = Array.isArray(pc?.card) ? pc.card : [];
  const switched = Boolean(home) && home.code !== mech.code;
  const standard = standardCard(mech);
  const usual = switched ? standardCard(home) : [];
  const changed = (f) => ({ ...f, ...Object.fromEntries(Object.entries(own.find((o) => o.key === f.key) || {}).filter(([, v]) => v !== undefined && v !== '')) });

  const job = own.filter((f) => f.type && ![...standard, ...usual].some((s) => s.key === f.key));
  // A shop's list is still the job when an Assistant gets it instead
  const list = usual.filter((f) => f.key === 'items' && !standard.some((s) => s.key === 'items'));
  let rest = standard.map((f) => ({ ...changed(f), standard: true }));
  if (mech.behaviour === 'custom_request') {
    // A necessary detail of its own already says what to do, and something done at home needs no address
    const says = [...list, ...job].some((f) => f.level === 'necessary');
    rest = rest.map((f) => ((f.key === 'what' && says) || (f.key === 'where' && switched) ? { ...f, level: 'off' } : f));
  }
  return [...rest.filter((f) => FIRST.includes(f.key)), ...list.map((f) => ({ ...changed(f), standard: true })), ...job, ...rest.filter((f) => !FIRST.includes(f.key))]
    .map((f) => {
      const level = LEVELS[f.level] ? f.level : 'optional';
      const options = f.options?.length ? f.options : f.type === 'items' && ['tasks', 'services'].includes(f.key) ? jobsOffered(pc?.services) : null;
      return { key: f.key, label: f.label || f.key, type: f.type, ...(options?.length ? { options } : {}), level, required: ['necessary', 'on_card'].includes(level), standard: Boolean(f.standard) };
    })
    .filter((f) => all || f.level !== 'off');
}

/** What a detail is called in a list of things still needed: "Which day", "What time". */
export const nameOf = (f) => String(f.label).replace(/\s*\(.*\)/, '').replace(/\?$/, '').trim();

/** The details still missing. A photo of a shopping list or a prescription is the list. */
export function missingIn(card, values, { photos: pics = [], level = null } = {}) {
  const shop = card.some((f) => f.key === 'payment');
  return card.filter((f) => (level ? f.level === level : f.required) && isEmpty(values?.[f.key]) && !(pics.length && (f.type === 'photo' || (shop && f.key === 'items'))));
}

// ---------------------------------------------------------------------------------------------------
// The day, and then the time
// ---------------------------------------------------------------------------------------------------

const IST = 'Asia/Kolkata';
export const todayIST = (offsetDays = 0, now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date(now + offsetDays * 86400000));
const hourIST = (now) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(now)).split(':').map(Number); return h + m / 60; };

/** When a time window ends, as an hour of the day: "Morning (8 am–12 pm)" is 12, "Evening (4–8 pm)" is 20. Null when it names none. */
const endsAt = (option) => {
  const m = String(option).match(/[–-]\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)/i);
  return m ? (Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0) + Number(m[2] || 0) / 60 : null;
};
const SOON = /as soon as possible/i;

/** The times that can be picked for a day: none before a day is chosen; what is left of today; "as soon as possible" only today. */
export function timesFor(options = [], date, now = Date.now()) {
  if (!date || date < todayIST(0, now)) return [];
  if (date > todayIST(0, now)) return options.filter((o) => !SOON.test(o));
  return options.filter((o) => SOON.test(o) || endsAt(o) === null || endsAt(o) > hourIST(now));
}

/** A time that does not go with the chosen day is dropped. Without a day, a time the resident mentioned waits for one. */
export function settleTime(card, values, { strict = false, now = Date.now() } = {}) {
  const f = card.find((x) => x.key === 'time_window');
  const linked = card.some((x) => x.key === 'preferred_date');
  if (!f || !linked || isEmpty(values?.time_window) || (isEmpty(values.preferred_date) && !strict)) return values;
  if (timesFor(f.options, values.preferred_date, now).includes(values.time_window)) return values;
  const { time_window: gone, ...rest } = values;
  return rest;
}

/** A value as a person would read it: "Today", "Tomorrow", "Thu, 18 Dec", a list joined with commas. A note that is kept says the date itself. */
export function readable(f, v, { relative = true } = {}) {
  if (Array.isArray(v)) return v.filter(Boolean).join(', ');
  if (f?.type !== 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
  if (relative && v === todayIST(0)) return 'Today';
  if (relative && v === todayIST(1)) return 'Tomorrow';
  const d = new Date(`${v}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

// ---------------------------------------------------------------------------------------------------
// The way to the card
// ---------------------------------------------------------------------------------------------------

/**
 * How each behaviour works in the chat unless the admin changed it (Admin → Fulfilment mechanisms). A field left empty
 * in the database means "use this", so a new mechanism works at once and the defaults can improve without a data change.
 */
export const POLICY_DEFAULTS = {
  live_booking: {
    max_questions: 2,
    conversation_rules: 'Habrio books a vetted provider when the resident asks for it and confirms. The provider only needs to know enough to come prepared: the problem or the tasks. When it helps, give one safe quick tip first (close the valve, switch off the MCB).',
    card_lead_in: 'Here is your booking, filled in from our chat. Check it and tap Confirm.', confirm_label: 'Confirm booking', now_label: 'Book now',
    soft_offer: 'Want me to book it?', supply_check: 'none',
  },
  provider_request: {
    max_questions: 2,
    conversation_rules: 'The Habrio Assistant finds a suitable provider within a day or two and sets up a call or visit. Only the basics are needed to start the search. Themes, designs, colours and menus are for the meeting with the provider: note them if the resident brings them up.',
    card_lead_in: 'Here is your request. Check it and send it: your Habrio Assistant will find the right person.', confirm_label: 'Send request', now_label: 'Send request now',
    soft_offer: 'Want me to ask your Habrio Assistant to find someone?', supply_check: 'none',
  },
  shop_delivery: {
    max_questions: 1,
    conversation_rules: 'Partner shops deliver this as soon as it is ordered. The list of items is the only thing that matters: never ask for a day or a time. Payment is chosen when ordering.',
    card_lead_in: 'Here is your order. Check the list and place it.', confirm_label: 'Place order', now_label: 'Order now',
    soft_offer: 'Want me to put an order together?', supply_check: 'shops',
  },
  self_serve: {
    max_questions: 0,
    conversation_rules: 'Habrio does not book this: the resident goes to a place nearby, and the places are the answer. A Habrio Assistant can do it for them if they would rather not go.',
    card_lead_in: '', confirm_label: '', now_label: '', soft_offer: '', supply_check: 'places',
  },
  custom_request: {
    max_questions: 2,
    conversation_rules: 'A Habrio Assistant does this personally. First judge whether an Assistant can really do it: nearby (about 10 km), legal, safe, within a day or two, and not professional advice.',
    card_lead_in: 'Here is your request for a Habrio Assistant. Check it and send it across.', confirm_label: 'Send to a Habrio Assistant', now_label: 'Arrange it now',
    soft_offer: 'Want a Habrio Assistant to take it up?', supply_check: 'none',
  },
  emergency: { max_questions: 0, conversation_rules: '', card_lead_in: '', confirm_label: '', now_label: '', soft_offer: '', supply_check: 'none' },
};

/** The rules of one mechanism: what the admin set, and the default for anything left empty. */
export function policyFor(mech) {
  const base = POLICY_DEFAULTS[mech?.behaviour] || POLICY_DEFAULTS.custom_request;
  const out = { ...base, fallback_mechanism: mech?.fallback_mechanism || null, handover_template: mech?.handover_template || '' };
  for (const k of Object.keys(base)) if (!isEmpty(mech?.[k])) out[k] = mech[k];
  out.max_questions = Math.max(0, Math.min(4, Number(out.max_questions) || 0));
  return out;
}

/**
 * The one decision of the Booking path. The card opens when the resident asks for it ("Book now", "send a plumber") and
 * never by itself. Until then Habrio asks for what is necessary, all of it in one message, and then offers to book.
 * @param {object} p
 * @param {Array} p.card   cardFor()
 * @param {object} p.slots  what is known
 * @param {Array} [p.photos]
 * @param {{total?: number, fields?: object}} p.asked  how often Habrio asked about this need, in all and per detail
 * @param {number} p.max     the mechanism's cap
 * @param {boolean} p.goAhead  the resident asked to book
 * @returns {{step: 'open_card'|'ask_details'|'offer', reason: string, missing: Array}}
 */
export function decide({ card, slots, photos: pics = [], asked = {}, max = 2, goAhead = false }) {
  const missing = missingIn(card, slots, { photos: pics, level: 'necessary' });
  if (goAhead) return { step: 'open_card', reason: missing.length ? 'go_ahead' : 'go_ahead_complete', missing };
  if (!missing.length) return { step: 'offer', reason: 'all_necessary_known', missing };
  if ((asked.total || 0) >= max) return { step: 'offer', reason: 'cap_reached', missing };
  if (missing.every((m) => (asked.fields?.[m.key] || 0) >= 2)) return { step: 'offer', reason: 'asked_twice', missing };
  return { step: 'ask_details', reason: 'necessary_missing', missing };
}

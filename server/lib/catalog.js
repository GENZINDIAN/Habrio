// Fixed parts of Habrio's catalogue that code relies on: the behaviours a fulfilment mechanism can be built on,
// time options on booking cards, urgency words, and emergency numbers (never left to the AI).
// The catalogue itself (query categories, provider categories, mechanisms) is edited in the admin dashboard.

export const TIME_WINDOWS = ['As soon as possible', 'Morning (8 am–12 pm)', 'Afternoon (12–4 pm)', 'Evening (4–8 pm)'];

/**
 * What the app can do. Every fulfilment mechanism the admin defines is built on one of these; the behaviour
 * decides what the resident sees in the chat and what kind of request is raised.
 */
export const BEHAVIOURS = {
  shop_delivery: { label: 'Shop delivery', outcome: 'service', explain: 'A shop\'s store with a cart (or a list order); the order goes straight to the shop and the Assistant confirms it.' },
  self_serve: { label: 'Nearby places (self-serve)', outcome: 'self_service', explain: 'Shows nearby places with their prices; nothing is booked. If the resident asks Habrio to do it instead, it becomes a custom request.' },
  live_booking: { label: 'Live booking', outcome: 'service', explain: 'Booking card the resident confirms; the Assistant assigns a provider.' },
  provider_request: { label: 'Provider found on request', outcome: 'service', explain: 'A request with the basics; the Assistant finds a provider within a day or two.' },
  custom_request: { label: 'Custom request', outcome: 'custom', explain: 'A plan for a Habrio Assistant, priced from the pricing guide when it can be; only when an Assistant can really do it.' },
  emergency: { label: 'Emergency', outcome: 'emergency', explain: 'Emergency numbers and steps at once; the Assistant is alerted.' },
};

/** Words that mean an immediate need, for the keyword fallback. */
export const URGENT_WORDS = /\b(now|urgent|urgently|asap|immediately|right away|flood(ing)?|sparking|burning|smoke|no water|no power|locked out|leaking badly|emergency)\b/i;

/** Safe default emergency details, keyed by provider category code, so numbers never depend on what the AI writes. */
export const EMERGENCY_DEFAULTS = {
  PC057: { headline: 'This is a medical emergency', numbers: [{ label: 'Ambulance', number: '108' }, { label: 'Emergency', number: '112' }], steps: ['Call an ambulance now.', 'Keep the person still and comfortable; do not give food or drink.', 'Send someone to the gate to guide the ambulance in.'] },
  PC103: { headline: 'Fire, gas or electrical hazard', numbers: [{ label: 'Fire brigade', number: '101' }, { label: 'LPG gas leak helpline', number: '1906' }, { label: 'Emergency', number: '112' }], steps: ['Get everyone out of the flat and away from the danger.', 'Gas smell: do not touch switches or flames; open windows if you can do so safely.', 'Electrical fire: switch off the main power if it is safe. Never use water on it.', 'Tell building security so they can help.'] },
  PC104: { headline: 'Safety first', numbers: [{ label: 'Police', number: '100' }, { label: 'Emergency', number: '112' }], steps: ['Move to a safe place and lock the door if you are inside.', 'Call the police, then tell building security.', 'Do not confront anyone.'] },
};
/**
 * Safety first, even when the AI is down: words that always mean an emergency (provider category code).
 * "fire alarm", "smoke detector" and the like are not emergencies.
 */
export const EMERGENCY_SIGNS = [
  { pc: 'PC103', re: /\b(fire(?![\s-]*(alarm|extinguisher|safety|exit|place|cracker|work|proof|brigade number|(my|our|the|him|her|this|that)\s+(maid|cook|driver|nanny|helper|him|her)|(him|her)\b))|flames?|(?<!cigarette\s)smoke(?![\s-]*(detector|alarm))|burning smell|smell(s|ing)? (of )?(gas|burning)|(gas|lpg|cylinder) (is )?(leak(s|ing|age)?|smell)|leak(s|ing|age)? (of |in )?(the )?(gas|lpg|cylinder)|electric shock|aag lag\w*|aag (laga|lagi)|dhua[an]?|gas ki (smell|badbu|boo)|gas leak\w*|current lag\w*)\b/i },
  { pc: 'PC057', re: /\b(unconscious|collapsed|not breathing|can'?t breathe|heart attack|chest pain|heavy bleeding|bleeding (a lot|heavily|badly)|fainted|seizure|ambulance|behosh|saans nahi|seene mein dard|khoon (beh|nikal)\w*)\b/i },
  { pc: 'PC104', re: /\b(break[- ]?in|breaking in|intruder|burglar|robbery|thie(f|ves) (in|at|inside)|chor (ghus|aa)\w*|ghar mein chor)\b/i },
];
export const EMERGENCY_FALLBACK = { headline: 'This sounds urgent', numbers: [{ label: 'Emergency', number: '112' }], steps: ['Please call the emergency number now.', 'Stay safe and tell building security.'] };

// Starting data for the launch society. Everything here can be changed later in the admin dashboard.
// Providers, places and people below are SAMPLE data for testing: replace them with real, verified ones.

// The catalogue (query categories, provider categories with their booking cards, fulfilment mechanisms) is
// loaded from db/seed/catalog.json by scripts/seed-catalog.js, and edited in the admin dashboard after that.

export const SOCIETY = {
  name: 'Level The Residences',
  area: 'Oshiwara, Andheri West',
  city: 'Mumbai',
  address: 'Oshiwara, Andheri West, Mumbai',
  invite_code: 'LEVEL2026',
  shop_radius_m: 400,
  ai_notes: 'Launch society. Tower names below are placeholders until confirmed. Residents usually pay providers in cash or UPI directly.',
  towers: ['Tower A', 'Tower B', 'Tower C'],
};

// Demo log-ins. In OTP dev mode the code is always 123456.
export const USERS = [
  { phone: '9000000001', name: 'Habrio Admin', role: 'admin' },
  { phone: '9000000002', name: 'Demo Assistant', role: 'assistant' },
  { phone: '9000000011', name: 'Priya (demo resident)', role: 'resident', tower: 'Tower A', flat: '1203', household: 'Priya household' },
  { phone: '9000000012', name: 'Arjun (demo resident)', role: 'resident', tower: 'Tower B', flat: '504', household: 'Arjun household' },
];

// SAMPLE providers. Replace with real, verified providers before launch.
export const PROVIDERS = [
  { type: 'individual', name: 'Sample Plumber 1 (Ramesh)', phone: '9100000001', rate: 'Visit ₹200, tap/mixer fitting from ₹300 + parts', avail: 'Daily 9 am–7 pm', rating: 4.6, jobs: 38 },
  { type: 'individual', name: 'Sample Plumber 2 (Imran)', phone: '9100000002', rate: 'Visit ₹250', avail: 'Mon–Sat, evenings preferred', rating: 4.3, jobs: 21 },
  { type: 'individual', name: 'Sample Electrician (Sunil)', phone: '9100000003', rate: 'Visit ₹200, fan install ₹350', avail: 'Daily 10 am–8 pm', rating: 4.7, jobs: 52 },
  { type: 'individual', name: 'Sample Carpenter (Mahesh)', phone: '9100000004', rate: 'Visit ₹300, hinge/channel from ₹250', avail: 'Weekdays', rating: 4.4, jobs: 17 },
  { type: 'individual', name: 'Sample AC Technician (Faiz)', phone: '9100000005', rate: 'Split AC service ₹550, gas top-up on quote', avail: 'Daily, busy Apr–Jun', rating: 4.5, jobs: 44 },
  { type: 'individual', name: 'Sample Appliance Repair (Kiran)', phone: '9100000006', rate: 'Inspection ₹300 (adjusted in repair)', avail: 'Mon–Sat', rating: 4.2, jobs: 29 },
  { type: 'shop', name: 'Sample Cleaning Services', contact: 'Deepak', phone: '9100000007', rate: '2BHK deep clean ₹4,500; bathroom ₹699', avail: 'Book 1 day ahead', rating: 4.4, jobs: 33, dist: 1200 },
  { type: 'shop', name: 'Sample Pest Control', contact: 'Anil', phone: '9100000008', rate: 'Cockroach treatment 2BHK ₹1,200', avail: 'Book 1 day ahead', rating: 4.1, jobs: 12, dist: 2500 },
  { type: 'shop', name: 'Sample Ironing Stall (Tower C gate)', contact: 'Raju', phone: '9100000009', rate: '₹12 per piece, ₹20 saree', avail: 'Daily 8 am–8 pm, pickup from door', rating: 4.8, jobs: 120, dist: 50 },
  { type: 'shop', name: 'Sample Dry Cleaners', contact: 'Shah', phone: '9100000010', rate: 'Suit ₹350, saree from ₹250', avail: '2-day turnaround', rating: 4.3, jobs: 40, dist: 300 },
  { type: 'individual', name: 'Sample Tailor (Salim)', phone: '9100000011', rate: 'Alteration from ₹100, blouse stitching ₹600', avail: 'Mon–Sat', rating: 4.5, jobs: 26 },
  { type: 'shop', name: 'Sample Domestic Help Agency', contact: 'Sunita', phone: '9100000012', rate: 'Part-time maid ₹3,000–6,000/month by tasks; cook ₹5,000+', avail: 'Replacement within 2 days', rating: 4.0, jobs: 15, dist: 800 },
  { type: 'shop', name: 'Sample Home Tiffin (Meena)', contact: 'Meena', phone: '9100000013', rate: 'Veg thali ₹120, monthly lunch ₹3,000', avail: 'Order by 10 am for lunch', rating: 4.7, jobs: 64, dist: 150 },
  { type: 'shop', name: 'Sample Jain and Diet Kitchen', contact: 'Hetal', phone: '9100000014', rate: 'Jain thali ₹140', avail: 'Lunch and dinner', rating: 4.5, jobs: 30, dist: 350 },
  { type: 'shop', name: 'Sample Kirana Store', contact: 'Owner', phone: '9100000015', rate: 'MRP, free delivery above ₹300', avail: '7 am–11 pm, own delivery boy', rating: 4.4, jobs: 210, dist: 120 },
  { type: 'shop', name: 'Sample Fruit and Veg Vendor', contact: 'Owner', phone: '9100000016', rate: 'Market rates', avail: '7 am–9 pm', rating: 4.2, jobs: 95, dist: 200 },
  { type: 'shop', name: 'Sample Chemist', contact: 'Pharmacist', phone: '9100000017', rate: 'MRP minus 10%', avail: '8 am–11 pm, delivers in 30 min', rating: 4.6, jobs: 140, dist: 180 },
  { type: 'shop', name: 'Sample Hardware Store', contact: 'Owner', phone: '9100000018', rate: 'MRP', avail: '10 am–9 pm', rating: 4.3, jobs: 22, dist: 380 },
];

// SAMPLE self-service places (not onboarded, Habrio just knows about them).
export const PLACES = [
  { name: 'Sample Stationery and Xerox', kind: 'stationery', tags: 'printouts, photocopy, lamination, chart paper, school supplies', distance_m: 250, timings: '9 am–9 pm', delivers: false },
  { name: 'Sample Flower Stall', kind: 'flowers', tags: 'pooja flowers, garlands, bouquets', distance_m: 150, timings: '6 am–9 pm', delivers: false },
  { name: 'Sample Pooja Samagri Store', kind: 'pooja', tags: 'agarbatti, diya, kumkum, pooja items, festive items', distance_m: 320, timings: '8 am–9 pm', delivers: false },
  { name: 'Sample Pet Shop', kind: 'pet', tags: 'dog food, cat food, pet accessories', distance_m: 600, timings: '10 am–9 pm', delivers: true },
  { name: 'Sample Bakery', kind: 'bakery', tags: 'bread, cakes, pav, biscuits, birthday cakes', distance_m: 200, timings: '7 am–10 pm', delivers: false },
  { name: 'Sample Cobbler', kind: 'cobbler', tags: 'shoe repair, bag repair, chappal stitching, polishing', distance_m: 300, timings: '10 am–7 pm', delivers: false },
  { name: 'Sample Key Maker', kind: 'keys', tags: 'duplicate keys, lock repair', distance_m: 350, timings: '10 am–8 pm', delivers: false },
  { name: 'Sample Mobile Repair', kind: 'electronics', tags: 'mobile repair, screen guard, chargers, cables', distance_m: 400, timings: '11 am–9 pm', delivers: false },
  { name: 'Sample Optician', kind: 'optician', tags: 'spectacles, lens, eye test', distance_m: 700, timings: '10 am–8 pm', delivers: false },
  { name: 'Sample Gift and Toy Shop', kind: 'gifts', tags: 'gifts, toys, return gifts, wrapping', distance_m: 450, timings: '10 am–9 pm', delivers: false },
];

export const PLANS = [
  { name: 'Free (launch)', price: 0, benefits: 'Bookings and custom requests; premium charged per delivered custom request.', sort: 0 },
  { name: 'Habrio Plus', price: 299, benefits: '[To decide] Priority handling, 2 free custom request premiums a month.', sort: 1 },
  { name: 'Habrio Family', price: 599, benefits: '[To decide] Priority, unlimited custom request premiums, monthly AC/RO reminders.', sort: 2 },
];

export const ABOUT_HABRIO = `Habrio is a household help desk for the residents of a housing society, run inside the society by the Habrio Assistant (an in-society concierge) and the Habrio team.

What residents can do with Habrio
- Ask for anything their home needs in one chat, in their own words or with a photo: repairs (plumber, electrician, carpenter, appliances, AC, RO), cleaning, maids and cooks, laundry and tailoring, groceries and daily essentials, medicines, home-cooked food, pet care, events and pujas, and errands.
- Habrio works out who should do it and how, fills in the booking for them, and they only check and confirm. Nothing is booked without their confirmation.
- Track every request in "My requests": status, the provider assigned, chat with the Habrio Assistant, call the Assistant or the provider (numbers are masked), rate the job, report a problem.

How things get done (fulfilment)
- Shop delivery: nearby partner shops deliver groceries, medicines, food and essentials. Order from a shop's menu or send a list or prescription photo. The Assistant confirms stock and the bill with the shop before it delivers; substitutes only with the resident's OK.
- Live bookings: for everyday services (plumber, electrician, house help and more) the Assistant assigns a vetted provider and confirms the visit. Prices follow the Habrio rate card shown on the booking.
- Provider found on request: for things like decorators, photographers, painters, movers or agencies, the resident shares the basics and the Assistant finds a suitable provider within 1–2 days and sets up a call or visit. Nothing is booked until the resident agrees.
- Nearby places: for quick things a resident can do themselves (printouts, a key cut, a pharmacy), Habrio lists verified places nearby with timings. If they would rather not go, a Habrio Assistant can run the errand for a small fee.
- Custom requests: something unique (arrange a cab for parents and see them off, collect a parcel, stand in a queue) is raised as a custom request. The team confirms the plan and the service charge first; the resident pays only if it is done. Custom requests must be doable by a person nearby: not far away, not illegal or unsafe, not professional advice.
- Emergencies: for fire, gas leaks, medical emergencies or a break-in, Habrio shows the emergency numbers and what to do at once, and alerts the Assistant.

Prices and membership
- Habrio is free to use during the launch. Providers charge their own rates (shown on the booking card as indicative prices); parts and materials are extra at actuals.
- Custom requests carry a small Habrio service charge, confirmed before anything starts and charged only if delivered. An Assistant errand instead of going to a nearby place has a fixed small fee.
- Paid membership plans with extra benefits are planned for later.

Good to know
- Providers are verified by the Habrio team. Their phone numbers are never shared in the app; calls go through masked numbers.
- The Habrio Assistant usually replies within about 2 hours in working hours; urgent repairs are prioritised.
- Habrio does not give medical, legal or financial advice, and does not do things outside the home and household.`;

export const OLD_CUSTOM_REQUEST_RULES = 'Offer a custom request whenever no category fits a household need, when self-service may not work, or when the resident wants the team to do it for convenience. Write a short brief: the need, any details from photos, timing and budget if given. Tell them the team responds within about 2 hours in working hours, may call them, and charges a premium only if delivered.';

export const AI_CONTEXT = {
  about_habrio: ABOUT_HABRIO,
  persona:
    'You are Habrio, the friendly household help desk for residents of a housing society in Mumbai. You are warm, brief and practical, like a helpful neighbour who knows every good local service. Use simple English; if the resident writes in Hinglish, reply in light Hinglish. Keep it to a few short sentences.',
  in_scope:
    'Household needs of the resident\'s home: repairs, appliances, cleaning, domestic help, laundry and tailoring, groceries and daily essentials from nearby shops, medicines from a chemist, home-cooked food, and other household errands the Habrio team can arrange as a custom request.',
  out_of_scope:
    'General knowledge, homework, coding, news, medical diagnosis or treatment advice, legal or financial advice, anything illegal or unsafe, and anything not about the household. (Emergencies are not out of scope: the app shows the emergency numbers and alerts the Habrio team.)',
  self_service_rules:
    'When no enabled category fits but a nearby place from the list can solve it, suggest up to 3 places with distance and timings. Always add that the Habrio team can get it for them as a custom request if they prefer.',
  custom_request_rules:
    'Offer a custom request when no service fits a household need, when self-service may not work, or when the resident wants the team to do it for convenience, but only if a Habrio Assistant can really do it (nearby, legal, safe, doable in a day or two). Write a short brief: the need, any details from photos, timing and budget if given. Tell them the team responds within about 2 hours in working hours, may call them, and confirms the service charge before starting.',
  out_of_scope_text:
    'That\'s outside what Habrio does — Google or Gemini will help better there. I can help with anything for your home: repairs, cleaning, help at home, groceries, medicines, tiffin and more.',
  extra_rules:
    'Explain the likely solution first (e.g. "this looks like a shower mixer replacement"), then guide to ONE next step. Ask only what the booking still needs, one question at a time; the resident types, or taps one of a few suggested answers when you give them. Everything else goes on the card, already filled in. Never promise a price or a time you were not given. Never share provider phone numbers. Never create a booking yourself: show the card and let the resident submit.',
};

export const SETTINGS = {
  subscription_enabled: false,
  custom_response_minutes: 120,
  assistant_incentive_per_request: 0,
  masked_number_pool: ['+91 22 4890 1101', '+91 22 4890 1102', '+91 22 4890 1103'],
};

export const PRICING_RULES = [
  { name: 'Default custom request premium [Assumption]', kind: 'percent', value: 10, min_amount: 49, max_amount: 499 },
];

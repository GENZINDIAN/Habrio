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
  { type: 'individual', name: 'Sample Plumber 1 (Ramesh)', pcs: ['PC005'], phone: '9100000001', rate: 'Visit ₹200, tap/mixer fitting from ₹300 + parts', avail: 'Daily 9 am–7 pm', rating: 4.6, jobs: 38 },
  { type: 'individual', name: 'Sample Plumber 2 (Imran)', pcs: ['PC005'], phone: '9100000002', rate: 'Visit ₹250', avail: 'Mon–Sat, evenings preferred', rating: 4.3, jobs: 21 },
  { type: 'individual', name: 'Sample Electrician (Sunil)', pcs: ['PC006'], phone: '9100000003', rate: 'Visit ₹200, fan install ₹350', avail: 'Daily 10 am–8 pm', rating: 4.7, jobs: 52 },
  { type: 'individual', name: 'Sample Carpenter (Mahesh)', pcs: ['PC007', 'PC008'], phone: '9100000004', rate: 'Visit ₹300, hinge/channel from ₹250', avail: 'Weekdays', rating: 4.4, jobs: 17 },
  { type: 'individual', name: 'Sample AC Technician (Faiz)', pcs: ['PC011', 'PC019'], phone: '9100000005', rate: 'Split AC service ₹550, gas top-up on quote', avail: 'Daily, busy Apr–Jun', rating: 4.5, jobs: 44 },
  { type: 'individual', name: 'Sample Appliance Repair (Kiran)', pcs: ['PC012', 'PC013', 'PC014', 'PC016', 'PC017'], phone: '9100000006', rate: 'Inspection ₹300 (adjusted in repair)', avail: 'Mon–Sat', rating: 4.2, jobs: 29 },
  { type: 'shop', name: 'Sample Cleaning Services', pcs: ['PC020', 'PC021', 'PC022', 'PC024'], contact: 'Deepak', phone: '9100000007', rate: '2BHK deep clean ₹4,500; bathroom ₹699', avail: 'Book 1 day ahead', rating: 4.4, jobs: 33, dist: 1200 },
  { type: 'shop', name: 'Sample Pest Control', pcs: ['PC023'], contact: 'Anil', phone: '9100000008', rate: 'Cockroach treatment 2BHK ₹1,200', avail: 'Book 1 day ahead', rating: 4.1, jobs: 12, dist: 2500 },
  { type: 'shop', name: 'Sample Ironing Stall (Tower C gate)', pcs: ['PC042'], contact: 'Raju', phone: '9100000009', rate: '₹12 per piece, ₹20 saree', avail: 'Daily 8 am–8 pm, pickup from door', rating: 4.8, jobs: 120, dist: 50 },
  { type: 'shop', name: 'Sample Dry Cleaners', pcs: ['PC043'], contact: 'Shah', phone: '9100000010', rate: 'Suit ₹350, saree from ₹250', avail: '2-day turnaround', rating: 4.3, jobs: 40, dist: 300 },
  { type: 'individual', name: 'Sample Tailor (Salim)', pcs: ['PC044'], phone: '9100000011', rate: 'Alteration from ₹100, blouse stitching ₹600', avail: 'Mon–Sat', rating: 4.5, jobs: 26 },
  { type: 'shop', name: 'Sample Domestic Help Agency', pcs: ['PC002', 'PC003', 'PC004'], contact: 'Sunita', phone: '9100000012', rate: 'Part-time maid ₹3,000–6,000/month by tasks; cook ₹5,000+', avail: 'Replacement within 2 days', rating: 4.0, jobs: 15, dist: 800 },
  { type: 'shop', name: 'Sample Home Tiffin (Meena)', pcs: ['PC034', 'PC035'], contact: 'Meena', phone: '9100000013', rate: 'Veg thali ₹120, monthly lunch ₹3,000', avail: 'Order by 10 am for lunch', rating: 4.7, jobs: 64, dist: 150 },
  { type: 'shop', name: 'Sample Jain and Diet Kitchen', pcs: ['PC034'], contact: 'Hetal', phone: '9100000014', rate: 'Jain thali ₹140', avail: 'Lunch and dinner', rating: 4.5, jobs: 30, dist: 350 },
  { type: 'shop', name: 'Sample Kirana Store', pcs: ['PC025', 'PC027', 'PC030', 'PC031'], contact: 'Owner', phone: '9100000015', rate: 'MRP, free delivery above ₹300', avail: '7 am–11 pm, own delivery boy', rating: 4.4, jobs: 210, dist: 120 },
  { type: 'shop', name: 'Sample Fruit and Veg Vendor', pcs: ['PC026'], contact: 'Owner', phone: '9100000016', rate: 'Market rates', avail: '7 am–9 pm', rating: 4.2, jobs: 95, dist: 200 },
  { type: 'shop', name: 'Sample Chemist', pcs: ['PC037'], contact: 'Pharmacist', phone: '9100000017', rate: 'MRP minus 10%', avail: '8 am–11 pm, delivers in 30 min', rating: 4.6, jobs: 140, dist: 180 },
  { type: 'shop', name: 'Sample Hardware Store', pcs: ['PC038'], contact: 'Owner', phone: '9100000018', rate: 'MRP', avail: '10 am–9 pm', rating: 4.3, jobs: 22, dist: 380 },
  { type: 'shop', name: 'Sample Meat and Fish Shop', pcs: ['PC028'], contact: 'Owner', phone: '9100000019', rate: 'Market rates; cleaning and cutting free', avail: '8 am–9 pm, delivers in 45 min', rating: 4.5, jobs: 80, dist: 450 },
];

// What the sample shops sell, and their delivery rules: [section, item, unit, price, a line about it]. Prices are SAMPLES.
export const SHOP_MENUS = {
  'Sample Kirana Store': { rules: 'Delivers within 30 minutes. Free delivery above ₹300.', items: [
    ['Staples', 'Atta', '5 kg', 265],
    ['Staples', 'Basmati rice', '1 kg', 140],
    ['Staples', 'Toor dal', '1 kg', 170],
    ['Staples', 'Sunflower oil', '1 L', 145],
    ['Dairy and bakery', 'Toned milk', '1 L', 60, 'Pouch, delivered chilled'],
    ['Dairy and bakery', 'Brown bread', '400 g', 50, 'Fresh today'],
    ['Dairy and bakery', 'Eggs', '12 pcs', 96, 'Farm fresh, tray of 12'],
    ['Dairy and bakery', 'Paneer', '200 g', 90, 'Fresh, soft'],
  ] },
  'Sample Fruit and Veg Vendor': { rules: 'Vegetables sourced each morning.', items: [
    ['Vegetables', 'Onion', '1 kg', 40],
    ['Vegetables', 'Tomato', '1 kg', 45],
    ['Vegetables', 'Potato', '1 kg', 35],
    ['Vegetables', 'Coriander', '1 bunch', 15],
    ['Fruits', 'Banana', '12 pcs', 60],
    ['Fruits', 'Apple', '1 kg', 180],
  ] },
  'Sample Chemist': { rules: 'Prescription medicines only against a prescription photo.', items: [
    ['Everyday', 'ORS sachets', '4 pack', 90, 'Orange flavour'],
    ['Everyday', 'Antiseptic liquid', '250 ml', 140],
    ['Everyday', 'Adhesive bandages', '20 pcs', 60],
    ['Baby care', 'Diapers (M)', '30 pcs', 450],
  ] },
  'Sample Home Tiffin (Meena)': { rules: 'Order lunch by 10 am and dinner by 4 pm.', items: [
    ['Meals', 'Veg thali', '1 plate', 120, 'Dal, sabzi, rice, 3 chapatis, salad'],
    ['Meals', 'Mini meal', '1 box', 90, 'Dal, sabzi, 2 chapatis'],
    ['Extras', 'Chapati', '4 pcs', 40],
    ['Extras', 'Gulab jamun', '2 pcs', 50],
  ] },
  'Sample Meat and Fish Shop': { rules: 'Fresh stock every morning. Cleaning and cutting are free: the resident can ask for curry cut, boneless or whole in the note.', items: [
    ['Fish', 'Rohu fish (curry cut)', '500 g', 180, 'Freshwater, cleaned and cut'],
    ['Fish', 'Pomfret', '500 g', 450, 'Whole, cleaned'],
    ['Fish', 'Prawns (cleaned)', '250 g', 260, 'Deveined, ready to cook'],
    ['Chicken', 'Chicken curry cut', '500 g', 160, 'With skin, fresh'],
    ['Chicken', 'Boneless chicken', '500 g', 240, 'Breast, cubed'],
    ['Mutton', 'Mutton curry cut', '500 g', 420, 'Goat, fresh'],
    ['Eggs', 'Eggs', '6 pcs', 48, 'Farm fresh'],
  ] },
};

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

// What some of those places charge: [section, item, unit, price].
export const PLACE_ITEMS = {
  'Sample Key Maker': [
    ['Keys', 'Duplicate key (ordinary)', 'per key', 60],
    ['Keys', 'Duplicate key (dimple / computer)', 'per key', 250],
    ['Locks', 'Lock repair', 'per lock', 150],
  ],
  'Sample Cobbler': [
    ['Repairs', 'Sole stitching', 'per pair', 120],
    ['Repairs', 'New heel tips', 'per pair', 80],
    ['Repairs', 'Bag zip replacement', 'per zip', 150],
    ['Care', 'Shoe polish', 'per pair', 40],
  ],
  'Sample Stationery and Xerox': [
    ['Printing', 'Printout (black and white)', 'per page', 3],
    ['Printing', 'Printout (colour)', 'per page', 15],
    ['Printing', 'Photocopy', 'per page', 2],
    ['Finishing', 'Lamination (A4)', 'per sheet', 30],
    ['Finishing', 'Spiral binding', 'per book', 50],
  ],
  'Sample Mobile Repair': [
    ['Accessories', 'Tempered glass screen guard', 'per phone', 200],
    ['Accessories', 'Charging cable', '1 m', 250],
    ['Repairs', 'Screen replacement', 'by model', null],
  ],
  'Sample Flower Stall': [
    ['Puja', 'Loose flowers', '250 g', 60],
    ['Puja', 'Marigold garland', 'per piece', 80],
    ['Gifting', 'Bouquet', 'small', 350],
  ],
};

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

export const AI_CONTEXT = {
  about_habrio: ABOUT_HABRIO,
  persona:
    'You are Habrio, the friendly household help desk for residents of a housing society in Mumbai. You are warm, brief and practical, like a helpful neighbour who knows every good local service. Use simple English; if the resident writes in Hinglish, reply in light Hinglish. Keep it to a few short sentences.',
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

// Starting content for the catalogue, written for the AI. Everything here is edited later in the admin
// dashboard (Query categories, Fulfilment mechanisms, Nearby places). scripts/seed-v3.js fills it into an
// existing database where the fields are still empty; a fresh install gets it through db/seed/catalog.json.

/**
 * Query categories: how a conversation in each area usually goes and how to find the right provider category
 * ("ai_context"), and what to say about needs no provider category covers: "coming_soon" (Habrio is adding it;
 * suggest what to do meanwhile) and "not_offered" (Habrio does not do it; suggest where to go instead).
 * One need per line, "need — what to suggest".
 */
export const QC_CONTENT = {
  QC01: {
    ai_context: 'Residents often just say "I need a maid" or "need a cook". Who comes depends on three things: a one-off today or a regular arrangement; cleaning or cooking; a few hours a day or full-time/live-in. One-off help for a few hours (guests coming, cleaning up after a party) is Instant House Help. Regular daily sweeping, mopping, utensils is a Part-time Maid. Daily cooking is a Part-time Cook. Someone full-time or living in is the agency search. Ask about their routine in plain words (what needs doing, how often, morning or evening), never about category names. Family size, pets and veg/non-veg matter to helpers: bring them up once the right helper is clear.',
    coming_soon: '',
    not_offered: 'Paying the helper\'s salary or drawing up an employment contract — agree these directly with the helper or the agency',
  },
  QC02: {
    ai_context: 'Something at home is broken or needs fixing. Work out the trade from the symptom: water, taps, drains, flush, motor → Plumber; switches, MCB tripping, fans, lights, wiring → Electrician; doors, hinges, drawers, furniture → Carpenter; drilling, hanging a TV, frames, curtains, several small jobs → Handyman; keys and locks → the key maker nearby; window glass, sliding windows, mosquito or balcony nets → Glass & nets. A photo usually settles it: ask for one when the description is vague. Give a quick safety tip first when it helps (close the valve under the sink, switch off the MCB). Bathroom renovation, concealed pipes or full rewiring belong to Home Improvement.',
    coming_soon: '',
    not_offered: 'Repairs to the society\'s common areas (lift, building pipes, common wiring) — raise it with the society office',
  },
  QC03: {
    ai_context: 'An appliance is not working or is due for service. Find out which appliance if it is unclear, then what is happening (not cooling, not spinning, leaking, an error code) and the brand. If it is still under brand warranty, suggest calling the brand\'s service centre first (free under warranty) and offer Habrio if it is out of warranty or they prefer. Installing a new appliance or uninstalling one for a move is New Appliance Installation. Phones and laptops go to the repair shop nearby.',
    coming_soon: '',
    not_offered: 'Repairs under brand warranty — the brand\'s service centre does them free; call their customer care\nBuying a new appliance — a showroom or an online store; Habrio can install it once it arrives',
  },
  QC04: {
    ai_context: 'Deep or special cleaning, not daily sweeping (that is a maid). Tell apart by what is to be cleaned: the whole home (moving in or out, a festival, after renovation) → Home Deep Cleaning; only the kitchen or bathrooms → Kitchen & Bathroom Cleaning; sofa, carpets, mattresses, curtains → Sofa, Carpet & Mattress; insects or rodents → Pest Control (ask which pest, and whether small children, pets or elders are at home); the flat\'s own water tank → Water Tank Cleaning. Flat size (1, 2 or 3 BHK) decides the size of the job: ask it once the service is clear.',
    coming_soon: '',
    not_offered: 'Cleaning or fumigating the society\'s common areas — the society office arranges it',
  },
  QC05: {
    ai_context: 'Groceries and daily things delivered from shops nearby. The resident can open a shop\'s store in the app, add items to a cart and order, or just type their list and you put it in carts. Tell apart: staples, packaged food, household and personal care, and a one-off packet of milk, bread or eggs → Grocery & Kirana; fresh fruit and vegetables → Fruit & Veg vendor; milk, bread and eggs delivered every morning → Dairy subscription; chicken, mutton, fish and seafood → Meat, Fish & Eggs shop; cakes and sweets → Bakery; flowers and puja items → Flowers & Puja Samagri; 20-litre water cans → Drinking Water Cans. A list that spans kinds of shop ("milk, eggs and fish") is one need per kind of shop, each with its own cart: never a Buy on Behalf errand. Never ask for a delivery time or payment: the order screen has them.',
    coming_soon: '',
    not_offered: 'Delivery from shops far away or from quick-commerce stores — Blinkit, Zepto or Swiggy Instamart',
  },
  QC06: {
    ai_context: 'Ready food. Tell apart by when and how much: a meal or snack now from a local outlet → Food Shops & Local Restaurants; regular lunch or dinner on a plan (daily, Jain, diet) → Tiffin; a custom cake or a special dish ordered a day ahead → Home Bakers & Home Chefs; food for a party of 15 or more → Event Catering. Recipes, meal ideas or a weekly meal plan you can give right here in the chat; then offer a tiffin or a cook if it helps.',
    coming_soon: '',
    not_offered: 'Restaurants outside the area — Swiggy or Zomato',
  },
  QC07: {
    ai_context: 'Medicines and health products from a chemist nearby. Prescription medicines need a photo of a valid prescription: ask for it. Everyday items, baby care and health devices can be picked from the chemist\'s store in the app. Never say which medicine or dose to take: for that, they should ask their doctor or the pharmacist. Someone seriously unwell right now is an emergency.',
    coming_soon: '',
    not_offered: 'Advice on which medicine or dose to take — please ask your doctor or the pharmacist\nAn online doctor consultation — Practo, Apollo 24|7 or Tata 1mg',
  },
  QC08: {
    ai_context: 'Things to buy for the home or for school. Bulbs, switches, taps, fittings, tools, paint → Hardware & Electrical store (fitting it is a separate Electrician or Plumber visit: offer it after); printouts, photocopies, school and project supplies → Stationery & Xerox; pet food and litter → Pet Supplies; gifts, toys, balloons, return gifts → the gift shop nearby. If they need both the part and someone to fit it, sort out the part first, then offer the technician.',
    coming_soon: '',
    not_offered: '',
  },
  QC09: {
    ai_context: 'Clothes care. Only pressing → Ironing (the istriwala picks up from the door); washing or dry cleaning (suits, sarees, blankets, curtains) → Laundry & Dry Cleaning; alterations or stitching → Tailor; shoes and bags → the cobbler nearby. Once the service is clear, ask roughly how many pieces and anything delicate.',
    coming_soon: '',
    not_offered: 'Designer or bridal outfits — a designer boutique',
  },
  QC10: {
    ai_context: 'Beauty and wellness. At home for women (waxing, facial, threading, haircut) → Salon at Home – Women; for men (haircut, beard, facial) → Salon at Home – Men; a massage → Massage & Spa at Home (same-gender therapist); bridal or party makeup and mehendi → Makeup & Mehendi; if they would rather go out → a salon or parlour nearby. Services at home need a few hours\' notice.',
    coming_soon: 'A salon or spa visit at home within the next couple of hours — book one at home for later today or tomorrow, or visit a salon nearby',
    not_offered: '',
  },
  QC11: {
    ai_context: 'Health help at home, never medical advice. Injections, dressings, care after surgery or a bedside attendant → Nurse & Medical Attendant; rehab or pain sessions → Physiotherapy; blood or urine tests at home → Lab Test at Home; a wheelchair, hospital bed or oxygen concentrator → Medical Equipment Rental. Do not diagnose or suggest medicines. Chest pain, trouble breathing, unconsciousness or heavy bleeding is an emergency: route to it at once.',
    coming_soon: '',
    not_offered: 'A doctor\'s consultation, at home or online — Practo, Apollo 24|7 or your family doctor (in an emergency, call 108)\nMedical advice or a diagnosis — please speak to a doctor',
  },
  QC12: {
    ai_context: 'Help for elderly parents. Someone with them through the day or living in (mobility, hygiene, meals, medicine reminders) → Elder Care Attendant; occasional visits, company, or taking them to the doctor or the bank → Elder Companion & Errand Visits. Children living away often want regular check-ins on their parents: that is the companion service. Nursing procedures (injections, dressings) are for a Nurse.',
    coming_soon: '',
    not_offered: 'Admission to an old-age home or assisted living — visit and compare the places directly',
  },
  QC13: {
    ai_context: 'Help with children. A few hours or an evening → Babysitter; a full-time nanny, or a japa maid for a newborn and the mother → Nanny / Japa agency search; a daycare or creche to go to → daycares nearby. Once the kind of help is clear, ask the child\'s age and the hours needed.',
    coming_soon: '',
    not_offered: 'School admissions — contact the schools directly',
  },
  QC14: {
    ai_context: 'Tuition at home or online. Find out the grade, the board (CBSE, ICSE, State, IB), the subjects, and home or online. A quick explanation or study tips you can give in the chat; for regular help, offer a tutor.',
    coming_soon: '',
    not_offered: 'Coaching institutes and test-prep centres — enquire at the centres nearby',
  },
  QC15: {
    ai_context: 'Classes and coaching. Music, dance, art, chess, abacus or a language at home → Hobby Classes; yoga or a personal trainer at home → Yoga & Fitness Trainer; sports coaching or a summer camp outside → coaching and camps nearby. Ask who it is for (a child or an adult, the age) and how often.',
    coming_soon: '',
    not_offered: 'Gym membership — visit the gyms nearby',
  },
  QC16: {
    ai_context: 'Help with pets. A bath, haircut or nails at home → Pet Grooming; daily walks, or someone to feed and sit while they travel → Dog Walker & Pet Sitter; a vet visit → vet clinics nearby (a pet that is badly hurt or struggling to breathe should go to a 24x7 pet hospital right away); boarding while they travel → Pet Boarding nearby; food and litter → Pet Supplies. Once the service is clear, ask the pet and its breed or size.',
    coming_soon: '',
    not_offered: 'Buying or adopting a pet — a registered breeder or an adoption shelter',
  },
  QC17: {
    ai_context: 'Car and bike help. Daily or weekly cleaning in the parking → Car / Bike Cleaning; a service or repair with pickup and drop → Car / Bike Servicing; a flat tyre or dead battery in the parking → Puncture & Battery Jump; someone to drive their own car (by the hour, an airport drop, outstation) → On-call Driver; a permanent driver → Full-time Driver agency search; PUC, insurance renewal or RTO work → Vehicle Paperwork. Ask car or bike, the model, and where it is parked.',
    coming_soon: '',
    not_offered: 'A cab with a vehicle — Uber, Ola or Rapido\nSelf-drive car rental — Zoomcar or Revv\nTowing on the highway — your insurer\'s roadside assistance',
  },
  QC18: {
    ai_context: 'A Habrio Assistant doing something for them nearby. Send or collect a parcel, documents or keys within the city → Pickup & Drop; buy something from one particular shop Habrio has no partner for (a cake from a named bakery, a part from a dealer, an imported brand) → Buy on Behalf; stand in a queue, submit or collect documents at a bank, office or counter → Bills, Bank & Queue Errands. Groceries, milk and eggs, meat and fish, medicines and anything else the partner shops deliver are shop orders, not Buy on Behalf, even when the list spans several shops. These are custom requests: check it is doable nearby (within about 10 km), legal and safe, and does not need the resident in person (biometrics, a signature at the counter).',
    coming_soon: '',
    not_offered: 'Courier to another city or abroad — India Post, DTDC or Blue Dart\nMoving heavy goods by tempo — Porter',
  },
  QC19: {
    ai_context: 'Occasions at home: birthdays, anniversaries, pujas, festivals, small parties. Respond to the occasion warmly first, then mention what Habrio can arrange (decoration, a cake from a home baker, catering, a photographer, a pandit, chairs and a sound system) and let them say what they want help with. Do not ask about themes, colours or menus early. A pandit for a puja, havan or griha pravesh → Pandit & Puja; balloon or flower decor → Decoration; photos or video → Photographer; chairs, tables, sound, serving staff → Party Rentals & Event Help; food for 15 or more → Event Catering; a custom cake → Home Bakers.',
    coming_soon: '',
    not_offered: '',
  },
  QC20: {
    ai_context: 'Moving home. Packing and transport within the city or to another city → Packers & Movers: find out from where to where, roughly how much (1, 2 or 3 BHK) and the date. After a move people usually need deep cleaning, appliance installation and broadband: offer those one at a time, later.',
    coming_soon: 'Renting furniture and appliances — Furlenco or Rentomojo for now',
    not_offered: '',
  },
  QC21: {
    ai_context: 'Bigger jobs that change the home. Painting (a touch-up to the full home) → Painting; damp patches, seepage, a leaking terrace → Waterproofing; wallpaper, panels, an accent wall → Wall Panels & Makeover; tiles, grouting, small masonry, false ceiling, bathroom renovation → Civil Work; a modular kitchen, wardrobes, full interiors → Interior Design. Ask what and roughly how big (one room or the full flat); a photo helps. Structural changes need the society\'s NOC.',
    coming_soon: '',
    not_offered: 'Structural changes (removing a wall, adding a room) — these need the society\'s NOC and a structural engineer',
  },
  QC22: {
    ai_context: 'Getting the home connected and set up. Installing or uninstalling an appliance (a new purchase, a move) → New Appliance Installation; a broadband, Wi-Fi or DTH connection or outage → the internet and DTH providers nearby.',
    coming_soon: '',
    not_offered: 'Booking an LPG cylinder or a PNG connection — your gas company\'s app, WhatsApp or phone booking (Indane, HP Gas, Bharatgas; Mahanagar Gas for PNG)\nPaying utility bills and recharges — GPay, PhonePe or Paytm',
  },
  QC23: {
    ai_context: 'Security and smart devices for the flat. Cameras, a video door phone, smart switches, Wi-Fi cameras → CCTV & Smart Home; a digital door lock (fitting, repair, battery trouble) → Digital Lock. A lockout with an ordinary key is the key maker.',
    coming_soon: '',
    not_offered: 'CCTV or security guards for the society — the society office',
  },
  QC24: {
    ai_context: 'Paperwork with the help of agents and the Assistant, never legal or tax advice. A rent agreement, notary, affidavit or stamp paper → Rent Agreement & Notary; police verification of a maid, driver or tenant → Police Verification. You may explain the general process in the chat, then offer the Assistant\'s help.',
    coming_soon: '',
    not_offered: 'Tax, legal or financial advice — a chartered accountant or a lawyer (ClearTax to file returns yourself)\nPassport or Aadhaar services — the Passport Seva or UIDAI website',
  },
  QC25: {
    ai_context: 'Plants at home. Someone to look after balcony or home plants every week, set up a garden, or water while they travel → Gardener / Mali; buying plants, pots, soil or fertiliser → a nursery nearby. Plant-care tips you can give in the chat.',
    coming_soon: '',
    not_offered: 'Landscaping the society garden — the society office',
  },
  QC26: {
    ai_context: 'Getting rid of things. Newspaper, cardboard, metal or plastic scrap (the resident gets paid) → Scrap Pickup; old electronics, batteries, mattresses or broken furniture → E-waste & Bulky Item Disposal. Ask roughly what and how much.',
    coming_soon: '',
    not_offered: 'Hazardous chemical waste — the BMC\'s hazardous waste service',
  },
  QC27: {
    ai_context: 'Danger to life or property right now: fire, smoke, a gas smell, a sparking main panel, a medical emergency (unconscious, chest pain, trouble breathing, heavy bleeding), a break-in or a threat. Never ask questions: route to the emergency at once. A lockout or a burst pipe is urgent but not an emergency: those are the key maker and the Plumber.',
    coming_soon: '',
    not_offered: '',
  },
  QC28: {
    ai_context: 'Anything else. Questions about Habrio itself (what it does, prices, membership) are answered from About Habrio. A household need that fits no other area but that a Habrio Assistant could do nearby → Pure Custom Request. General knowledge, news, homework or coding is outside Habrio: say so kindly.',
    coming_soon: '',
    not_offered: 'Society matters (lift, parking, water supply to the tower, maintenance dues) — the society office or your society app (MyGate, NoBrokerHood)\nGeneral knowledge, news, homework or coding — a search engine or a general AI assistant',
  },
};

/** What each fulfilment mechanism means now. Applied to the defaults only: a text the admin changed is kept. */
export const MECHANISM_TEXT = {
  shop_delivery: {
    description: 'Nearby partner shops deliver to the door. The resident opens a shop\'s store in the app (its menu with prices), fills a cart and places the order, which goes straight to that shop. They can also type a list, or send a photo of a list or a prescription. The Habrio Assistant confirms with the shop that everything is in stock, sorts out anything missing or substituted with the resident, and marks the order delivered.',
    resident_message: 'Your order goes straight to the shop. The Habrio Assistant confirms stock with them and checks with you before any change.',
    ai_guidance: 'If the resident lists items, put them in a cart from the shop\'s menu: match each item to the menu, and list anything that is not on it as not found. If they have not said what they want, invite them to open a shop\'s store or type their list. Prescription medicines need a photo of the prescription. Never ask about delivery time or payment: the order screen has them.',
    pricing_guide: '',
    fee: null,
    fee_note: '',
  },
  self_serve: {
    description: 'Habrio points the resident to verified places nearby (shops, counters, service points) with distance, timings and, where known, a price list, so they can go themselves. Nothing is booked. If they would rather have it done for them, Habrio raises a custom request in the chat and a Habrio Assistant does it.',
    resident_message: 'These places are close by. Rather not go? Ask in the chat and a Habrio Assistant can do it for you.',
    ai_guidance: 'Suggest up to 3 places that really fit and are open now; mention a price from the price list when it helps. Say once that a Habrio Assistant can do it for them instead. If they ask Habrio to do it (go for them, pick it up, get it delivered), it becomes a custom request.',
    pricing_guide: '',
    fee: null,
    fee_note: '',
  },
  custom_request: {
    description: 'Something a Habrio Assistant does personally for the resident: an errand, a pickup or drop, buying from a shop Habrio does not deliver from, standing in a queue, arranging a cab for parents and seeing them off. The AI understands the need in the chat and writes it up as a custom request, with the service charge when the pricing guide covers it. The Assistant receives it, calls the resident if the price or anything else needs confirming, gets it done, and coordinates any payment on the way (for example the bill at a shop).',
    resident_message: 'A Habrio Assistant does this for you. Anything bought on the way is paid at actual cost; the Assistant coordinates it with you.',
    ai_guidance: 'Raise a custom request ONLY if a Habrio Assistant can really do it: a physical errand or arrangement in or near the society (within about 10 km), legal and safe, doable within a day or two. NOT feasible: anything far away (e.g. 50 km), professional advice (medical, legal, financial), planning or thinking work you can help with right here in the chat (meal plans, ideas, checklists: answer those directly), anything illegal or unsafe. Before writing it up, make sure you know what exactly, where (from and to) and when. Price it from the pricing guide when one line clearly fits; otherwise leave the price to the Assistant.',
    pricing_guide: 'Errand, pickup or drop within 2 km, under an hour: ₹50\nErrand within 5 km, or up to 2 hours: ₹100\nErrand up to 10 km, or half a day: ₹200\nStanding in a queue or waiting somewhere: ₹100 per hour\nBooking a cab for family and seeing them off: ₹200\nAnything bigger or unclear: leave the price to the Assistant\nPurchases (items, tickets, fares, fees) are paid at actual cost on top of the service charge.',
    fee: null,
    fee_note: 'Service charge shown before you raise it, or confirmed by the Assistant',
  },
};

/** The texts the mechanisms started with (migration 004), to tell an untouched default from an admin's edit. */
export const MECHANISM_OLD = {
  shop_delivery: { description: 'A nearby partner shop delivers to the door. The resident orders from the shop\'s menu (a cart) or sends a list or prescription. The Habrio Assistant confirms stock and the bill with the shop and marks the order accepted; the shop delivers and the order is completed.' },
  self_serve: { description: 'Habrio points the resident to verified places nearby (shops, counters, service points) with distance and timings, and the resident goes themselves. If they would rather not go, a Habrio Assistant can do it for them for a small fee, raised as a custom request.' },
  custom_request: { description: 'Something unique a Habrio Assistant can do for the resident: arrange a cab for their parents and see them off, collect a parcel, stand in a queue, get something from a shop Habrio does not list. The Assistant confirms the plan and the service charge before starting; the resident pays only if it is done.' },
};

/**
 * Guidance that was rewritten after it was first filled in: the old text, so scripts/seed-v3.js replaces it only
 * where nobody has edited it in the admin dashboard since.
 */
export const QC_OLD = {
  QC05: 'Groceries and daily things delivered from shops nearby. The resident can open a shop\'s store in the app, add items to a cart and order, or just type their list and you put it in the cart. Tell apart: staples, packaged food, household and personal care → Grocery & Kirana; fresh fruit and vegetables → Fruit & Veg vendor; milk, bread and eggs every morning → Dairy subscription; chicken, mutton, fish → Meat shop; cakes, sweets, bread → Bakery; flowers and puja items → Flowers & Puja Samagri; 20-litre water cans → Drinking Water Cans. Never ask for a delivery time or payment: the order screen has them.',
  QC18: 'A Habrio Assistant doing something for them nearby. Send or collect a parcel, documents or keys within the city → Pickup & Drop; buy something from a particular shop → Buy on Behalf; stand in a queue, submit or collect documents at a bank, office or counter → Bills, Bank & Queue Errands. These are custom requests: check it is doable nearby (within about 10 km), legal and safe, and does not need the resident in person (biometrics, a signature at the counter).',
};

/**
 * SAMPLE partner shops added after the first seed, with their store menus: section, item, unit, price, a short line.
 * A list like "milk, eggs and fish" spans two kinds of shop, so the meat and fish shop has a menu too. Replace them.
 */
export const SAMPLE_SHOPS = [
  {
    name: 'Sample Meat and Fish Shop', contact: 'Owner', phone: '9100000019', rate: 'Market rates; cleaning and cutting free',
    avail: '8 am–9 pm, delivers in 45 min', rating: 4.5, jobs: 80, dist: 450, pcs: ['PC028'],
    rules: 'Fresh stock every morning. Cleaning and cutting are free: the resident can ask for curry cut, boneless or whole in the note.',
    items: [
      ['Fish', 'Rohu fish (curry cut)', '500 g', 180, 'Freshwater, cleaned and cut'],
      ['Fish', 'Pomfret', '500 g', 450, 'Whole, cleaned'],
      ['Fish', 'Prawns (cleaned)', '250 g', 260, 'Deveined, ready to cook'],
      ['Chicken', 'Chicken curry cut', '500 g', 160, 'With skin, fresh'],
      ['Chicken', 'Boneless chicken', '500 g', 240, 'Breast, cubed'],
      ['Mutton', 'Mutton curry cut', '500 g', 420, 'Goat, fresh'],
      ['Eggs', 'Eggs', '6 pcs', 48, 'Farm fresh'],
    ],
  },
];

/** SAMPLE price lists for the sample self-serve places (by place name). Replace with real ones. */
export const PLACE_ITEMS = {
  'Sample Key Maker': [['Keys', 'Duplicate key (ordinary)', 'per key', 60], ['Keys', 'Duplicate key (dimple / computer)', 'per key', 250], ['Locks', 'Lock repair', 'per lock', 150]],
  'Sample Cobbler': [['Repairs', 'Sole stitching', 'per pair', 120], ['Repairs', 'New heel tips', 'per pair', 80], ['Repairs', 'Bag zip replacement', 'per zip', 150], ['Care', 'Shoe polish', 'per pair', 40]],
  'Sample Stationery and Xerox': [['Printing', 'Printout (black and white)', 'per page', 3], ['Printing', 'Printout (colour)', 'per page', 15], ['Printing', 'Photocopy', 'per page', 2], ['Finishing', 'Lamination (A4)', 'per sheet', 30], ['Finishing', 'Spiral binding', 'per book', 50]],
  'Sample Mobile Repair': [['Accessories', 'Tempered glass screen guard', 'per phone', 200], ['Accessories', 'Charging cable', '1 m', 250], ['Repairs', 'Screen replacement', 'by model', null]],
  'Sample Flower Stall': [['Puja', 'Loose flowers', '250 g', 60], ['Puja', 'Marigold garland', 'per piece', 80], ['Gifting', 'Bouquet', 'small', 350]],
};

/** A short line under some sample shop items, so the store reads like a real one. */
export const ITEM_DESCRIPTIONS = {
  'Toned milk': 'Pouch, delivered chilled',
  'Brown bread': 'Fresh today',
  Eggs: 'Farm fresh, tray of 12',
  Paneer: 'Fresh, soft',
  'Veg thali': 'Dal, sabzi, rice, 3 chapatis, salad',
  'Mini meal': 'Dal, sabzi, 2 chapatis',
  'ORS sachets': 'Orange flavour',
};

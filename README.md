# Habrio v1 (web apps for testing)

This folder holds the first working version of Habrio, built from *Habrio Tech Build Plan.docx*:

| App | Web address once running | Who uses it |
|---|---|---|
| **Resident app** | http://localhost:3001/resident | Residents: chat with Habrio, book a service, raise a custom request, track, chat, call, rate, report a problem |
| **Habrio Assistant app** | http://localhost:3001/assistant | The in-society concierge: three sections: Bookings and Custom requests (escalated ones pinned on top, assign providers, quotes, status updates) and Profile (my day, add provider, verify residents) |
| **Admin dashboard** | http://localhost:3001/admin | Founders: reports (north star), requests (override, audit trail, CSV export), providers and shops, nearby places, categories and booking cards, AI context with a test chat, societies, users, pricing and plans, AI decisions log |

All three run from one small server on your Mac with a Postgres database. The AI uses your Gemini key to understand what a resident needs (text and photos) and route it to a booking card, nearby places, a custom request, or a polite "out of scope" reply. Without a key the app still works, using simple keyword matching.

---

## Part 1: Set up (once, about 20 minutes)

You will install two free programs, put your Gemini key in a file, and run two commands. Copy each command exactly.

### Step 1. Install Node.js (runs the app)
1. Go to **https://nodejs.org** and download the **LTS** version for macOS.
2. Open the downloaded file and click through the installer.

### Step 2. Create the database on Supabase (recommended)
Habrio keeps its data in a hosted Postgres database on Supabase, so you don't need to install a database on your Mac.
1. Go to **https://supabase.com**, sign up, and click **New project**.
2. Pick a name (e.g. `habrio`), set a **database password** (use letters and digits only, so it can go in a web address as is) and save it in your password manager. Choose the region closest to your users (e.g. *Mumbai / ap-south-1*). Click **Create**.
3. When the project is ready, click **Connect** in the top bar, choose **Session pooler**, and copy the URI. It looks like
   `postgresql://postgres.abcdefgh:[YOUR-PASSWORD]@aws-0-ap-south-1.pooler.supabase.com:5432/postgres`.
4. In Step 4 paste it after `DATABASE_URL=` in `.env`, with your password in place of `[YOUR-PASSWORD]` (no brackets).

Habrio connects over SSL and turns on row level security for its tables, so Supabase's public REST API cannot read them. Habrio's own server is not affected. Skip Step 2b.

### Step 2b. Or: install Postgres on this Mac (local database)
The easiest way is **Postgres.app**:
1. Go to **https://postgresapp.com** and download it.
2. Drag **Postgres** into your **Applications** folder and open it.
3. Click **Initialize**. When the elephant icon shows "Running", the database is ready.
4. Optional, in Postgres.app's settings: tick "Automatically start Postgres" (or just open Postgres.app before using Habrio).

(If you already use Homebrew: `brew install postgresql@17` then `brew services start postgresql@17` also works.)

### Step 3. Get a Gemini API key
1. Go to **https://aistudio.google.com/apikey** and sign in with your Google account.
2. Click **Create API key** and copy it.

### Step 4. Create your settings file (.env)
1. Open this `habrio-app` folder in Finder.
2. Find the file **`.env.example`**. (Files starting with a dot are hidden: press **Cmd + Shift + .** in Finder to show them.)
3. Make a copy of it and rename the copy to exactly **`.env`** (no ".example").
4. Open `.env` with TextEdit and paste your key after `GEMINI_API_KEY=`, like this:
   ```
   GEMINI_API_KEY=AIzaSy...your key...
   ```
5. Also change `JWT_SECRET=` to any long random text. Save and close.

Never share the `.env` file or send it to anyone: it holds your key.

### Step 5. Install and create the database
1. Open the **Terminal** app (press Cmd + Space, type "Terminal", press Enter).
2. Type `cd ` (with a space after it), then drag the `habrio-app` folder from Finder into the Terminal window, and press Enter.
3. Run these two commands, one at a time:
   ```
   npm install
   npm run setup
   ```
   `npm install` downloads the building blocks (takes a minute). `npm run setup` checks the connection to Supabase (or, for a local database, creates `habrio_app`), creates the tables, and the starting data for **Level The Residences**. You should see lines starting with ✓.

---

### Upgrading an existing install
`npm run db:upgrade` applies new migrations, then fills what is still empty from `db/seed/catalog.json`: booking cards, and the "Which one?" questions, safety notes and common questions of the query categories. Whatever you edited stays. It is safe to repeat. For Supabase use `npm run db:upgrade:supabase`, **before** pushing code that needs it. Take a backup first (`pg_dump habrio_app > backup.sql`; for Supabase, `pg_dump "$DATABASE_URL" > backup.sql` or the dashboard's Database → Backups).

## The catalogue (edited in the admin dashboard)
Three levels, all editable in the admin dashboard. The Excel master is no longer used.
- **Query categories** (Admin → Query categories): the broad areas of household life (Maid & Cook, Repairs, Events…). There is no on/off: every message is welcome, and the AI places it in an area when it can. Each area has **guidance for the AI** (what residents usually ask, which question tells its provider categories apart, what advice to give), and two lists for needs no provider category covers: **Coming soon** ("need — what to do meanwhile") and **Not offered** ("need — where to go instead", e.g. another app).
- **Provider categories** (Admin → Provider categories & cards): who does the work (Plumber, Decorator, Chemist…). Each sits in one query category and is fulfilled by one mechanism. It has its services, example phrases (how residents ask for it), rules, AI guidance, pricing and booking card. A provider category is either offered (active, and switched on for the society in Admin → Societies) or not.
- **Fulfilment mechanisms** (Admin → Fulfilment mechanisms): how it gets done. Each is built on one of the app's behaviours:

| Behaviour | What the resident gets |
|---|---|
| Shop delivery | The shop's **store**: its menu with prices, a cart that stays on the device, and checkout (payment, a note for the shop; no day or time, it goes out at once). The order goes **straight to that shop** (assigned automatically). The Assistant confirms with the shop, marks items it cannot supply (the resident is told the new total), and marks it delivered. A list typed in the chat becomes a cart from the menu; a shop with no menu gets a list order. |
| Nearby places (self-serve) | Verified places nearby with distance, timings and an optional **price list** (view only, no cart). Nothing is booked. If the resident asks Habrio to do it instead ("can someone get it done for me?"), it becomes a custom request in the chat. |
| Live booking | A booking card to confirm; the Assistant assigns a vetted provider. |
| Provider found on request | A request with the basics (decorators, photographers, movers…); the Assistant finds a provider within 1–2 days and sets up a meeting. Themes, designs and menus are left for that meeting. |
| Custom request | A plan for a Habrio Assistant, written by the AI from the chat, with the **service charge** when the mechanism's **pricing guide** covers it (otherwise the Assistant confirms it). Only when an Assistant can really do it (nearby, legal, safe). The Assistant calls if anything needs confirming, can revise the price (the resident accepts it again), and coordinates purchases on the way, paid at actual cost. |
| Emergency | Emergency numbers and steps at once; the Assistant is alerted. |

A mechanism's description, AI guidance, resident message, fee, pricing guide, response time and **standard booking card** are yours to change. A new install starts from `db/seed/catalog.json`; refresh that file from your edited database with `npm run catalog:export`.

## Booking cards
One definition (`server/lib/cards.js`) is used by the chat, the screens, the server and the dashboard's preview:
1. Each **fulfilment mechanism** has a standard card (Admin → Fulfilment mechanisms):

| Mechanism | Standard card |
|---|---|
| Live booking | Which day and what time (both necessary); photos, a note |
| Provider found on request | Which day; time, budget, photos, a note (optional) |
| Shop delivery | The cart or list, and how to pay. No day or time |
| Custom request | What to do, where, which day; time, photos (optional) |
| Nearby places, Emergency | No card: a list of places, or the numbers to call |

2. Each **provider category** adds the details of its own job ("What is the problem?") and can change the wording or level of a standard one (Admin → Provider categories & cards). Changing a mechanism's card changes every category that did not set that detail itself.

Every detail has one level: **Necessary** (asked in the chat, no booking without it), **Needed on the card** (not asked, no booking without it), **Optional**, **For the meeting**, or **Not on this card**. The time is chosen after the day, from what is left of that day; "As soon as possible" is only for today.

## How the chat works
**The resident types**, and Habrio helps, asks for what it needs, and offers to book. The booking card opens only when the resident asks for it, with the **Book now** button or in words ("book me a plumber"), already filled in from the chat. Nothing is booked until the resident confirms the card. Suggestion chips under a question are optional: tap one, or just type.

Every message takes the same steps (`server/ai/flow.js`):
1. **Gate (code):** emergencies show real numbers at once, without the AI, and alert the Assistant. Asking for a person, a chip, "ok thanks" and "never mind" are handled here too.
2. **Area, then provider (AI, `classify.js`):** the query category first, then who does it, and whether the resident wants to **know** something or wants it **done**. When two providers really could be meant, Habrio asks the area's own "Which one?" question, at most once.
3. **Information path:** a question is answered from what is written in the dashboard (prices not found there are taken out), with at most one soft offer and the **Book now** button. It never opens a card by itself.
4. **Booking path:** necessary details that are unknown are asked for in one message. The card opens only when the resident asks to book ("I need a maid" or "my tap leaks" is not that); what is still missing is listed then, and marked on the card. The booking cannot be confirmed without it, on the card or on the server. A day or time is never made up. A **question** in the middle of a booking is answered and leaves the booking as it was, and once a request is raised the chat starts clean: nothing from it is carried into the next need. The decision itself is plain code (`server/lib/cards.js`), so it is always the same.
5. **When something fails (`ladder.js`):** one fixed step at a time: keywords instead of the AI, then the likeliest provider, then a custom request, then a person. It never loops.

Several needs in one message are kept apart: carts (one per shop), places and answers come at once; bookings come one at a time, with **Next: a cook** for the one that waits. What is known about each need is stored in `needs` and `conversation_state`.

**Where to change it (no code):**

| To change… | Go to |
|---|---|
| The "Which one?" question, safety rules, common questions of an area | Admin → Query categories |
| Which details are necessary for one provider, and its answers to common questions | Admin → Provider categories & cards (Booking card) |
| The standard booking card, how many questions at most, button texts, what to do without a provider | Admin → Fulfilment mechanisms |
| Why the chat did something | Admin → AI decisions log: the reason for every step, filters, and a timeline per need |

**Checking it:**
- `npm run chat:sim -- "my kitchen tap is leaking" "#1" "yes"`: try it in the terminal (`#1` taps a chip, `--offline` is without the AI).
- `npm test`: the rules, no database or AI needed.
- `npm run eval:all -- --model gemini-3.5-flash`: is the chat still good? Seven checks, each with a bar, in about two minutes. `node scripts/evals/live.js [--only PC005] [--details]` runs only the live bookings: every category, back and forth between booking and asking. Run it after changing prompts, rules, the AI model or a lot of the catalogue.
- `npm run check:app`: installs a temporary local database and goes through the whole app as resident, Assistant and admin. Your own data is not touched.

All AI calls for one message share a budget (`AI_BUDGET_MS`, default 45000 ms); a single call is cut off after `AI_CALL_TIMEOUT_MS` (default 15000 ms), and one that has not answered after `AI_HEDGE_MS` (default 7000 ms) gets a second attempt alongside it.

## Categories, shop menus and price lists
- **Admin → Provider categories & cards:** each provider category has its booking card, pricing policy, services and exclusions; a service inside it can have its own price and guidance.
- **Admin → Providers & shops:** tag subcategories, write rules for the AI, and keep a shop's **store menu** (sections, items, a short description, unit, price, in stock). Residents browse shops that have at least one item in stock.
- **Admin → Nearby places:** a place's optional **price list** (leave a price empty for "ask there").

## Part 2: Start Habrio (every time)

Either **double-click `Start Habrio.command`** in this folder (the first time, macOS may ask: right-click it, choose Open, then Open), or in Terminal (inside the `habrio-app` folder) run:
```
npm start
```
When you see `Habrio is running → http://localhost:3001`, open **http://localhost:3001** in Chrome or Safari. Keep the Terminal window open while you test; close it (or press Ctrl + C) to stop Habrio.

To check that your Gemini key works: `npm run check:ai`

### Log in with the test accounts
No SMS is sent in test mode: the login code is always **123456**, and the login screen shows the test accounts as buttons.

| Role | Phone | Use it in |
|---|---|---|
| Admin | 9000000001 | Admin dashboard (and the Assistant app) |
| Habrio Assistant | 9000000002 | Assistant app |
| Resident: Priya, Tower A 1203 | 9000000011 | Resident app |
| Resident: Arjun, Tower B 504 | 9000000012 | Resident app |

To sign up as a new resident, enter any other 10-digit number in the resident app and use the society invite code **LEVEL2026**.

Each app keeps its own login, so open the three apps in three browser tabs and watch a request move between them.

### Try a full request (5 minutes)
1. **Resident tab:** type "The shower mixer in my bathroom is leaking", or attach a photo. Habrio explains the likely fix and asks one question, with a few suggested answers as chips (and **Book now**, since a plumber is clearly what's needed). Tap an answer or type one, then tap **Book now** (or say yes to its offer), and the pre-filled booking card appears. Press **Confirm booking**.
2. **Assistant tab:** the request is at the top of the queue with its SLA timer. Open it, press **Assign provider**, pick the plumber, then **Send job on WhatsApp** (opens WhatsApp with the job details), then move it to **In progress** and **Completed**.
3. **Resident tab:** open My requests, rate the job.
4. **Groceries:** type "milk, eggs and fish". Habrio makes a cart from the kirana store (milk, eggs) and one from the meat and fish shop (fish); tap **Review cart and order** on each, then **Place order** (the store comes back to the chat). In the Assistant tab each order is already with its shop: **Adjust items** (untick one; the resident sees the new total), **Shop confirmed**, then **Delivered**.
5. **Several things at once:** "my bathroom tap is leaking and I also need a cook". Habrio takes up the plumber first and says the cook comes next; once you have booked, tap **Next: a cook**.
6. **Nearby places:** "where can I get a duplicate key made?" shows the key maker with its prices and one optional chip, **Get it done for me**. Tap it, answer, say yes: a custom request with its service charge. In the Assistant tab, **Revise price** if needed; the resident accepts it.
7. Try "I need to book an LPG cylinder" (not offered: Habrio says where to go) and "who won the match?" (out of scope).
8. **Admin tab:** see the numbers in Reports, edit an area's guidance in Query categories, or edit the AI context and try it in the test chat before publishing.

### Test on your phone
With your Mac and phone on the same Wi-Fi, find your Mac's IP address (System Settings → Wi-Fi → Details, e.g. 192.168.1.20) and open `http://192.168.1.20:3001/resident` on the phone.

### Host a test version on Vercel (for testers)
The same app runs on Vercel from the GitHub repo, with an access code in front of it. Three things work differently there, and the repo is set up for them: **photos** are kept in Supabase Storage (Vercel's disk is temporary), the **Google login** is a service account key given as a setting (never your personal `.gcloud` login), and **settings** are entered in Vercel instead of a `.env` file. `node_modules` is never uploaded: Vercel installs it on every deploy.

Once:
1. **Photos:** put your Supabase secret key (Supabase → Project Settings → API Keys, `sb_secret_…`) in `.env` as `SUPABASE_SECRET_KEY=…`, then run `npm run storage:setup` (creates the private bucket). Your computer then keeps photos there too, so both versions see the same photos.
2. **Google login for Vertex AI:** a service account with only the **Vertex AI User** role, and a key for it saved as `.gcloud/habrio-vercel-key.json` (the `.gcloud` folder is never committed). With the Google Cloud CLI:
   `CLOUDSDK_CONFIG=.gcloud gcloud iam service-accounts create habrio-vercel --project YOUR-PROJECT`, then
   `CLOUDSDK_CONFIG=.gcloud gcloud projects add-iam-policy-binding YOUR-PROJECT --member serviceAccount:habrio-vercel@YOUR-PROJECT.iam.gserviceaccount.com --role roles/aiplatform.user --condition=None`, then
   `CLOUDSDK_CONFIG=.gcloud gcloud iam service-accounts keys create .gcloud/habrio-vercel-key.json --iam-account habrio-vercel@YOUR-PROJECT.iam.gserviceaccount.com`.
3. **Settings:** `npm run vercel:env` writes `.env.vercel` (never committed) with everything the hosted version needs: the database through Supabase's transaction pooler (port 6543, made for many short connections), a new login secret, an **access code** for your testers (printed on screen), the service account key as text, and the photo storage key.
4. **Vercel:** Add New → Project → import the GitHub repo. Keep the build settings as they are (they come from `vercel.json`). Under Environment Variables, paste the whole of `.env.vercel` into the first Key box (it fills in every row), then **Deploy**. Functions run in Frankfurt (`fra1`), next to the Supabase database.
5. Give your testers the link and the access code. They log in with the test accounts (code 123456); the admin and Assistant apps are behind the same access code.

After that, every push to `main` on GitHub redeploys the hosted version by itself. To change the access code, change `SITE_PASSWORD` in Vercel and redeploy (everyone enters the new code once).

### Start over with fresh data
`npm run db:reset` deletes everything in the local database and loads the starting data again. For Supabase it refuses unless you run `FORCE_RESET=yes npm run db:reset` (this deletes all Habrio data there).

### If something goes wrong
| You see | Do this |
|---|---|
| `Could not connect to Postgres` | Open Postgres.app and make sure it says Running. |
| `Could not connect to the hosted database` | Check `DATABASE_URL` in `.env`: the Session pooler URI, the right password, no `[ ]` left. A paused free Supabase project (after a week without use) must be restored in the Supabase dashboard. |
| `Port 3001 is already in use` | Habrio is already running in another Terminal window. Close it, or set `PORT=3002` in `.env`. |
| `command not found: npm` | Node.js isn't installed: redo Step 1, then close and reopen Terminal. |
| Chat says "Simple matching (AI is off)" | `.env` has no `GEMINI_API_KEY`, or the key is wrong: run `npm run check:ai`. If Gemini fails, Habrio falls back to keyword matching and the error appears in Admin → AI decisions log. |
| A Gemini model error | Google renames models over time. Put a current model from https://ai.google.dev/gemini-api/docs/models in `GEMINI_MODEL` in `.env`. |

---

## What is real and what is a placeholder

| Works now | Placeholder until connected (see "Next steps") |
|---|---|
| Phone login, sign-up with invite code, optional Assistant approval | OTP SMS: test mode code 123456 (MSG91 or similar) |
| Gemini chat routing with photos, booking cards pre-filled, nearby places, custom requests, out-of-scope redirect, one follow-up question | Masked calling: calls are logged and a placeholder number is shown (Exotel / Knowlarity) |
| Requests, statuses, audit trail, in-app chat, ratings, escalations, quotes | Push notifications: apps refresh every 10 to 15 seconds instead (Firebase Cloud Messaging) |
| Manual provider assignment, WhatsApp job link to provider | Payments and subscriptions: plans exist but are switched off (Razorpay) |
| Admin config of categories, cards, AI context (versioned, test chat), societies, providers, places, pricing, plans | Photos are stored in the `uploads` folder on this Mac (cloud storage later) |

**Sample data:** the society's tower names, all providers (named "Sample …") and nearby places are made up for testing. Replace them with real, verified ones in the admin dashboard before any real resident uses Habrio. The 8 categories switched on for Level The Residences are a starting guess (an open question in the build plan): change them in Admin → Societies.

---

## For the developer taking this over

**Stack:** Node.js 20.19+ (ESM JavaScript), Express 5, PostgreSQL with plain SQL (`pg`, no ORM), React 19 + React Router + Vite for the three web apps (one bundle, three route trees), Gemini REST API for AI. No other services needed to run locally.

```
habrio-app/
  server/
    app.js              Express app: /api, /uploads, the access code; serves client/dist when it is built
    index.js            runs app.js on this computer (PORT, default 3001)
    config.js           reads .env (or Vercel's settings)
    db.js               pg pool + many/one/tx helpers
    auth.js             JWT sessions, requireRole()
    ai/gemini.js        the only file that calls Gemini (swap provider here)
    ai/router.js        entry point: runs the flow, logs to ai_logs and ai_turns
    ai/flow.js          the chat: gate -> area -> provider -> information or booking path
    ai/classify.js state.js ladder.js outcomes.js flow-prompts.js   reading a message, what is remembered, failure steps, answers, prompts
    ai/rules.js         checks on words, cards, chips and prices; keyword fallback
    ai/knowledge.js     catalogue, menu and price-list loaders, the facts the AI may use
    lib/cards.js        the booking cards: standard card per mechanism, levels, day and time, booking rules, ask / offer / open (also used by the apps)
    lib/catalog.js      mechanism behaviours, time options, emergency numbers
    lib/shop.js         shop stores, cart pricing, automatic shop assignment
    lib/storage.js      photos: Supabase Storage when SUPABASE_SECRET_KEY is set, else the uploads/ folder
    lib/requests.js     access checks, request detail, status changes + audit trail, premium suggestion
    routes/auth.js      OTP login, sign-up
    routes/resident.js  chat, raise/modify/cancel requests, quotes, rating, escalation
    routes/assistant.js queue, provider search/assign, status, notes, feasibility/quotes, escalations, add provider
    routes/admin.js     societies, categories + card builder, AI context versions + test, providers, places,
                        requests + override + CSV, users, pricing/plans/settings, reports, AI logs
    routes/shared.js    request detail, request chat, masked call log, photo upload
  api/index.js        the same app as a Vercel Function (see vercel.json: /api and /uploads go here, pages are static)
  client/src/
    resident/  assistant/  admin/  shared/   one folder per app
  db/migrations/001_init.sql   schema (add 002_*.sql etc. for changes; never edit a migration that has run)
  scripts/                     db-create, migrate, seed-catalog, catalog-export, seed, upgrade-content, reset, check-ai, check-app, chat-sim
  scripts/evals/               npm run eval:all: the cases (cases.js), unseen chats (fresh.js) and the checks
  db/seed/catalog.json         starting query categories, mechanisms and provider categories with their cards
  scripts/seed-data.js         sample society, users, shops with menus, places, AI context
  test/                        unit tests for the chat rules and decisions (npm test)
```

**Commands:** `npm run dev` (API on :3001 with auto-restart + Vite on :5173 with hot reload), `npm start` (build + serve on :3001), `npm test` (rule unit tests in `test/`), `npm run db:migrate`, `npm run db:seed`, `npm run db:reset`.

**Design rules kept from the build plan:**
- The AI only routes and talks; it returns structured JSON (`outcome`, `category_id`, `card`, `place_ids`, `cart`, `custom_brief`, `price`, `suggestions`, `urgency`). The rules check every value against the database (cart items and prices always come from the shop's menu) so the app only renders valid cards. A question never opens a card, and a resident always confirms before a request is created.
- Booking cards are data: `fulfilment_mechanisms.card` (empty = the default in `server/lib/cards.js`) and `categories.card` (its own details, and changes to standard ones by key). Field types: text, textarea, number, date, choice, items, photo.
- AI context is versioned (`ai_context_versions`: one draft, one published, the rest archived). The test chat runs a draft without publishing.
- Every status change, assignment, note, quote, call and edit writes a row to `status_events` (the audit trail).
- Provider phone numbers are never sent to the resident app.

**Next steps (in rough order):** connect an OTP SMS provider and set `OTP_DEV_MODE=false`; masked calling vendor; move photo storage to S3 or similar; push notifications; host it (e.g. a managed Postgres + a Node host) with separate staging and production; React Native (Expo) apps reusing this API for resident and Assistant; Razorpay for premiums and subscriptions; provider app; API-level automated tests (the chat rules already have unit tests: `npm test`).

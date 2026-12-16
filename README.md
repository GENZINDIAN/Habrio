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
`npm run db:upgrade` applies new migrations and fills sample shop menus and new AI context sections. It is safe to repeat and keeps your data. Take a backup first (`pg_dump habrio_app > backup.sql`; for Supabase, `pg_dump "$DATABASE_URL" > backup.sql` or the dashboard's Database → Backups).

## The catalogue (edited in the admin dashboard)
Three levels, all editable in the admin dashboard. The Excel master is no longer used.
- **Query categories** (Admin → Query categories): the broad areas of household life (Maid & Cook, Repairs, Events…). The AI works out the area first. They are also the tiles on the resident home screen.
- **Provider categories** (Admin → Provider categories & cards): who does the work (Plumber, Decorator, Chemist…). Each sits in one query category and is fulfilled by one mechanism. It has its services, example phrases (how residents ask for it), rules, AI guidance, pricing and booking card. A provider category is either offered (active, and switched on for the society in Admin → Societies) or not: there is no "phase 2".
- **Fulfilment mechanisms** (Admin → Fulfilment mechanisms): how it gets done. Each is built on one of the app's behaviours:

| Behaviour | What the resident gets |
|---|---|
| Shop delivery | A card with a list, or a cart from a shop's menu. The Assistant confirms with the shop; the shop delivers. |
| Nearby places (self-serve) | Verified places nearby, plus "a Habrio Assistant can do it for ₹50" (the fee is set on the mechanism) as a custom request. |
| Live booking | A booking card to confirm; the Assistant assigns a vetted provider. |
| Provider found on request | A request with the basics (decorators, photographers, movers…); the Assistant finds a provider within 1–2 days and sets up a meeting. |
| Custom request | A brief for the Habrio team, only when an Assistant can really do it (nearby, legal, safe). Otherwise Habrio says so and helps another way. |
| Emergency | Emergency numbers and steps at once; the Assistant is alerted. |

A mechanism's description, AI guidance, resident message, fee, response time and required card fields are yours to write. A new install starts from `db/seed/catalog.json`; refresh that file from your edited database with `npm run catalog:export`.

## How the chat works
1. **Understand (AI):** a natural conversation. Greetings and questions about Habrio ("what can you do?", "how much does it cost?") are answered from **Admin → AI context → About Habrio**. For a need, it works out the area, then the provider category. Until the provider category is clear it just talks: a broad need ("plan a birthday party") gets a helpful answer and what Habrio can do for it; when two providers fit differently (a maid for a few hours today, a regular maid, or a full-time maid through an agency) it asks one natural question with tappable options. No detail questions yet.
2. **Concierge (AI):** once the provider category is known, it asks only what that category and its mechanism need, and fills the card. For a custom request it first judges whether an Assistant can really do it.
3. **Rules (code, `server/ai/rules.js`):** only required fields are asked; an optional detail only within the first `ai_soft_questions` questions (default 1, 0 = never); at most `ai_max_questions` questions in total (default 4); `ai_confidence` (default 0.6) is how sure the provider category must be. Date, time, delivery slot and payment are pre-selected on the card and never asked. A field asked twice is dropped.
4. **Exception agent (`server/ai/exception.js`):** if the conversation gets stuck (the same "which one?" question again, too many turns without a clear provider), it decides to route, ask once more, proceed, reply, or raise a custom request.
5. **Keyword fallback** when the AI is off, failing, or out of time, using the provider categories' names, services and example phrases. All AI calls for one message share a budget (`AI_BUDGET_MS`, default 45000 ms; one call gives up after 25 s).

The card shows a read-only summary of what was understood; only missing required fields are inputs. **Emergencies** (fire, smoke, gas leak, medical, break-in) show real numbers from `server/lib/catalog.js` with no extra AI call and raise one urgent alert for the Assistant (at most once per 30 minutes per household), even without the AI and in the middle of another booking.

Try it without the apps: `npm run chat:sim -- "I want to plan a birthday party" "#1"` (more arguments are replies, `#1` taps the first option, `--offline` for keyword mode). Check routing against every provider category's example phrases: `npm run eval:routing` (`-- --offline`, `-- --all`). Unit tests, no database or AI needed: `npm test`.

## Categories, guided questions and shop menus
- **Admin → Provider categories & cards:** each provider category has its booking card fields (with `kind`: detail, extra, when, card), pricing policy, clarifying questions, services and exclusions; a service inside it can have its own price and guidance.
- **Admin → Providers & shops:** tag subcategories, write rules for the AI, and keep a shop's menu. Residents browse shops that have at least one item in stock.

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
1. **Resident tab:** type "The shower mixer in my bathroom is leaking", or attach a photo. Habrio explains the likely fix and shows a pre-filled booking card. Fill the date and time, press **Confirm booking**.
2. **Assistant tab:** the request is at the top of the queue with its SLA timer. Open it, press **Assign provider**, pick the plumber, then **Send job on WhatsApp** (opens WhatsApp with the job details), then move it to **In progress** and **Completed**.
3. **Resident tab:** open My requests, rate the job.
4. Now try "can someone get my shoes repaired by Friday?" (custom request): in the Assistant tab send a quote; in the resident tab accept it; then mark it Completed (delivered).
5. Try "need printouts" (nearby places) and "who won the match?" (out of scope).
6. **Admin tab:** see the numbers in Reports, change a category's booking card, or edit the AI context and try it in the test chat before publishing.

### Test on your phone
With your Mac and phone on the same Wi-Fi, find your Mac's IP address (System Settings → Wi-Fi → Details, e.g. 192.168.1.20) and open `http://192.168.1.20:3001/resident` on the phone.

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
    index.js            Express app: /api, /uploads, serves client/dist
    config.js           reads .env
    db.js               pg pool + many/one/tx helpers
    auth.js             JWT sessions, requireRole()
    ai/gemini.js        the only file that calls Gemini (swap provider here)
    ai/router.js        conversation orchestrator (router -> concierge -> rules -> exception agent), logs to ai_logs
    ai/rules.js prompts.js exception.js knowledge.js   rules, prompts, exception agent, catalogue loader
    lib/catalog.js      mechanism behaviours, time options, emergency numbers
    lib/requests.js     access checks, request detail, status changes + audit trail, premium suggestion
    routes/auth.js      OTP login, sign-up
    routes/resident.js  chat, raise/modify/cancel requests, quotes, rating, escalation
    routes/assistant.js queue, provider search/assign, status, notes, feasibility/quotes, escalations, add provider
    routes/admin.js     societies, categories + card builder, AI context versions + test, providers, places,
                        requests + override + CSV, users, pricing/plans/settings, reports, AI logs
    routes/shared.js    request detail, request chat, masked call log, photo upload
  client/src/
    resident/  assistant/  admin/  shared/   one folder per app
  db/migrations/001_init.sql   schema (add 002_*.sql etc. for changes; never edit a migration that has run)
  scripts/                     db-create, migrate, seed-catalog, catalog-export, seed, reset, check-ai, chat-sim, eval-routing
  test/rules.test.js           unit tests for the chat rules (npm test)
```

**Commands:** `npm run dev` (API on :3001 with auto-restart + Vite on :5173 with hot reload), `npm start` (build + serve on :3001), `npm test` (rule unit tests in `test/`), `npm run db:migrate`, `npm run db:seed`, `npm run db:reset`.

**Design rules kept from the build plan:**
- The AI only routes; it returns structured JSON (`outcome`, `category_id`, `card`, `place_ids`, `custom_brief`, `quick_replies`, `urgency`). `normalize()` checks every value against the database so the app only renders valid cards. A resident always confirms before a request is created.
- Booking cards are data (`categories.card_schema`), edited in the admin card builder. Field types: text, textarea, number, date, choice, items, photo. A choice option `$subcategories` expands to the category's subcategories.
- AI context is versioned (`ai_context_versions`: one draft, one published, the rest archived). The test chat runs a draft without publishing.
- Every status change, assignment, note, quote, call and edit writes a row to `status_events` (the audit trail).
- Provider phone numbers are never sent to the resident app.

**Next steps (in rough order):** connect an OTP SMS provider and set `OTP_DEV_MODE=false`; masked calling vendor; move photo storage to S3 or similar; push notifications; host it (e.g. a managed Postgres + a Node host) with separate staging and production; React Native (Expo) apps reusing this API for resident and Assistant; Razorpay for premiums and subscriptions; provider app; API-level automated tests (the chat rules already have unit tests: `npm test`).

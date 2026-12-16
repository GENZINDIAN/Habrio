-- Habrio v1 schema. Run with `npm run db:migrate`.
-- Each migration file runs once, inside a transaction, and is recorded in schema_migrations.
-- To change the schema later, add a new file (002_..., 003_...). Never edit a file that has already run.

-- ---------- Societies ----------
CREATE TABLE societies (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  area            TEXT,
  city            TEXT,
  address         TEXT,
  lat             NUMERIC(9,6),
  lng             NUMERIC(9,6),
  invite_code     TEXT NOT NULL UNIQUE,
  require_approval BOOLEAN NOT NULL DEFAULT FALSE,   -- if true, new households wait for Assistant/admin approval
  shop_radius_m   INTEGER NOT NULL DEFAULT 400,      -- self-service and shop delivery radius
  ai_notes        TEXT NOT NULL DEFAULT '',          -- per-society notes given to the AI
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE towers (
  id          SERIAL PRIMARY KEY,
  society_id  INTEGER NOT NULL REFERENCES societies(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  UNIQUE (society_id, name)
);

-- ---------- Plans (subscription, switched off at launch) ----------
CREATE TABLE plans (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  price_monthly  NUMERIC(10,2) NOT NULL DEFAULT 0,
  benefits       TEXT NOT NULL DEFAULT '',
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Households and users ----------
CREATE TABLE households (
  id                  SERIAL PRIMARY KEY,
  society_id          INTEGER NOT NULL REFERENCES societies(id),
  tower_id            INTEGER REFERENCES towers(id),
  flat                TEXT NOT NULL,
  name                TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  plan_id             INTEGER REFERENCES plans(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One table for every person who logs in. role decides which app they can use.
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  phone         TEXT NOT NULL UNIQUE,             -- 10-digit Indian mobile, digits only
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('resident','assistant','admin')),
  society_id    INTEGER REFERENCES societies(id), -- residents and Assistants belong to one society
  household_id  INTEGER REFERENCES households(id),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','blocked')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE otp_codes (
  id          SERIAL PRIMARY KEY,
  phone       TEXT NOT NULL,
  code        TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX otp_codes_phone_idx ON otp_codes (phone, created_at DESC);

-- ---------- Categories and booking cards ----------
CREATE TABLE categories (
  id               SERIAL PRIMARY KEY,
  track            TEXT NOT NULL CHECK (track IN ('service','shop','both')),
  name             TEXT NOT NULL UNIQUE,
  icon             TEXT NOT NULL DEFAULT '🧰',
  description      TEXT NOT NULL DEFAULT '',   -- shown to residents and given to the AI
  example_phrases  TEXT NOT NULL DEFAULT '',   -- one per line, helps the AI route
  sla_minutes      INTEGER NOT NULL DEFAULT 120,
  card_schema      JSONB NOT NULL DEFAULT '[]', -- booking card fields, see README "Booking card fields"
  sort_order       INTEGER NOT NULL DEFAULT 0,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE subcategories (
  id           SERIAL PRIMARY KEY,
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (category_id, name)
);

-- Which categories are switched on in which society
CREATE TABLE society_categories (
  society_id   INTEGER NOT NULL REFERENCES societies(id) ON DELETE CASCADE,
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (society_id, category_id)
);

-- ---------- Providers (people and shops) ----------
CREATE TABLE providers (
  id                   SERIAL PRIMARY KEY,
  type                 TEXT NOT NULL CHECK (type IN ('individual','shop')),
  name                 TEXT NOT NULL,          -- person's name or shop name
  contact_person       TEXT,
  phone                TEXT NOT NULL,          -- stored, never shown to residents
  alt_phone            TEXT,
  address              TEXT,
  area                 TEXT,
  timings              TEXT,
  rate_card            TEXT NOT NULL DEFAULT '',
  availability_note    TEXT NOT NULL DEFAULT '',
  kyc_docs             JSONB NOT NULL DEFAULT '[]', -- list of uploaded file URLs
  verification_checklist JSONB NOT NULL DEFAULT '{}',
  verification_status  TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  status               TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','active','blocked')),
  rating_avg           NUMERIC(3,2) NOT NULL DEFAULT 0,
  rating_count         INTEGER NOT NULL DEFAULT 0,
  jobs_count           INTEGER NOT NULL DEFAULT 0,
  flagged              BOOLEAN NOT NULL DEFAULT FALSE,
  notes                TEXT NOT NULL DEFAULT '',
  added_by             INTEGER REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE provider_categories (
  provider_id  INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  category_id  INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (provider_id, category_id)
);

CREATE TABLE provider_societies (
  provider_id  INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  society_id   INTEGER NOT NULL REFERENCES societies(id) ON DELETE CASCADE,
  distance_m   INTEGER,  -- distance from the society gate, for shops
  PRIMARY KEY (provider_id, society_id)
);

-- ---------- Self-service places (shops/places Habrio knows but has not onboarded) ----------
CREATE TABLE places (
  id           SERIAL PRIMARY KEY,
  society_id   INTEGER NOT NULL REFERENCES societies(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT '',      -- e.g. kirana, pharmacy, hardware, stationery
  tags         TEXT NOT NULL DEFAULT '',      -- what you can get there, comma separated
  address      TEXT NOT NULL DEFAULT '',
  distance_m   INTEGER,
  timings      TEXT NOT NULL DEFAULT '',
  delivers     BOOLEAN NOT NULL DEFAULT FALSE,
  notes        TEXT NOT NULL DEFAULT '',
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- AI context (versioned) ----------
CREATE TABLE ai_context_versions (
  id            SERIAL PRIMARY KEY,
  version       INTEGER NOT NULL,
  content       JSONB NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft','published','archived')),
  test_notes    TEXT NOT NULL DEFAULT '',
  author_id     INTEGER REFERENCES users(id),
  published_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Chat ----------
CREATE TABLE conversations (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  society_id  INTEGER REFERENCES societies(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id               SERIAL PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender           TEXT NOT NULL CHECK (sender IN ('resident','ai','system')),
  body             TEXT NOT NULL DEFAULT '',
  attachments      JSONB NOT NULL DEFAULT '[]',   -- photo URLs
  ai_outcome       TEXT,                          -- service / self_service / custom / out_of_scope / follow_up / chat
  ai_payload       JSONB,                         -- the structured AI output the app renders
  request_id       INTEGER,                       -- set when a request was raised from this message
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_conv_idx ON messages (conversation_id, id);

-- ---------- Requests (bookings and custom requests) ----------
CREATE TABLE requests (
  id                     SERIAL PRIMARY KEY,
  type                   TEXT NOT NULL CHECK (type IN ('booking','custom')),
  society_id             INTEGER NOT NULL REFERENCES societies(id),
  household_id           INTEGER NOT NULL REFERENCES households(id),
  resident_id            INTEGER NOT NULL REFERENCES users(id),
  category_id            INTEGER REFERENCES categories(id),
  subcategory            TEXT,
  title                  TEXT NOT NULL,
  card_data              JSONB NOT NULL DEFAULT '{}',
  ai_brief               TEXT NOT NULL DEFAULT '',
  photos                 JSONB NOT NULL DEFAULT '[]',
  status                 TEXT NOT NULL DEFAULT 'created'
                         CHECK (status IN ('created','assigned','quoted','in_progress','completed','declined','cancelled','escalated')),
  priority               TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent')),
  assigned_assistant_id  INTEGER REFERENCES users(id),
  assigned_provider_id   INTEGER REFERENCES providers(id),
  sla_due_at             TIMESTAMPTZ,
  quote_cost             NUMERIC(10,2),
  quote_premium          NUMERIC(10,2),
  quote_note             TEXT,
  quote_status           TEXT NOT NULL DEFAULT 'none' CHECK (quote_status IN ('none','sent','accepted','rejected')),
  outcome_reason         TEXT,
  cash_collected         NUMERIC(10,2),
  conversation_id        INTEGER REFERENCES conversations(id),
  source_message_id      INTEGER REFERENCES messages(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at           TIMESTAMPTZ
);
CREATE INDEX requests_society_status_idx ON requests (society_id, status);
CREATE INDEX requests_household_idx ON requests (household_id, created_at DESC);

ALTER TABLE messages ADD CONSTRAINT messages_request_fk FOREIGN KEY (request_id) REFERENCES requests(id) ON DELETE SET NULL;

-- Audit trail: every status change, assignment, note and edit
CREATE TABLE status_events (
  id           SERIAL PRIMARY KEY,
  request_id   INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  event        TEXT NOT NULL DEFAULT 'status',  -- status, assign, note, modified, quote, call, rating, escalation
  from_status  TEXT,
  to_status    TEXT,
  actor_id     INTEGER REFERENCES users(id),
  actor_role   TEXT,
  note         TEXT NOT NULL DEFAULT '',
  photos       JSONB NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX status_events_request_idx ON status_events (request_id, id);

-- Chat inside a request, between the resident and the Assistant
CREATE TABLE request_messages (
  id           SERIAL PRIMARY KEY,
  request_id   INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  sender_id    INTEGER REFERENCES users(id),
  sender_role  TEXT NOT NULL,
  body         TEXT NOT NULL DEFAULT '',
  attachments  JSONB NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX request_messages_idx ON request_messages (request_id, id);

CREATE TABLE call_logs (
  id             SERIAL PRIMARY KEY,
  request_id     INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  caller_id      INTEGER REFERENCES users(id),
  caller_role    TEXT NOT NULL,
  callee_role    TEXT NOT NULL,           -- resident / assistant / provider
  masked_number  TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'initiated',
  duration_sec   INTEGER,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ratings (
  id           SERIAL PRIMARY KEY,
  request_id   INTEGER NOT NULL UNIQUE REFERENCES requests(id) ON DELETE CASCADE,
  resident_id  INTEGER NOT NULL REFERENCES users(id),
  provider_id  INTEGER REFERENCES providers(id),
  score        INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment      TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE escalations (
  id             SERIAL PRIMARY KEY,
  request_id     INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  raised_by      INTEGER REFERENCES users(id),
  issue          TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  owner_id       INTEGER REFERENCES users(id),
  resolution     TEXT,
  flag_provider  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at    TIMESTAMPTZ
);

-- ---------- Pricing, subscriptions, payments ----------
CREATE TABLE pricing_rules (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('fixed','percent')),
  value       NUMERIC(10,2) NOT NULL,
  min_amount  NUMERIC(10,2),
  max_amount  NUMERIC(10,2),
  category_id INTEGER REFERENCES categories(id),  -- NULL = applies to all custom requests
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE subscriptions (
  id            SERIAL PRIMARY KEY,
  household_id  INTEGER NOT NULL REFERENCES households(id),
  plan_id       INTEGER NOT NULL REFERENCES plans(id),
  starts_on     DATE NOT NULL,
  ends_on       DATE,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','cancelled','expired')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id            SERIAL PRIMARY KEY,
  household_id  INTEGER REFERENCES households(id),
  request_id    INTEGER REFERENCES requests(id),
  amount        NUMERIC(10,2) NOT NULL,
  method        TEXT NOT NULL DEFAULT 'cash',
  reference     TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Settings and AI logs ----------
CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  JSONB NOT NULL
);

CREATE TABLE ai_logs (
  id               SERIAL PRIMARY KEY,
  user_id          INTEGER REFERENCES users(id),
  conversation_id  INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  context_version  INTEGER,
  is_test          BOOLEAN NOT NULL DEFAULT FALSE,
  input_text       TEXT NOT NULL DEFAULT '',
  photo_count      INTEGER NOT NULL DEFAULT 0,
  output           JSONB,
  engine           TEXT NOT NULL,         -- gemini model name, or 'fallback'
  latency_ms       INTEGER,
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_logs_created_idx ON ai_logs (created_at DESC);

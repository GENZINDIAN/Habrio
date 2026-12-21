-- The chat flow: area first, then the provider, then either answer the question or get it done.
-- Only adds tables and columns, so the version that is already live keeps working while this is applied.

-- ---------- What the chat remembers about a conversation ----------
CREATE TABLE IF NOT EXISTS needs (
  id               UUID PRIMARY KEY,
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  summary          TEXT NOT NULL DEFAULT '',
  qc_code          TEXT REFERENCES query_categories(code) ON UPDATE CASCADE ON DELETE SET NULL,
  category_id      INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  pc_candidates    JSONB NOT NULL DEFAULT '[]',
  intent           TEXT NOT NULL DEFAULT 'do' CHECK (intent IN ('know','do','explore','other')),
  mechanism        TEXT REFERENCES fulfilment_mechanisms(code) ON UPDATE CASCADE ON DELETE SET NULL,
  stage            TEXT NOT NULL DEFAULT 'new'
                   CHECK (stage IN ('new','area_known','provider_known','informing','collecting','card_shown','confirmed','parked','escalated','closed')),
  slots            JSONB NOT NULL DEFAULT '{}',   -- what the resident said, by card field
  asked            JSONB NOT NULL DEFAULT '{}',   -- questions asked: provider, total, per field
  soft_offers      INTEGER NOT NULL DEFAULT 0,
  data             JSONB NOT NULL DEFAULT '{}',   -- the rest of the working memory: own words, photos, carts, open question
  request_id       INTEGER REFERENCES requests(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS needs_conversation_idx ON needs (conversation_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversation_state (
  conversation_id  INTEGER PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  active_need_id   UUID REFERENCES needs(id) ON DELETE SET NULL,
  queue            JSONB NOT NULL DEFAULT '[]',   -- needs waiting their turn, by id
  flow_version     TEXT NOT NULL DEFAULT 'v2.1',
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Query categories: the context of an area ----------
ALTER TABLE query_categories
  ADD COLUMN IF NOT EXISTS disambiguation TEXT NOT NULL DEFAULT '',  -- the one question that tells its providers apart: "Question? | answer = PC001 | answer = PC002"
  ADD COLUMN IF NOT EXISTS safety         TEXT NOT NULL DEFAULT '',  -- what to say or never say for safety
  ADD COLUMN IF NOT EXISTS info_faq       TEXT NOT NULL DEFAULT '';  -- short answers to common questions

-- ---------- Provider categories: facts and what is necessary ----------
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS requirement_overrides JSONB NOT NULL DEFAULT '{}',  -- {"field key": "necessary" | "on_card" | "optional" | "meeting"}
  ADD COLUMN IF NOT EXISTS info_answers          TEXT NOT NULL DEFAULT '';

-- ---------- Fulfilment mechanisms: the rules of the booking path (empty = the default of its behaviour) ----------
ALTER TABLE fulfilment_mechanisms
  ADD COLUMN IF NOT EXISTS conversation_rules TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS necessary_fields   JSONB, -- NULL = the default of its behaviour, [] = none
  ADD COLUMN IF NOT EXISTS never_ask          JSONB,
  ADD COLUMN IF NOT EXISTS max_questions      INTEGER CHECK (max_questions BETWEEN 0 AND 4),
  ADD COLUMN IF NOT EXISTS card_lead_in       TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS confirm_label      TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS now_label          TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS soft_offer         TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supply_check       TEXT NOT NULL DEFAULT '' CHECK (supply_check IN ('','none','providers','shops','places')),
  ADD COLUMN IF NOT EXISTS fallback_mechanism TEXT REFERENCES fulfilment_mechanisms(code) ON UPDATE CASCADE ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS handover_template  TEXT NOT NULL DEFAULT '';

-- ---------- One row per decision the chat made, with its reason ----------
CREATE TABLE IF NOT EXISTS ai_turns (
  id               BIGSERIAL PRIMARY KEY,
  ai_log_id        INTEGER REFERENCES ai_logs(id) ON DELETE CASCADE,
  conversation_id  INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  need_id          UUID,
  flow_version     TEXT NOT NULL DEFAULT 'v2.1',
  path             TEXT,              -- gate | info | booking
  intent           TEXT,
  qc_code          TEXT,
  pc_code          TEXT,
  mechanism        TEXT,
  proposal         TEXT,              -- what the AI proposed: answer | ask | ready
  step             TEXT,              -- what the rules did: answer | ask_provider | ask_details | offer | open_card | show_now | escalate
  step_reason      TEXT,
  questions_asked  INTEGER,
  ladder_step      INTEGER,
  classify_ms      INTEGER,
  respond_ms       INTEGER,
  total_ms         INTEGER,
  prompt_chars     JSONB,
  error            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_turns_log_idx ON ai_turns (ai_log_id);
CREATE INDEX IF NOT EXISTS ai_turns_need_idx ON ai_turns (need_id, id);

-- ---------- Eval results over time (npm run eval:all) ----------
CREATE TABLE IF NOT EXISTS eval_runs (
  id            SERIAL PRIMARY KEY,
  flow_version  TEXT NOT NULL,
  model         TEXT NOT NULL,
  results       JSONB NOT NULL,
  passed        BOOLEAN NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

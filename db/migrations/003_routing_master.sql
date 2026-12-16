-- The routing master (from "Habrio Query to Provider Category Master.xlsx"):
--   Query Category (QC) -> Query Type (QT) -> Provider Category (PC) -> Fulfilment Mechanism (M).
-- A Provider Category IS a row of "categories": that is where providers, shops, rate cards, booking cards
-- and society switch-on already live. The new tables hold the routing around it.

CREATE TABLE route_mechanisms (
  code            TEXT PRIMARY KEY,           -- M01 .. M13
  name            TEXT NOT NULL,
  track           TEXT NOT NULL DEFAULT '',
  how_it_works    TEXT NOT NULL DEFAULT '',
  who_fulfils     TEXT NOT NULL DEFAULT '',
  outcome_text    TEXT NOT NULL DEFAULT '',   -- booking card / outcome in chat
  pricing_logic   TEXT NOT NULL DEFAULT '',
  provider_holds  TEXT NOT NULL DEFAULT '',
  habrio_role     TEXT NOT NULL DEFAULT '',
  message         TEXT NOT NULL DEFAULT ''    -- resident-facing message template
);

CREATE TABLE query_categories (
  code        TEXT PRIMARY KEY,               -- QC01 .. QC28
  name        TEXT NOT NULL,
  covers      TEXT NOT NULL DEFAULT '',
  life_area   TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '🧰',
  sort_order  INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE categories
  ADD COLUMN code             TEXT UNIQUE,     -- PC001 .. ; NULL for categories made by hand before the master
  ADD COLUMN qc_code          TEXT REFERENCES query_categories(code) ON DELETE SET NULL,
  ADD COLUMN mechanism        TEXT REFERENCES route_mechanisms(code) ON DELETE SET NULL,
  ADD COLUMN availability     TEXT NOT NULL DEFAULT 'live'
                              CHECK (availability IN ('live','phase2','phase3','custom_only','self_serve','not_offered','emergency','out_of_scope')),
  ADD COLUMN provider_type    TEXT NOT NULL DEFAULT '',
  ADD COLUMN timing_modes     TEXT NOT NULL DEFAULT '',
  ADD COLUMN services         TEXT NOT NULL DEFAULT '',
  ADD COLUMN exclusions       TEXT NOT NULL DEFAULT '',
  ADD COLUMN provider_supply  TEXT NOT NULL DEFAULT '',   -- what a provider must submit (provider context)
  ADD COLUMN rate_rules       TEXT NOT NULL DEFAULT '',   -- Habrio category-level rules and rate card
  ADD COLUMN clarifying       TEXT NOT NULL DEFAULT '',   -- the questions the AI may ask, in the owner's words
  ADD COLUMN fallback_message TEXT NOT NULL DEFAULT '',
  ADD COLUMN sla_target       TEXT NOT NULL DEFAULT '',
  ADD COLUMN card_edited      BOOLEAN NOT NULL DEFAULT FALSE;   -- true once the booking card was changed by hand: re-import keeps it
CREATE INDEX categories_qc_idx ON categories (qc_code);

CREATE TABLE query_types (
  code          TEXT PRIMARY KEY,              -- QT001 ..
  qc_code       TEXT NOT NULL REFERENCES query_categories(code) ON DELETE CASCADE,
  name          TEXT NOT NULL,                 -- nature of the query
  examples      TEXT NOT NULL DEFAULT '',
  signals       TEXT NOT NULL DEFAULT '',
  urgency       TEXT NOT NULL DEFAULT 'Medium',
  primary_pc    INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  alt_pc        INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  note          TEXT NOT NULL DEFAULT '',      -- routing note for the AI
  sort_order    INTEGER NOT NULL DEFAULT 0,
  active        BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX query_types_qc_idx ON query_types (qc_code);
CREATE INDEX query_types_pc_idx ON query_types (primary_pc);

-- Every request remembers how it was routed, so mistakes can be reviewed and the Excel improved.
ALTER TABLE requests ADD COLUMN route JSONB NOT NULL DEFAULT '{}';

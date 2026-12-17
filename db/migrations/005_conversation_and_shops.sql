-- A more natural chat, gap handling, priced custom requests and proper shop menus.
--
-- Query categories are no longer switched on or off: every message is welcome, and the AI places it in an
-- area when it can. Each area now carries guidance for the AI (how conversations in it usually go, how to
-- tell its provider categories apart) and what to say about needs Habrio does not cover yet.
ALTER TABLE query_categories DROP COLUMN IF EXISTS active;
ALTER TABLE query_categories
  ADD COLUMN IF NOT EXISTS ai_context  TEXT NOT NULL DEFAULT '',  -- how to talk about this area and find the right provider category
  ADD COLUMN IF NOT EXISTS coming_soon TEXT NOT NULL DEFAULT '',  -- needs Habrio is adding soon, one per line: "need — what to do meanwhile"
  ADD COLUMN IF NOT EXISTS not_offered TEXT NOT NULL DEFAULT '';  -- needs Habrio does not do, one per line: "need — where to go instead"

-- How the AI may price a request fulfilled this way (custom requests: errand rates). Empty = the Assistant prices it.
ALTER TABLE fulfilment_mechanisms ADD COLUMN IF NOT EXISTS pricing_guide TEXT NOT NULL DEFAULT '';

-- Self-serve places can show a price list. There is no cart: residents go themselves, or ask the Assistant
-- in the chat (a custom request).
CREATE TABLE IF NOT EXISTS place_items (
  id          SERIAL PRIMARY KEY,
  place_id    INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  section     TEXT NOT NULL DEFAULT '',
  name        TEXT NOT NULL,
  unit        TEXT NOT NULL DEFAULT '',
  price       NUMERIC(10,2),              -- NULL: "ask at the shop"
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS place_items_place_idx ON place_items (place_id, sort_order);

-- A line under an item on a shop's menu ("Amul, full cream").
ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

-- Who set a custom request's price: the AI in the chat (accepted when the resident raised it) or the Assistant (a quote).
ALTER TABLE requests ADD COLUMN IF NOT EXISTS quote_source TEXT NOT NULL DEFAULT 'assistant';
ALTER TABLE requests DROP CONSTRAINT IF EXISTS requests_quote_source_check;
ALTER TABLE requests ADD CONSTRAINT requests_quote_source_check CHECK (quote_source IN ('assistant', 'ai'));

-- Delivery shops: the resident's note for the shop at checkout.
ALTER TABLE requests ADD COLUMN IF NOT EXISTS order_note TEXT NOT NULL DEFAULT '';

-- Per category / subcategory AI context, pricing and guided questions; provider rules, tags and menus.
ALTER TABLE categories    ADD COLUMN ai_context TEXT NOT NULL DEFAULT '', ADD COLUMN pricing_policy TEXT NOT NULL DEFAULT '', ADD COLUMN flow JSONB NOT NULL DEFAULT '[]';
ALTER TABLE subcategories ADD COLUMN ai_context TEXT NOT NULL DEFAULT '', ADD COLUMN pricing_policy TEXT NOT NULL DEFAULT '', ADD COLUMN flow JSONB NOT NULL DEFAULT '[]';
ALTER TABLE providers     ADD COLUMN ai_context TEXT NOT NULL DEFAULT '';

CREATE TABLE provider_subcategories (
  provider_id     INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  subcategory_id  INTEGER NOT NULL REFERENCES subcategories(id) ON DELETE CASCADE,
  PRIMARY KEY (provider_id, subcategory_id)
);

CREATE TABLE catalog_items (
  id           SERIAL PRIMARY KEY,
  provider_id  INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  section      TEXT NOT NULL DEFAULT '',
  name         TEXT NOT NULL,
  unit         TEXT NOT NULL DEFAULT '',
  price        NUMERIC(10,2) NOT NULL DEFAULT 0,
  available    BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX catalog_provider_idx ON catalog_items (provider_id, sort_order);

ALTER TABLE requests ADD COLUMN preferred_provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
                     ADD COLUMN order_items JSONB NOT NULL DEFAULT '[]';

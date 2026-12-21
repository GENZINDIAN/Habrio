-- One booking card for each kind of fulfilment, which a provider category can add to or change.
--   fulfilment_mechanisms.card  the standard card. NULL = the default of its behaviour (server/lib/cards.js)
--   categories.card             the category's own details, and its changes to the standard ones (same key).
--                               NULL = not set yet: scripts/upgrade-content.js fills it from db/seed/catalog.json
-- Each detail has one level: necessary | on_card | optional | meeting | off.
--
-- The columns these replace (categories.card_schema, card_edited and flow; fulfilment_mechanisms.required_fields;
-- subcategories.flow) stay for now, because the version that is live while this is applied still reads them.
ALTER TABLE fulfilment_mechanisms ADD COLUMN IF NOT EXISTS card JSONB;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS card JSONB;

-- A card changed by hand, or one Habrio did not come with, is kept: the same details, written the new way
UPDATE categories c SET card = (
  SELECT COALESCE(jsonb_agg(x.f ORDER BY x.i), '[]') FROM (
    SELECT i, CASE
        WHEN f->>'key' IN ('preferred_date', 'time_window', 'photos', 'payment', 'notes', 'budget') THEN jsonb_build_object('key', f->>'key', 'level', c.requirement_overrides->>(f->>'key'))
        ELSE jsonb_strip_nulls(jsonb_build_object('key', f->>'key', 'label', f->>'label', 'type', f->>'type', 'options', f->'options',
          'level', COALESCE(c.requirement_overrides->>(f->>'key'), CASE WHEN (f->>'required')::boolean THEN 'necessary' ELSE 'optional' END)))
      END AS f
      FROM jsonb_array_elements(c.card_schema) WITH ORDINALITY t(f, i)
     WHERE f->>'key' NOT IN ('delivery_slot', 'subcategory')
       AND (f->>'key' NOT IN ('preferred_date', 'time_window', 'photos', 'payment', 'notes', 'budget') OR c.requirement_overrides ? (f->>'key'))
  ) x)
 WHERE c.card IS NULL AND (c.card_edited OR c.code IS NULL OR c.code !~ '^PC[0-9]+$');

-- Never live: the levels are on the card now, and there is one chat flow
ALTER TABLE categories DROP COLUMN IF EXISTS requirement_overrides;
ALTER TABLE fulfilment_mechanisms DROP COLUMN IF EXISTS necessary_fields, DROP COLUMN IF EXISTS never_ask;
ALTER TABLE conversation_state DROP COLUMN IF EXISTS flow_version;
ALTER TABLE ai_turns DROP COLUMN IF EXISTS flow_version;
ALTER TABLE eval_runs DROP COLUMN IF EXISTS flow_version;
DELETE FROM settings WHERE key = 'ai_flow_version';

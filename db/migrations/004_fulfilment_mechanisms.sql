-- Habrio no longer depends on the Excel routing master. The catalogue is owned by the admin dashboard:
--   Query category (broad area, editable)  ->  Provider category (who does it)  ->  Fulfilment mechanism (how it is done)
-- The 143 fixed query types are gone: the AI reads the conversation and picks the provider category itself.
-- Their examples, signal words and routing notes are kept on the provider categories, so nothing they taught is lost.

-- ---------- Fulfilment mechanisms (admin-defined; each is built on one of the app's behaviours) ----------
CREATE TABLE fulfilment_mechanisms (
  code              TEXT PRIMARY KEY,                -- e.g. live_booking
  name              TEXT NOT NULL,
  behaviour         TEXT NOT NULL CHECK (behaviour IN ('shop_delivery','self_serve','live_booking','provider_request','custom_request','emergency')),
  description       TEXT NOT NULL DEFAULT '',        -- how it works (admin and AI)
  resident_message  TEXT NOT NULL DEFAULT '',        -- shown under the card / offer in the resident app
  ai_guidance       TEXT NOT NULL DEFAULT '',        -- how the AI should handle needs fulfilled this way
  required_fields   JSONB NOT NULL DEFAULT '[]',     -- card fields every provider category of this mechanism needs
  fee               NUMERIC(10,2),                   -- a fixed Habrio fee, if any (e.g. 50 for an assistant errand)
  fee_note          TEXT NOT NULL DEFAULT '',
  response_text     TEXT NOT NULL DEFAULT '',        -- "within 1–2 days", shown to the resident
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO fulfilment_mechanisms (code, name, behaviour, description, resident_message, ai_guidance, required_fields, fee, fee_note, response_text, sort_order) VALUES
('shop_delivery', 'Shop delivery', 'shop_delivery',
 'A nearby partner shop delivers to the door. The resident orders from the shop''s menu (a cart) or sends a list or prescription. The Habrio Assistant confirms stock and the bill with the shop and marks the order accepted; the shop delivers and the order is completed.',
 'The shop confirms what is in stock and the bill before it delivers. Substitutes only with your OK.',
 'Get the list of items, or a photo of the list or prescription. Never guess items from a sentence. If the shop has a menu, the resident can order straight from it.',
 '[]', NULL, '', 'Usually within 30–60 minutes', 1),
('self_serve', 'Nearby places (self-serve)', 'self_serve',
 'Habrio points the resident to verified places nearby (shops, counters, service points) with distance and timings, and the resident goes themselves. If they would rather not go, a Habrio Assistant can do it for them for a small fee, raised as a custom request.',
 'These places are close by. Rather not go? A Habrio Assistant can do it for you.',
 'Suggest up to 3 places that really fit and are open now. Always mention that a Habrio Assistant can do it for them for the fee.',
 '[]', 50, 'Habrio Assistant runs the errand for you', '', 2),
('live_booking', 'Live booking (provider assigned)', 'live_booking',
 'Habrio takes the booking right away. The AI fills the booking card from the chat, the resident confirms, and the Habrio Assistant assigns one vetted provider from Habrio''s list and coordinates the visit.',
 'A vetted provider is assigned and confirmed with you. Prices follow the Habrio rate card.',
 'Ask only what the provider needs to come prepared (the problem, the tasks). Date, time and payment are picked on the card.',
 '[]', NULL, '', 'Provider confirmed within the response time shown', 3),
('provider_request', 'Provider found on request', 'provider_request',
 'For services Habrio does not keep on call (decorators, photographers, painters, movers, agencies). The resident raises a request with the basics; within 1–2 days the Habrio Assistant finds a suitable provider, shares options or a quote, and sets up a call, visit or meeting. Nothing is booked until the resident agrees.',
 'Your Habrio Assistant will find a suitable provider within 1–2 days and set up a call or visit. Nothing is booked until you agree.',
 'Ask only what is needed to start the search: what it is for, when, and roughly how big or what budget. Leave detailed choices (themes, designs, menus) for the meeting with the provider.',
 '[{"key":"preferred_date","label":"When do you need it?","type":"date","required":false,"kind":"when"},{"key":"budget","label":"Rough budget (₹)","type":"text","required":false,"kind":"extra"}]',
 NULL, '', 'Options within 1–2 days', 4),
('custom_request', 'Custom request', 'custom_request',
 'Something unique a Habrio Assistant can do for the resident: arrange a cab for their parents and see them off, collect a parcel, stand in a queue, get something from a shop Habrio does not list. The Assistant confirms the plan and the service charge before starting; the resident pays only if it is done.',
 'The Habrio team confirms the plan and the service charge before starting. You pay only if it is done.',
 'Raise a custom request ONLY if a Habrio Assistant can really do it: a physical errand or arrangement in or near the society (within about 10 km), legal and safe, doable within a day or two. NOT feasible: anything far away (e.g. 50 km), professional advice (medical, legal, financial), planning or thinking work you can help with right here in the chat (meal plans, ideas, checklists: answer those directly), anything illegal or unsafe.',
 '[]', NULL, 'Service charge confirmed before we start (usually ₹49–₹499)', 'A reply within about 2 hours in working hours', 5),
('emergency', 'Emergency', 'emergency',
 'Fire, gas leak, medical emergency or a break-in. Habrio shows the emergency numbers and what to do at once and alerts the Habrio Assistant. No questions are asked.',
 '', '', '[]', NULL, '', '', 6);

-- ---------- Provider categories move onto the new mechanisms ----------
ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_mechanism_fkey;
UPDATE categories SET mechanism = CASE
    WHEN mechanism IN ('M01','M02') THEN 'shop_delivery'
    WHEN mechanism = 'M08' THEN 'self_serve'
    WHEN mechanism IN ('M03','M04','M05','M09') AND availability = 'live' THEN 'live_booking'
    WHEN mechanism IN ('M03','M04','M05','M09','M06','M07') THEN 'provider_request'
    WHEN mechanism = 'M12' THEN 'emergency'
    WHEN mechanism IN ('M10','M11','M13') THEN 'custom_request'
    WHEN track = 'shop' THEN 'shop_delivery'
    ELSE 'live_booking' END;
-- "Not offered" and "out of scope" rows are switched off: the AI answers those in conversation
UPDATE categories SET active = FALSE WHERE availability IN ('not_offered','out_of_scope');
ALTER TABLE categories ADD CONSTRAINT categories_mechanism_fkey FOREIGN KEY (mechanism) REFERENCES fulfilment_mechanisms(code) ON UPDATE CASCADE ON DELETE SET NULL;
-- Every provider category gets a code the AI can name (hand-made ones had none)
UPDATE categories SET code = 'PCX' || id WHERE code IS NULL;

-- Keep what the query types taught: their examples and signal words become the category's example phrases,
-- their routing notes become guidance for the AI.
DO $$
BEGIN
  IF to_regclass('public.query_types') IS NOT NULL THEN
    UPDATE categories c SET
      example_phrases = trim(both E'\n' FROM concat_ws(E'\n', NULLIF(c.example_phrases, ''), NULLIF(x.signals, ''))),
      ai_context = trim(both E'\n' FROM concat_ws(E'\n', NULLIF(c.ai_context, ''), NULLIF(x.notes, '')))
    FROM (
      SELECT primary_pc,
             'Signal words: ' || string_agg(DISTINCT NULLIF(signals, ''), ', ') AS signals,
             string_agg(DISTINCT CASE WHEN note <> '' THEN name || ': ' || note END, E'\n') AS notes
        FROM query_types WHERE active GROUP BY primary_pc
    ) x
    WHERE x.primary_pc = c.id;
  END IF;
END $$;

-- "Phase 2" and the like are gone: a provider category is offered (active, switched on in the society) or not.
-- Everything that is active is offered in every society; switch individual ones off per society in Societies.
UPDATE society_categories sc SET enabled = TRUE FROM categories c WHERE c.id = sc.category_id AND c.active;
ALTER TABLE categories DROP COLUMN IF EXISTS availability;

-- ---------- Query categories: editable in the admin dashboard ----------
ALTER TABLE query_categories ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

-- ---------- The Excel-only tables ----------
DROP TABLE IF EXISTS query_types;
DROP TABLE IF EXISTS route_mechanisms;

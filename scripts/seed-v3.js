// Content for the chat redesign (migration 005), filled into an existing database. Safe to run again:
// it only fills fields that are still empty and texts that are still the old defaults, so anything edited in
// the admin dashboard is left alone.
import { pool, tx } from '../server/db.js';
import { QC_CONTENT, QC_OLD, MECHANISM_TEXT, MECHANISM_OLD, PLACE_ITEMS, ITEM_DESCRIPTIONS, SAMPLE_SHOPS } from './catalog-content.js';

let qcs = 0;
let mechs = 0;
let places = 0;
let shops = 0;
await tx(async (c) => {
  const q = (sql, params) => c.query(sql, params);
  // Query categories: guidance for the AI and what to say about gaps
  for (const [code, v] of Object.entries(QC_CONTENT)) {
    const r = await q(
      `UPDATE query_categories SET
         ai_context  = CASE WHEN ai_context = '' THEN $2 ELSE ai_context END,
         coming_soon = CASE WHEN coming_soon = '' AND ai_context = '' THEN $3 ELSE coming_soon END,
         not_offered = CASE WHEN not_offered = '' AND ai_context = '' THEN $4 ELSE not_offered END
       WHERE code = $1 AND ai_context = ''`, [code, v.ai_context, v.coming_soon, v.not_offered]);
    qcs += r.rowCount;
  }
  // Guidance rewritten since it was first filled in: replaced only where it is still the old text
  for (const [code, oldText] of Object.entries(QC_OLD)) {
    const r = await q('UPDATE query_categories SET ai_context = $2 WHERE code = $1 AND ai_context = $3', [code, QC_CONTENT[code].ai_context, oldText]);
    qcs += r.rowCount;
  }

  // Mechanisms: self-serve is information only, custom requests are priced by the AI where it can, shops have stores
  for (const [code, v] of Object.entries(MECHANISM_TEXT)) {
    const old = MECHANISM_OLD[code];
    const r = await q(
      `UPDATE fulfilment_mechanisms SET description = $2, resident_message = $3, ai_guidance = $4, fee = $5, fee_note = $6,
              pricing_guide = CASE WHEN pricing_guide = '' THEN $7 ELSE pricing_guide END
        WHERE code = $1 AND description = $8`,
      [code, v.description, v.resident_message, v.ai_guidance, v.fee, v.fee_note, v.pricing_guide, old.description]);
    mechs += r.rowCount;
  }

  // Price lists for the sample places that have none yet
  for (const [name, items] of Object.entries(PLACE_ITEMS)) {
    const place = (await q(`SELECT p.id FROM places p WHERE p.name = $1 AND NOT EXISTS (SELECT 1 FROM place_items i WHERE i.place_id = p.id)`, [name])).rows;
    for (const { id } of place) {
      let i = 0;
      for (const [section, item, unit, price] of items) {
        await q('INSERT INTO place_items (place_id, section, name, unit, price, sort_order) VALUES ($1,$2,$3,$4,$5,$6)', [id, section, item, unit, price, i++]);
      }
      places++;
    }
  }
  for (const [name, text] of Object.entries(ITEM_DESCRIPTIONS)) {
    await q(`UPDATE catalog_items SET description = $2 WHERE name = $1 AND description = ''`, [name, text]);
  }

  // Sample partner shops added later, with their store menus: only where the sample data is in use
  const sample = (await q(`SELECT ps.society_id, p.added_by FROM providers p JOIN provider_societies ps ON ps.provider_id = p.id WHERE p.name = 'Sample Kirana Store' LIMIT 1`)).rows[0];
  for (const shop of sample ? SAMPLE_SHOPS : []) {
    let id = (await q('SELECT id FROM providers WHERE name = $1', [shop.name])).rows[0]?.id;
    if (!id) {
      const area = (await q('SELECT area FROM societies WHERE id = $1', [sample.society_id])).rows[0]?.area || null;
      id = (await q(
        `INSERT INTO providers (type, name, contact_person, phone, area, rate_card, availability_note, verification_status,
                                status, rating_avg, rating_count, jobs_count, notes, added_by, verification_checklist, ai_context)
         VALUES ('shop',$1,$2,$3,$4,$5,$6,'verified','active',$7,$8,$9,'Sample data: replace with a real, verified provider.',$10,$11,$12) RETURNING id`,
        [shop.name, shop.contact, shop.phone, area, shop.rate, shop.avail, shop.rating, Math.round(shop.jobs / 3), shop.jobs, sample.added_by,
          JSON.stringify({ id_proof: true, address_proof: true, reference_check: true, trial_job: true }), shop.rules])).rows[0].id;
      await q(`INSERT INTO provider_categories (provider_id, category_id) SELECT $1, id FROM categories WHERE code = ANY($2)`, [id, shop.pcs]);
      await q('INSERT INTO provider_societies (provider_id, society_id, distance_m) VALUES ($1,$2,$3)', [id, sample.society_id, shop.dist]);
      shops++;
    }
    if (!(await q('SELECT 1 FROM catalog_items WHERE provider_id = $1 LIMIT 1', [id])).rowCount) {
      let i = 0;
      for (const [section, item, unit, price, description] of shop.items) {
        await q('INSERT INTO catalog_items (provider_id, section, name, unit, price, description, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, section, item, unit, price, description, i++]);
      }
    }
  }
});
console.log(`✓ Chat content: ${qcs} query categories given AI guidance, ${mechs} mechanisms updated, ${places} sample places given a price list, ${shops} sample shop(s) added`);

// How residents answer Habrio's questions changed twice: first "tappable options", then "by typing", now typing
// with a few suggestion chips when they help. A live version that still says an older form is replaced by a new
// published version (the old one is archived, as on publish); drafts are updated in place.
const OLD_PHRASES = [
  'one question at a time with tappable options; everything else goes on the card',
  'one question at a time; the resident answers by typing. Everything else goes on the card',
];
const NEW_PHRASE = 'one question at a time; the resident types, or taps one of a few suggested answers when you give them. Everything else goes on the card';
await tx(async (c) => {
  const live = (await c.query(`SELECT * FROM ai_context_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1`)).rows[0];
  const old = live && OLD_PHRASES.find((x) => String(live.content.extra_rules || '').includes(x));
  if (old) {
    const content = { ...live.content, extra_rules: live.content.extra_rules.replace(old, NEW_PHRASE) };
    const next = (await c.query('SELECT COALESCE(max(version),0) + 1 AS v FROM ai_context_versions')).rows[0].v;
    await c.query(`UPDATE ai_context_versions SET status = 'archived' WHERE id = $1`, [live.id]);
    await c.query(`INSERT INTO ai_context_versions (version, content, status, test_notes, author_id, published_at) VALUES ($1,$2,'published',$3,$4, now())`,
      [next, JSON.stringify(content), 'Residents type, or tap one of a few suggested answers when Habrio gives them (suggestion chips).', live.author_id]);
    console.log(`✓ AI context v${next} published: residents type or tap a suggested answer (v${live.version} archived)`);
  }
  for (const phrase of OLD_PHRASES) {
    await c.query(`UPDATE ai_context_versions SET content = jsonb_set(content, '{extra_rules}', to_jsonb(replace(content->>'extra_rules', $1, $2)))
                    WHERE status = 'draft' AND content->>'extra_rules' LIKE '%' || $1 || '%'`, [phrase, NEW_PHRASE]);
  }
});
await pool.end();

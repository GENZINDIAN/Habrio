// A fresh install's catalogue: loads db/seed/catalog.json (query categories, fulfilment mechanisms, provider
// categories with their booking cards and services). Only runs on an empty catalogue: after that the
// catalogue belongs to the admin dashboard. To refresh the file from the database: npm run catalog:export
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../server/config.js';
import { pool, tx } from '../server/db.js';

const existing = (await pool.query('SELECT count(*)::int AS n FROM categories')).rows[0].n;
if (existing > 0) {
  console.log('✓ Catalogue already present (skipped). Edit it in the admin dashboard.');
  await pool.end();
  process.exit(0);
}
const file = path.join(ROOT, 'db', 'seed', 'catalog.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const json = (v) => JSON.stringify(v ?? []);

await tx(async (c) => {
  const q = (sql, params) => c.query(sql, params).then((r) => r.rows);
  for (const m of data.mechanisms) {
    await q(`INSERT INTO fulfilment_mechanisms (code, name, behaviour, description, resident_message, ai_guidance, card, fee, fee_note, response_text, active, sort_order, pricing_guide,
                                                conversation_rules, max_questions, card_lead_in, confirm_label, now_label, soft_offer, supply_check, handover_template)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
             ON CONFLICT (code) DO UPDATE SET name=$2, behaviour=$3, description=$4, resident_message=$5, ai_guidance=$6, card=$7, fee=$8, fee_note=$9,
                                              response_text=$10, active=$11, sort_order=$12, pricing_guide=$13, conversation_rules=$14,
                                              max_questions=$15, card_lead_in=$16, confirm_label=$17, now_label=$18, soft_offer=$19, supply_check=$20, handover_template=$21`,
    [m.code, m.name, m.behaviour, m.description, m.resident_message, m.ai_guidance, m.card ? json(m.card) : null, m.fee, m.fee_note, m.response_text, m.active, m.sort_order, m.pricing_guide || '',
      m.conversation_rules || '', m.max_questions ?? null, m.card_lead_in || '', m.confirm_label || '', m.now_label || '', m.soft_offer || '', m.supply_check || '', m.handover_template || '']);
  }
  // Where a mechanism falls back to another one: once all of them are there
  for (const m of data.mechanisms) if (m.fallback_mechanism) await q('UPDATE fulfilment_mechanisms SET fallback_mechanism = $2 WHERE code = $1', [m.code, m.fallback_mechanism]);
  for (const qc of data.query_categories) {
    await q(`INSERT INTO query_categories (code, name, icon, covers, life_area, ai_context, coming_soon, not_offered, sort_order, disambiguation, safety, info_faq)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
             ON CONFLICT (code) DO NOTHING`, [qc.code, qc.name, qc.icon, qc.covers, qc.life_area || '', qc.ai_context || '', qc.coming_soon || '', qc.not_offered || '', qc.sort_order,
      qc.disambiguation || '', qc.safety || '', qc.info_faq || '']);
  }
  for (const pc of data.categories) {
    const [row] = await q(
      `INSERT INTO categories (code, name, icon, track, qc_code, mechanism, description, example_phrases, sla_minutes, sla_target, provider_type, timing_modes,
                               services, exclusions, provider_supply, rate_rules, fallback_message, ai_context, pricing_policy, card, active, sort_order, info_answers)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING id`,
      [pc.code, pc.name, pc.icon, pc.track, pc.qc_code, pc.mechanism, pc.description, pc.example_phrases, pc.sla_minutes, pc.sla_target, pc.provider_type,
        pc.timing_modes, pc.services, pc.exclusions, pc.provider_supply, pc.rate_rules, pc.fallback_message, pc.ai_context, pc.pricing_policy,
        json(pc.card), pc.active, pc.sort_order, pc.info_answers || '']);
    let i = 0;
    for (const s of pc.services_list || []) {
      await q('INSERT INTO subcategories (category_id, name, ai_context, pricing_policy, sort_order) VALUES ($1,$2,$3,$4,$5)', [row.id, s.name, s.ai_context || '', s.pricing_policy || '', i++]);
    }
  }
});
console.log(`✓ Catalogue loaded: ${data.query_categories.length} query categories, ${data.mechanisms.length} fulfilment mechanisms, ${data.categories.length} provider categories`);
await pool.end();

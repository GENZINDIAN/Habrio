// Saves the catalogue as it is now in the database (query categories, fulfilment mechanisms, provider categories
// with their booking cards and services) to db/seed/catalog.json. A fresh install starts from that file
// (scripts/seed-catalog.js). Run it after editing the catalogue in the admin dashboard:  npm run catalog:export
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../server/config.js';
import { pool, many } from '../server/db.js';

const qcs = await many('SELECT code, name, icon, covers, life_area, ai_context, coming_soon, not_offered, sort_order, disambiguation, safety, info_faq FROM query_categories ORDER BY sort_order, code');
const mechanisms = await many(`SELECT code, name, behaviour, description, resident_message, ai_guidance, pricing_guide, card, fee, fee_note, response_text, active, sort_order,
                                        conversation_rules, max_questions, card_lead_in, confirm_label, now_label, soft_offer, supply_check, fallback_mechanism, handover_template
                                 FROM fulfilment_mechanisms ORDER BY sort_order, code`);
const categories = await many(
  `SELECT c.code, c.name, c.icon, c.track, c.qc_code, c.mechanism, c.description, c.example_phrases, c.sla_minutes, c.sla_target, c.provider_type,
          c.timing_modes, c.services, c.exclusions, c.provider_supply, c.rate_rules, c.fallback_message, c.ai_context, c.pricing_policy,
          c.card, c.active, c.sort_order, c.info_answers,
          COALESCE((SELECT json_agg(json_build_object('name', s.name, 'ai_context', s.ai_context, 'pricing_policy', s.pricing_policy) ORDER BY s.sort_order, s.name)
                      FROM subcategories s WHERE s.category_id = c.id AND s.active), '[]') AS services_list
     FROM categories c ORDER BY c.sort_order, c.code`);
const file = path.join(ROOT, 'db', 'seed', 'catalog.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify({ exported_at: new Date().toISOString(), query_categories: qcs, mechanisms, categories }, null, 1)}\n`);
console.log(`✓ Saved ${qcs.length} query categories, ${mechanisms.length} mechanisms and ${categories.length} provider categories to db/seed/catalog.json`);
await pool.end();

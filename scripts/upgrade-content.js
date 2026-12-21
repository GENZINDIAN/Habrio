// Brings an existing database up to date with content that came after it was set up: the booking cards, and the "which
// one?" questions, safety notes and common questions of the query categories. All of it comes from db/seed/catalog.json.
// Safe to run again: it only fills what is still empty and replaces texts that are still the old defaults, so anything
// edited in the admin dashboard is left alone.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../server/config.js';
import { pool, tx } from '../server/db.js';

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'db', 'seed', 'catalog.json'), 'utf8'));

// The wording Habrio first came with: replaced by today's, also on a card the admin changed otherwise
const OLD_LABELS = ['Tasks', 'Hours needed', 'Flat size'];
const OLD_GUIDANCE = { live_booking: 'Ask only what the provider needs to come prepared (the problem, the tasks). Date, time and payment are picked on the card.' };

const done = { areas: 0, cards: 0, touched: 0 };
await tx(async (c) => {
  const q = (sql, params) => c.query(sql, params);
  for (const qc of catalog.query_categories) {
    done.areas += (await q(
      `UPDATE query_categories SET disambiguation = $2, safety = $3, info_faq = $4
        WHERE code = $1 AND disambiguation = '' AND safety = '' AND info_faq = ''`, [qc.code, qc.disambiguation || '', qc.safety || '', qc.info_faq || ''])).rowCount;
  }
  for (const m of catalog.mechanisms) {
    if (OLD_GUIDANCE[m.code]) await q('UPDATE fulfilment_mechanisms SET ai_guidance = $2 WHERE code = $1 AND ai_guidance = $3', [m.code, m.ai_guidance, OLD_GUIDANCE[m.code]]);
  }
  const ours = new Map(catalog.categories.map((pc) => [pc.code, pc.card]));
  for (const { id, code, card } of (await q('SELECT id, code, card FROM categories')).rows) {
    const standard = ours.get(code);
    if (card === null) {
      await q('UPDATE categories SET card = $2 WHERE id = $1', [id, JSON.stringify(standard || [])]);
      done.cards++;
    } else if (standard) {
      // A card changed by hand keeps its details and levels; it only gains the answers to tap and today's wording
      const next = card.map((f) => {
        const s = standard.find((x) => x.key === f.key && x.type === f.type);
        return s ? { ...f, ...(OLD_LABELS.includes(f.label) ? { label: s.label } : {}), ...(!f.options && s.options ? { options: s.options } : {}) } : f;
      });
      if (JSON.stringify(next) === JSON.stringify(card)) continue;
      await q('UPDATE categories SET card = $2 WHERE id = $1', [id, JSON.stringify(next)]);
      done.touched++;
    }
  }
});
console.log(`✓ Content: ${done.areas} query categories and ${done.cards} booking cards filled, ${done.touched} cards of your own given today's wording`);
await pool.end();

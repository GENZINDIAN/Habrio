// Sample shop menus for the sample shops. Only fills shops that have no menu yet, so anything edited in the
// admin dashboard is left alone. Prices are SAMPLES: replace them.
import { pool, tx } from '../server/db.js';
import { AI_CONTEXT, OLD_CUSTOM_REQUEST_RULES } from './seed-data.js';

const MENUS = {
  'Sample Kirana Store': { rules: 'Delivers within 30 minutes. Free delivery above ₹300.', items: [['Staples', 'Atta', '5 kg', 265], ['Staples', 'Basmati rice', '1 kg', 140], ['Staples', 'Toor dal', '1 kg', 170], ['Staples', 'Sunflower oil', '1 L', 145], ['Dairy and bakery', 'Toned milk', '1 L', 60], ['Dairy and bakery', 'Brown bread', '400 g', 50], ['Dairy and bakery', 'Eggs', '12 pcs', 96], ['Dairy and bakery', 'Paneer', '200 g', 90]] },
  'Sample Fruit and Veg Vendor': { rules: 'Vegetables sourced each morning.', items: [['Vegetables', 'Onion', '1 kg', 40], ['Vegetables', 'Tomato', '1 kg', 45], ['Vegetables', 'Potato', '1 kg', 35], ['Vegetables', 'Coriander', '1 bunch', 15], ['Fruits', 'Banana', '12 pcs', 60], ['Fruits', 'Apple', '1 kg', 180]] },
  'Sample Chemist': { rules: 'Prescription medicines only against a prescription photo.', items: [['Everyday', 'ORS sachets', '4 pack', 90], ['Everyday', 'Antiseptic liquid', '250 ml', 140], ['Everyday', 'Adhesive bandages', '20 pcs', 60], ['Baby care', 'Diapers (M)', '30 pcs', 450]] },
  'Sample Home Tiffin (Meena)': { rules: 'Order lunch by 10 am and dinner by 4 pm.', items: [['Meals', 'Veg thali', '1 plate', 120], ['Meals', 'Mini meal', '1 box', 90], ['Extras', 'Chapati', '4 pcs', 40], ['Extras', 'Gulab jamun', '2 pcs', 50]] },
};

await tx(async (c) => {
  for (const [name, menu] of Object.entries(MENUS)) {
    const p = (await c.query(`SELECT id FROM providers p WHERE name = $1 AND NOT EXISTS (SELECT 1 FROM catalog_items i WHERE i.provider_id = p.id)`, [name])).rows[0];
    if (!p) continue;
    await c.query(`UPDATE providers SET ai_context = $2 WHERE id = $1 AND ai_context = ''`, [p.id, menu.rules]);
    let i = 0;
    for (const [section, item, unit, price] of menu.items) {
      await c.query('INSERT INTO catalog_items (provider_id, section, name, unit, price, sort_order) VALUES ($1,$2,$3,$4,$5,$6)', [p.id, section, item, unit, price, i++]);
    }
  }
});
console.log('✓ Sample shop menus are in place');

// The AI context gained "About Habrio" (what general questions are answered from). Add it to the live and draft
// versions that do not have it yet, and update the custom request rule if it is still the old default text.
const added = await pool.query(
  `UPDATE ai_context_versions SET content = content || jsonb_build_object('about_habrio', $1::text)
    WHERE status IN ('published','draft') AND COALESCE(content->>'about_habrio', '') = '' RETURNING id`, [AI_CONTEXT.about_habrio]);
await pool.query(
  `UPDATE ai_context_versions SET content = jsonb_set(content, '{custom_request_rules}', to_jsonb($1::text))
    WHERE status IN ('published','draft') AND content->>'custom_request_rules' = $2`, [AI_CONTEXT.custom_request_rules, OLD_CUSTOM_REQUEST_RULES]);
if (added.rowCount) console.log('✓ Added "About Habrio" to the AI context');
await pool.end();

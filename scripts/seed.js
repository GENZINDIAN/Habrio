// Loads starting data for the launch society. Safe to run twice: it skips if data already exists.
// To start over: `npm run db:reset` (deletes everything, then migrates and seeds again).
import { pool, tx } from '../server/db.js';
import { todayIST } from '../server/lib/cards.js';
import {
  SOCIETY, USERS, PROVIDERS, SHOP_MENUS, PLACES, PLACE_ITEMS, PLANS, AI_CONTEXT, SETTINGS, PRICING_RULES,
} from './seed-data.js';

const existing = await pool.query('SELECT count(*)::int AS n FROM societies');
if (existing.rows[0].n > 0) {
  console.log('✓ Seed data already present (skipped). Use `npm run db:reset` to start over.');
  await pool.end();
  process.exit(0);
}

await tx(async (c) => {
  const q = (sql, params) => c.query(sql, params).then((r) => r.rows);
  const one = async (sql, params) => (await q(sql, params))[0];

  // Settings
  for (const [key, value] of Object.entries(SETTINGS)) {
    await q('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, JSON.stringify(value)]);
  }

  // Plans and pricing
  for (const p of PLANS) {
    await q('INSERT INTO plans (name, price_monthly, benefits, sort_order) VALUES ($1,$2,$3,$4)', [p.name, p.price, p.benefits, p.sort]);
  }
  for (const r of PRICING_RULES) {
    await q('INSERT INTO pricing_rules (name, kind, value, min_amount, max_amount) VALUES ($1,$2,$3,$4,$5)',
      [r.name, r.kind, r.value, r.min_amount, r.max_amount]);
  }

  // Society and towers
  const society = await one(
    `INSERT INTO societies (name, area, city, address, invite_code, shop_radius_m, ai_notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [SOCIETY.name, SOCIETY.area, SOCIETY.city, SOCIETY.address, SOCIETY.invite_code, SOCIETY.shop_radius_m, SOCIETY.ai_notes],
  );
  const towers = {};
  for (const t of SOCIETY.towers) {
    towers[t] = (await one('INSERT INTO towers (society_id, name) VALUES ($1,$2) RETURNING id', [society.id, t])).id;
  }

  // Provider categories come from the catalogue (scripts/seed-catalog.js, which runs before this).
  // The launch society is offered every active category; switch individual ones off in Admin → Societies.
  const catIds = {};
  const pcs = await q('SELECT id, code, active FROM categories');
  if (!pcs.length) throw new Error('The catalogue is not loaded. Run: node scripts/seed-catalog.js');
  for (const pc of pcs) {
    catIds[pc.code] = pc.id;
    await q('INSERT INTO society_categories (society_id, category_id, enabled) VALUES ($1,$2,$3)', [society.id, pc.id, pc.active]);
  }

  // Users and households
  const users = {};
  for (const u of USERS) {
    let householdId = null;
    if (u.role === 'resident') {
      householdId = (await one(
        `INSERT INTO households (society_id, tower_id, flat, name, verification_status)
         VALUES ($1,$2,$3,$4,'verified') RETURNING id`,
        [society.id, towers[u.tower], u.flat, u.household],
      )).id;
    }
    users[u.phone] = await one(
      `INSERT INTO users (phone, name, role, society_id, household_id, status)
       VALUES ($1,$2,$3,$4,$5,'active') RETURNING *`,
      [u.phone, u.name, u.role, u.role === 'admin' ? null : society.id, householdId],
    );
  }
  const admin = users['9000000001'];
  const assistant = users['9000000002'];

  // Providers
  const provIds = {};
  for (const p of PROVIDERS) {
    const row = await one(
      `INSERT INTO providers (type, name, contact_person, phone, area, rate_card, availability_note, verification_status,
                              status, rating_avg, rating_count, jobs_count, notes, added_by, verification_checklist, ai_context)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'verified','active',$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [p.type, p.name, p.contact || null, p.phone, SOCIETY.area, p.rate, p.avail, p.rating, Math.round(p.jobs / 3), p.jobs,
        'Sample data: replace with a real, verified provider.', admin.id,
        JSON.stringify({ id_proof: true, address_proof: true, reference_check: true, trial_job: true }), SHOP_MENUS[p.name]?.rules || ''],
    );
    provIds[p.name] = row.id;
    for (const code of p.pcs) await q('INSERT INTO provider_categories VALUES ($1,$2)', [row.id, catIds[code]]);
    await q('INSERT INTO provider_societies (provider_id, society_id, distance_m) VALUES ($1,$2,$3)', [row.id, society.id, p.dist ?? null]);
    for (const [i, [section, item, unit, price, description = '']] of (SHOP_MENUS[p.name]?.items || []).entries()) {
      await q('INSERT INTO catalog_items (provider_id, section, name, unit, price, description, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)', [row.id, section, item, unit, price, description, i]);
    }
  }

  // Self-service places
  for (const p of PLACES) {
    const place = await one(
      `INSERT INTO places (society_id, name, kind, tags, address, distance_m, timings, delivers, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Sample data') RETURNING id`,
      [society.id, p.name, p.kind, p.tags, SOCIETY.area, p.distance_m, p.timings, p.delivers],
    );
    for (const [i, [section, item, unit, price]] of (PLACE_ITEMS[p.name] || []).entries()) {
      await q('INSERT INTO place_items (place_id, section, name, unit, price, sort_order) VALUES ($1,$2,$3,$4,$5,$6)', [place.id, section, item, unit, price, i]);
    }
  }

  // AI context v1 (published)
  await q(
    `INSERT INTO ai_context_versions (version, content, status, author_id, published_at, test_notes)
     VALUES (1, $1, 'published', $2, now(), 'Initial version from the build plan.')`,
    [JSON.stringify(AI_CONTEXT), admin.id],
  );

  // A few demo requests so the Assistant queue is not empty
  const priya = users['9000000011'];
  const arjun = users['9000000012'];
  const addRequest = async (r) => {
    const req = await one(
      `INSERT INTO requests (type, society_id, household_id, resident_id, category_id, subcategory, title, card_data, ai_brief,
                             status, priority, assigned_assistant_id, assigned_provider_id, sla_due_at, created_at, updated_at,
                             completed_at, quote_cost, quote_premium, quote_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now() - ($14 || ' minutes')::interval + ($15 || ' minutes')::interval,
               now() - ($14 || ' minutes')::interval, now(), $16, $17, $18, $19) RETURNING id`,
      [r.type, society.id, r.who.household_id, r.who.id, r.cat ? catIds[r.cat] : null, r.sub || null, r.title,
        JSON.stringify(r.card || {}), r.brief || '', r.status, r.priority || 'normal', r.status === 'created' ? null : assistant.id,
        r.provider ? provIds[r.provider] : null, String(r.ageMin), String(r.sla || 120),
        r.status === 'completed' ? new Date() : null, r.quoteCost ?? null, r.quotePremium ?? null, r.quoteStatus || 'none'],
    );
    await q(`INSERT INTO status_events (request_id, event, to_status, actor_id, actor_role, note, created_at)
             VALUES ($1,'status','created',$2,'resident','Raised from chat', now() - ($3 || ' minutes')::interval)`,
    [req.id, r.who.id, String(r.ageMin)]);
    if (r.status !== 'created') {
      await q(`INSERT INTO status_events (request_id, event, from_status, to_status, actor_id, actor_role, note)
               VALUES ($1,'status','created',$2,$3,'assistant',$4)`, [req.id, r.status, assistant.id, r.note || '']);
    }
    return req.id;
  };

  await addRequest({ type: 'booking', who: priya, cat: 'PC005', sub: 'Water leakage / dripping tap', title: 'Plumber: shower mixer leaking',
    card: { problem: 'Shower mixer in the master bathroom is leaking from the handle.', preferred_date: todayIST(), time_window: 'Evening (4–8 pm)' },
    brief: 'Looks like a shower mixer cartridge/handle leak. May need a replacement mixer.', status: 'created', priority: 'urgent', ageMin: 25 });
  await addRequest({ type: 'booking', who: arjun, cat: 'PC011', sub: 'AC not cooling / service', title: 'AC service: bedroom split AC not cooling',
    card: { appliance: 'Split AC', brand: 'Voltas', issue: 'Bedroom split AC (1.5 ton) not cooling well.', preferred_date: todayIST(1), time_window: 'Morning (8 am–12 pm)' },
    brief: 'Split AC low cooling: service first, gas check if needed.', status: 'assigned', provider: 'Sample AC Technician (Faiz)', ageMin: 140, sla: 180, note: 'Faiz will visit tomorrow morning' });
  await addRequest({ type: 'custom', who: priya, title: 'Get school shoes repaired',
    brief: 'Resident wants the team to take her son\'s school shoes (sole coming off) to a cobbler and bring them back by Friday. Budget up to ₹300.',
    status: 'created', ageMin: 50 });
  const done = await addRequest({ type: 'booking', who: arjun, cat: 'PC042', sub: 'Ironing / pressing', title: 'Ironing pickup: 15 clothes',
    card: { items: ['10 shirts', '5 trousers'], preferred_date: todayIST(-1), time_window: 'Morning (8 am–12 pm)' },
    status: 'completed', provider: 'Sample Ironing Stall (Tower C gate)', ageMin: 60 * 26 });
  await q('INSERT INTO ratings (request_id, resident_id, provider_id, score, comment) VALUES ($1,$2,$3,5,$4)',
    [done, arjun.id, provIds['Sample Ironing Stall (Tower C gate)'], 'Quick and neat']);
});

console.log('✓ Seeded launch society "Level The Residences" with the routing master, sample providers, places, demo users and requests');
console.log('  Demo log-ins (OTP code 123456 in dev mode):');
for (const u of USERS) console.log(`   ${u.role.padEnd(9)} ${u.phone}  ${u.name}`);
await pool.end();

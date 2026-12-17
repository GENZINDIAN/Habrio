// Admin dashboard API: societies, categories and booking cards, AI context (versioned, with test chat),
// providers and shops, places, requests, users, pricing and plans, reports, AI logs.
import { Router } from 'express';
import { many, one, tx } from '../db.js';
import { requireRole } from '../auth.js';
import { bad, intParam, str, requestCode, normalizePhone, notFound } from '../lib/http.js';
import { validFlow } from '../lib/flow.js';
import { BEHAVIOURS } from '../lib/catalog.js';
import { routeMessage } from '../ai/router.js';
import { clearKnowledgeCache } from '../ai/knowledge.js';
import { logEvent, STATUSES } from '../lib/requests.js';

const r = Router();
r.use(requireRole('admin'));

const bool = (v) => v === true || v === 'true' || v === 1;
const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

// ---------------- Societies ----------------
r.get('/societies', async (_req, res) => {
  const societies = await many(
    `SELECT s.*,
       (SELECT json_agg(t ORDER BY t.name) FROM towers t WHERE t.society_id = s.id) AS towers,
       (SELECT json_agg(json_build_object('id', u.id, 'name', u.name, 'phone', u.phone)) FROM users u WHERE u.society_id = s.id AND u.role = 'assistant') AS assistants,
       (SELECT count(*) FROM households h WHERE h.society_id = s.id) AS households
     FROM societies s ORDER BY s.name`);
  res.json({ societies });
});

r.post('/societies', async (req, res) => {
  const b = req.body;
  if (!str(b.name) || !str(b.inviteCode)) throw bad('Name and invite code are required');
  const s = await tx(async (db) => {
    const row = await one(
      `INSERT INTO societies (name, area, city, address, invite_code, require_approval, shop_radius_m, ai_notes)
       VALUES ($1,$2,$3,$4,upper($5),$6,$7,$8) RETURNING *`,
      [str(b.name, 120), str(b.area, 120), str(b.city, 60), str(b.address, 300), str(b.inviteCode, 40),
        bool(b.requireApproval), Number(b.shopRadiusM) || 400, str(b.aiNotes, 3000)], db);
    // New societies start with every category listed but switched off
    await one(`INSERT INTO society_categories (society_id, category_id, enabled) SELECT $1, id, FALSE FROM categories RETURNING society_id`, [row.id], db);
    return row;
  });
  res.json({ society: s });
});

r.put('/societies/:id', async (req, res) => {
  const b = req.body;
  const s = await one(
    `UPDATE societies SET name=$2, area=$3, city=$4, address=$5, invite_code=upper($6), require_approval=$7, shop_radius_m=$8, ai_notes=$9, active=$10
      WHERE id=$1 RETURNING *`,
    [intParam(req.params.id), str(b.name, 120), str(b.area, 120), str(b.city, 60), str(b.address, 300), str(b.inviteCode ?? b.invite_code, 40),
      bool(b.requireApproval ?? b.require_approval), Number(b.shopRadiusM ?? b.shop_radius_m) || 400, str(b.aiNotes ?? b.ai_notes, 3000), b.active !== false]);
  if (!s) throw notFound();
  res.json({ society: s });
});

r.post('/societies/:id/towers', async (req, res) => {
  const name = str(req.body.name, 60);
  if (!name) throw bad('Tower name required');
  res.json({ tower: await one('INSERT INTO towers (society_id, name) VALUES ($1,$2) RETURNING *', [intParam(req.params.id), name]) });
});

r.delete('/towers/:id', async (req, res) => {
  const id = intParam(req.params.id);
  const used = await one('SELECT count(*) AS n FROM households WHERE tower_id = $1', [id]);
  if (used.n) throw bad('Households live in this tower; rename it instead');
  await one('DELETE FROM towers WHERE id = $1 RETURNING id', [id]);
  res.json({ ok: true });
});

r.get('/societies/:id/categories', async (req, res) => {
  const rows = await many(
    // Which provider categories are offered in this society. Emergencies work everywhere, so they are not listed.
    `SELECT c.id, c.code, c.name, c.icon, c.track, c.active, c.mechanism, m.name AS mechanism_name, COALESCE(sc.enabled, FALSE) AS enabled
       FROM categories c LEFT JOIN society_categories sc ON sc.category_id = c.id AND sc.society_id = $1
       LEFT JOIN fulfilment_mechanisms m ON m.code = c.mechanism
      WHERE COALESCE(m.behaviour, '') <> 'emergency'
      ORDER BY c.sort_order, c.name`, [intParam(req.params.id)]);
  res.json({ categories: rows });
});

r.put('/societies/:id/categories/:categoryId', async (req, res) => {
  await one(
    `INSERT INTO society_categories (society_id, category_id, enabled) VALUES ($1,$2,$3)
     ON CONFLICT (society_id, category_id) DO UPDATE SET enabled = EXCLUDED.enabled RETURNING society_id`,
    [intParam(req.params.id), intParam(req.params.categoryId), bool(req.body.enabled)]);
  res.json({ ok: true });
});

// ---------------- Categories and booking cards ----------------
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'choice', 'items', 'photo'];
function validSchema(schema) {
  if (!Array.isArray(schema)) throw bad('Booking card must be a list of fields');
  const keys = new Set();
  return schema.map((f, i) => {
    const key = str(f.key, 40).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!key) throw bad(`Field ${i + 1} needs a key`);
    if (keys.has(key)) throw bad(`Two fields use the key "${key}"`);
    keys.add(key);
    if (!FIELD_TYPES.includes(f.type)) throw bad(`Field "${key}" has an unknown type`);
    // kind: detail = asked in chat when it matters, extra = optional, when = time (tap buttons on the card), card = tap on the card only
    const out = { key, label: str(f.label, 120) || key, type: f.type, required: bool(f.required), kind: ['detail', 'extra', 'when', 'card'].includes(f.kind) ? f.kind : 'detail' };
    if (f.type === 'choice') {
      out.options = (Array.isArray(f.options) ? f.options : String(f.options || '').split('\n')).map((o) => str(o, 120)).filter(Boolean);
      if (!out.options.length) throw bad(`Choice field "${key}" needs options`);
    }
    return out;
  });
}

r.get('/categories', async (_req, res) => {
  const cats = await many(
    `SELECT c.*, (SELECT json_agg(s ORDER BY s.sort_order, s.name) FROM subcategories s WHERE s.category_id = c.id) AS subcategories,
            (SELECT count(*) FROM provider_categories pc WHERE pc.category_id = c.id) AS provider_count
       FROM categories c ORDER BY c.sort_order, c.name`);
  res.json({ categories: cats.map((c) => ({ ...c, subcategories: c.subcategories || [] })) });
});

/** The same card written in one canonical form, so "changed by hand" is not triggered by key order alone. */
const canonicalSchema = (schema) => {
  try { return JSON.stringify(validSchema(schema || [])); } catch { return JSON.stringify(schema || []); }
};

async function saveCategory(id, b) {
  const schema = validSchema(b.card_schema || []);
  const params = [str(b.track, 10), str(b.name, 120), str(b.icon, 8) || '🧰', str(b.description, 2000), str(b.example_phrases, 3000),
    Number(b.sla_minutes) || 120, JSON.stringify(schema), Number(b.sort_order) || 0, b.active !== false];
  if (!['service', 'shop', 'both'].includes(params[0])) throw bad('Track must be service, shop or both');
  if (!params[1]) throw bad('Category name required');
  const prev = id ? await one('SELECT card_schema FROM categories WHERE id = $1', [id]) : null;
  const cardChanged = Boolean(prev) && canonicalSchema(prev.card_schema) !== JSON.stringify(schema);
  const saved = await tx(async (db) => {
    const cat = id
      ? await one(`UPDATE categories SET track=$1, name=$2, icon=$3, description=$4, example_phrases=$5, sla_minutes=$6, card_schema=$7, sort_order=$8, active=$9
                    WHERE id=$10 RETURNING *`, [...params, id], db)
      : await one(`INSERT INTO categories (track, name, icon, description, example_phrases, sla_minutes, card_schema, sort_order, active)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, params, db);
    if (!cat) throw notFound();
    if (b.ai_context !== undefined) {
      await one('UPDATE categories SET ai_context = $2, pricing_policy = $3, flow = $4 WHERE id = $1 RETURNING id',
        [cat.id, str(b.ai_context, 3000), str(b.pricing_policy, 2000), JSON.stringify(validFlow(b.flow))], db);
    }
    // Where it sits and how it is fulfilled
    if (b.mechanism !== undefined) {
      const mech = b.mechanism ? await one('SELECT code FROM fulfilment_mechanisms WHERE code = $1', [str(b.mechanism, 40)], db) : null;
      if (b.mechanism && !mech) throw bad('Unknown fulfilment mechanism');
      const qc = b.qc_code ? await one('SELECT code FROM query_categories WHERE code = $1', [str(b.qc_code, 20)], db) : null;
      if (b.qc_code && !qc) throw bad('Unknown query category');
      await one(`UPDATE categories SET mechanism = $2, qc_code = $3, clarifying = $4, fallback_message = $5, rate_rules = $6, exclusions = $7, services = $8,
                        timing_modes = $9, card_edited = card_edited OR $10 WHERE id = $1 RETURNING id`,
        [cat.id, mech?.code || null, qc?.code || null, str(b.clarifying, 3000), str(b.fallback_message, 1500), str(b.rate_rules, 3000), str(b.exclusions, 3000),
          str(b.services, 3000), str(b.timing_modes, 200), cardChanged], db);
    }
    if (Array.isArray(b.subcategories)) {
      const names = b.subcategories.map((s) => str(typeof s === 'string' ? s : s.name, 120)).filter(Boolean);
      await one('UPDATE subcategories SET active = FALSE WHERE category_id = $1 RETURNING id', [cat.id], db);
      let i = 0;
      for (const n of names) {
        await one(`INSERT INTO subcategories (category_id, name, sort_order, active) VALUES ($1,$2,$3,TRUE)
                   ON CONFLICT (category_id, name) DO UPDATE SET active = TRUE, sort_order = EXCLUDED.sort_order RETURNING id`, [cat.id, n, i++], db);
      }
    }
    for (const s of Array.isArray(b.sub_config) ? b.sub_config : []) {
      await one('UPDATE subcategories SET ai_context = $3, pricing_policy = $4, flow = $5 WHERE category_id = $1 AND name = $2 RETURNING id',
        [cat.id, str(s.name, 120), str(s.ai_context, 3000), str(s.pricing_policy, 2000), JSON.stringify(validFlow(s.flow))], db);
    }
    if (!id) {
      // A new provider category gets a code the AI can name, and is offered in every society straight away
      await one(`UPDATE categories SET code = 'PCX' || id WHERE id = $1 AND code IS NULL RETURNING id`, [cat.id], db);
      await one(`INSERT INTO society_categories (society_id, category_id, enabled) SELECT id, $1, TRUE FROM societies RETURNING category_id`, [cat.id], db);
    }
    return cat;
  });
  clearKnowledgeCache(); // the chat reads categories through a 30-second cache
  return saved;
}

r.post('/categories', async (req, res) => res.json({ category: await saveCategory(null, req.body) }));
r.put('/categories/:id', async (req, res) => res.json({ category: await saveCategory(intParam(req.params.id), req.body) }));

// ---------------- Query categories (broad areas) ----------------
r.get('/query-categories', async (_req, res) => {
  const [qcs, pcs] = await Promise.all([
    many('SELECT * FROM query_categories ORDER BY sort_order, name'),
    many(`SELECT c.id, c.code, c.name, c.icon, c.active, c.qc_code, c.mechanism, m.name AS mechanism_name, m.behaviour,
                 (SELECT count(*)::int FROM provider_categories pc WHERE pc.category_id = c.id) AS provider_count
            FROM categories c LEFT JOIN fulfilment_mechanisms m ON m.code = c.mechanism ORDER BY c.sort_order, c.name`),
  ]);
  res.json({ qcs, pcs });
});

// No on/off: every message is welcome. What the AI is told about an area, and what to say about its gaps.
async function saveQueryCategory(code, b) {
  const name = str(b.name, 120);
  if (!name) throw bad('Name required');
  const vals = [name, str(b.icon, 8) || '🧰', str(b.covers, 1000), str(b.ai_context, 4000), str(b.coming_soon, 3000), str(b.not_offered, 3000), Number(b.sort_order) || 0];
  if (code) {
    return one('UPDATE query_categories SET name=$2, icon=$3, covers=$4, ai_context=$5, coming_soon=$6, not_offered=$7, sort_order=$8 WHERE code=$1 RETURNING *', [code, ...vals]);
  }
  const next = await one(`SELECT 'QC' || lpad((COALESCE(max(substring(code from 3)::int), 0) + 1)::text, 2, '0') AS code FROM query_categories WHERE code ~ '^QC[0-9]+$'`);
  return one('INSERT INTO query_categories (code, name, icon, covers, ai_context, coming_soon, not_offered, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [next.code, ...vals]);
}
r.post('/query-categories', async (req, res) => { const qc = await saveQueryCategory(null, req.body); clearKnowledgeCache(); res.json({ qc }); });
r.put('/query-categories/:code', async (req, res) => {
  const qc = await saveQueryCategory(str(req.params.code, 20), req.body);
  if (!qc) throw notFound();
  clearKnowledgeCache();
  res.json({ qc });
});

// ---------------- Fulfilment mechanisms ----------------
r.get('/mechanisms', async (_req, res) => {
  const mechanisms = await many(
    `SELECT m.*, (SELECT count(*)::int FROM categories c WHERE c.mechanism = m.code) AS category_count,
            (SELECT json_agg(json_build_object('id', c.id, 'code', c.code, 'name', c.name, 'icon', c.icon, 'active', c.active) ORDER BY c.sort_order, c.name)
               FROM categories c WHERE c.mechanism = m.code) AS categories
       FROM fulfilment_mechanisms m ORDER BY m.sort_order, m.name`);
  res.json({ mechanisms: mechanisms.map((m) => ({ ...m, categories: m.categories || [] })), behaviours: BEHAVIOURS });
});

async function saveMechanism(code, b) {
  const name = str(b.name, 120);
  if (!name) throw bad('Name required');
  if (!BEHAVIOURS[b.behaviour]) throw bad('Choose what the app does for this mechanism');
  const fee = b.fee === '' || b.fee === null || b.fee === undefined ? null : Number(b.fee);
  if (fee !== null && !(fee >= 0)) throw bad('Fee must be a number');
  const vals = [name, b.behaviour, str(b.description, 3000), str(b.resident_message, 1000), str(b.ai_guidance, 3000), JSON.stringify(validSchema(b.required_fields || [])),
    fee, str(b.fee_note, 300), str(b.response_text, 200), b.active !== false, Number(b.sort_order) || 0, str(b.pricing_guide, 3000)];
  if (code) {
    return one(`UPDATE fulfilment_mechanisms SET name=$2, behaviour=$3, description=$4, resident_message=$5, ai_guidance=$6, required_fields=$7,
                       fee=$8, fee_note=$9, response_text=$10, active=$11, sort_order=$12, pricing_guide=$13 WHERE code=$1 RETURNING *`, [code, ...vals]);
  }
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'mechanism';
  let newCode = base;
  for (let i = 2; await one('SELECT 1 FROM fulfilment_mechanisms WHERE code = $1', [newCode]); i++) newCode = `${base}_${i}`;
  return one(`INSERT INTO fulfilment_mechanisms (code, name, behaviour, description, resident_message, ai_guidance, required_fields, fee, fee_note, response_text, active, sort_order, pricing_guide)
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`, [newCode, ...vals]);
}
r.post('/mechanisms', async (req, res) => { const mechanism = await saveMechanism(null, req.body); clearKnowledgeCache(); res.json({ mechanism }); });
r.put('/mechanisms/:code', async (req, res) => {
  const mechanism = await saveMechanism(str(req.params.code, 40), req.body);
  if (!mechanism) throw notFound();
  clearKnowledgeCache();
  res.json({ mechanism });
});

// ---------------- AI context ----------------
r.get('/ai-context', async (_req, res) => {
  const versions = await many(
    `SELECT v.id, v.version, v.status, v.test_notes, v.published_at, v.created_at, u.name AS author
       FROM ai_context_versions v LEFT JOIN users u ON u.id = v.author_id ORDER BY v.version DESC`);
  const published = await one(`SELECT * FROM ai_context_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1`);
  const draft = await one(`SELECT * FROM ai_context_versions WHERE status = 'draft' ORDER BY version DESC LIMIT 1`);
  const limits = await many(`SELECT key, value FROM settings WHERE key LIKE 'ai\\_%'`);
  res.json({ published, draft, versions, limits: Object.fromEntries(limits.map((l) => [l.key, l.value])) });
});

r.get('/ai-context/:id', async (req, res) => {
  res.json({ version: await one('SELECT * FROM ai_context_versions WHERE id = $1', [intParam(req.params.id)]) });
});

const CONTEXT_KEYS = ['about_habrio', 'persona', 'in_scope', 'out_of_scope', 'self_service_rules', 'custom_request_rules', 'out_of_scope_text', 'extra_rules', 'conversation_rules'];
const cleanContext = (c) => Object.fromEntries(CONTEXT_KEYS.map((k) => [k, str(c?.[k], k === 'about_habrio' ? 12000 : 6000)]));

// Save the working draft (one draft at a time)
r.put('/ai-context/draft', async (req, res) => {
  const content = cleanContext(req.body.content);
  const testNotes = str(req.body.testNotes, 3000);
  const draft = await tx(async (db) => {
    const existing = await one(`SELECT * FROM ai_context_versions WHERE status = 'draft' ORDER BY version DESC LIMIT 1`, [], db);
    if (existing) {
      return one(`UPDATE ai_context_versions SET content=$2, test_notes=$3, author_id=$4 WHERE id=$1 RETURNING *`,
        [existing.id, JSON.stringify(content), testNotes, req.user.id], db);
    }
    const next = await one('SELECT COALESCE(max(version),0) + 1 AS v FROM ai_context_versions', [], db);
    return one(`INSERT INTO ai_context_versions (version, content, status, test_notes, author_id) VALUES ($1,$2,'draft',$3,$4) RETURNING *`,
      [next.v, JSON.stringify(content), testNotes, req.user.id], db);
  });
  res.json({ draft });
});

r.post('/ai-context/publish', async (req, res) => {
  const draft = await one(`SELECT * FROM ai_context_versions WHERE status = 'draft' ORDER BY version DESC LIMIT 1`);
  if (!draft) throw bad('Save a draft first');
  await tx(async (db) => {
    await one(`UPDATE ai_context_versions SET status = 'archived' WHERE status = 'published' RETURNING id`, [], db);
    await one(`UPDATE ai_context_versions SET status = 'published', published_at = now() WHERE id = $1 RETURNING id`, [draft.id], db);
  });
  res.json({ ok: true, version: draft.version });
});

r.delete('/ai-context/draft', async (_req, res) => {
  await one(`DELETE FROM ai_context_versions WHERE status = 'draft' RETURNING id`);
  res.json({ ok: true });
});

// Test chat: run a message through the AI with the draft (or given) context. Nothing is saved except the AI log.
r.post('/ai-context/test', async (req, res) => {
  const societyId = Number(req.body.societyId) || (await one('SELECT id FROM societies ORDER BY id LIMIT 1'))?.id;
  if (!societyId) throw bad('Create a society first');
  const history = Array.isArray(req.body.history) ? req.body.history.slice(-12).map((m) => ({
    sender: m.sender, body: str(m.body, 2000), ai_outcome: m.result?.outcome, ai_payload: m.result,
  })) : [];
  const result = await routeMessage({
    societyId, userId: req.user.id, text: str(req.body.text, 2000), history,
    photos: Array.isArray(req.body.photos) ? req.body.photos.filter((u) => String(u).startsWith('/uploads/')) : [],
    contextOverride: req.body.content ? cleanContext(req.body.content) : undefined, isTest: true,
  });
  res.json({ result });
});

// ---------------- Providers and shops ----------------
r.get('/providers', async (req, res) => {
  const params = [];
  const where = [];
  if (req.query.status) { params.push(str(req.query.status, 30)); where.push(`p.status = $${params.length}`); }
  if (req.query.categoryId) { params.push(Number(req.query.categoryId)); where.push(`EXISTS (SELECT 1 FROM provider_categories pc WHERE pc.provider_id = p.id AND pc.category_id = $${params.length})`); }
  if (req.query.q) { params.push(`%${str(req.query.q, 60)}%`); where.push(`(p.name ILIKE $${params.length} OR p.phone ILIKE $${params.length})`); }
  const rows = await many(
    `SELECT p.*, u.name AS added_by_name,
       (SELECT json_agg(pc.category_id) FROM provider_categories pc WHERE pc.provider_id = p.id) AS category_ids,
       (SELECT string_agg(c.name, ', ') FROM provider_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.provider_id = p.id) AS categories,
       (SELECT json_agg(json_build_object('society_id', ps.society_id, 'distance_m', ps.distance_m)) FROM provider_societies ps WHERE ps.provider_id = p.id) AS societies,
       (SELECT json_agg(x.subcategory_id) FROM provider_subcategories x WHERE x.provider_id = p.id) AS subcategory_ids,
       (SELECT json_agg(json_build_object('section', i.section, 'name', i.name, 'unit', i.unit, 'description', i.description, 'price', i.price, 'available', i.available) ORDER BY i.sort_order, i.id)
          FROM catalog_items i WHERE i.provider_id = p.id) AS catalog
     FROM providers p LEFT JOIN users u ON u.id = p.added_by
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY (p.status = 'pending_approval') DESC, p.name`, params);
  res.json({ providers: rows.map((p) => ({ ...p, category_ids: p.category_ids || [], societies: p.societies || [], subcategory_ids: p.subcategory_ids || [], catalog: p.catalog || [] })) });
});

async function saveProvider(id, b, userId) {
  const name = str(b.name, 120);
  if (!name) throw bad('Name required');
  const phone = normalizePhone(b.phone);
  const params = [b.type === 'shop' ? 'shop' : 'individual', name, str(b.contact_person, 80) || null, phone, str(b.alt_phone, 15) || null,
    str(b.address, 300), str(b.area, 120), str(b.timings, 200), str(b.rate_card, 2000), str(b.availability_note, 500),
    ['pending', 'verified', 'rejected'].includes(b.verification_status) ? b.verification_status : 'pending',
    ['pending_approval', 'active', 'blocked'].includes(b.status) ? b.status : 'pending_approval',
    str(b.notes, 2000), bool(b.flagged), JSON.stringify(b.verification_checklist || {}),
    JSON.stringify((b.kyc_docs || []).filter((u) => String(u).startsWith('/uploads/')))];
  return tx(async (db) => {
    const p = id
      ? await one(`UPDATE providers SET type=$1, name=$2, contact_person=$3, phone=$4, alt_phone=$5, address=$6, area=$7, timings=$8, rate_card=$9,
                     availability_note=$10, verification_status=$11, status=$12, notes=$13, flagged=$14, verification_checklist=$15, kyc_docs=$16
                   WHERE id=$17 RETURNING *`, [...params, id], db)
      : await one(`INSERT INTO providers (type, name, contact_person, phone, alt_phone, address, area, timings, rate_card, availability_note,
                     verification_status, status, notes, flagged, verification_checklist, kyc_docs, added_by)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`, [...params, userId], db);
    if (!p) throw notFound();
    if (Array.isArray(b.category_ids)) {
      await one('DELETE FROM provider_categories WHERE provider_id = $1 RETURNING provider_id', [p.id], db);
      for (const c of b.category_ids) await one('INSERT INTO provider_categories VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING provider_id', [p.id, Number(c)], db);
    }
    if (b.ai_context !== undefined) await one('UPDATE providers SET ai_context = $2 WHERE id = $1 RETURNING id', [p.id, str(b.ai_context, 2000)], db);
    // Tags only count under a category the provider is still in
    if (Array.isArray(b.subcategory_ids)) {
      await one('DELETE FROM provider_subcategories WHERE provider_id = $1 RETURNING provider_id', [p.id], db);
      for (const s of b.subcategory_ids) {
        await one(`INSERT INTO provider_subcategories SELECT $1, s.id FROM subcategories s JOIN provider_categories pc ON pc.category_id = s.category_id AND pc.provider_id = $1
                    WHERE s.id = $2 ON CONFLICT DO NOTHING RETURNING provider_id`, [p.id, Number(s)], db);
      }
    }
    if (Array.isArray(b.catalog)) {
      await one('DELETE FROM catalog_items WHERE provider_id = $1 RETURNING id', [p.id], db);
      let i = 0;
      for (const item of b.catalog.slice(0, 300)) {
        const itemName = str(item.name, 120);
        if (!itemName) continue;
        const price = Number(item.price);
        if (!(price >= 0)) throw bad(`Price for "${itemName}" must be a number`);
        await one('INSERT INTO catalog_items (provider_id, section, name, unit, description, price, available, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
          [p.id, str(item.section, 60), itemName, str(item.unit, 40), str(item.description, 200), price, item.available !== false, i++], db);
      }
    }
    if (Array.isArray(b.societies)) {
      await one('DELETE FROM provider_societies WHERE provider_id = $1 RETURNING provider_id', [p.id], db);
      for (const s of b.societies) {
        await one('INSERT INTO provider_societies (provider_id, society_id, distance_m) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING provider_id',
          [p.id, Number(s.society_id), numOrNull(s.distance_m)], db);
      }
    }
    return p;
  });
}

r.post('/providers', async (req, res) => res.json({ provider: await saveProvider(null, req.body, req.user.id) }));
r.put('/providers/:id', async (req, res) => res.json({ provider: await saveProvider(intParam(req.params.id), req.body, req.user.id) }));

// ---------------- Self-service places ----------------
r.get('/places', async (req, res) => {
  const places = await many(
    `SELECT p.*, COALESCE((SELECT json_agg(json_build_object('section', i.section, 'name', i.name, 'unit', i.unit, 'price', i.price) ORDER BY i.sort_order, i.id)
                             FROM place_items i WHERE i.place_id = p.id), '[]') AS items
       FROM places p WHERE ($1::int IS NULL OR p.society_id = $1) ORDER BY p.society_id, p.distance_m NULLS LAST, p.name`, [numOrNull(req.query.societyId)]);
  res.json({ places });
});

async function savePlace(id, b) {
  const params = [Number(b.society_id), str(b.name, 120), str(b.kind, 60), str(b.tags, 1000), str(b.address, 300), numOrNull(b.distance_m),
    str(b.timings, 120), bool(b.delivers), str(b.notes, 1000), b.active !== false];
  if (!params[0] || !params[1]) throw bad('Society and name are required');
  return tx(async (db) => {
    const row = id
      ? await one(`UPDATE places SET society_id=$1, name=$2, kind=$3, tags=$4, address=$5, distance_m=$6, timings=$7, delivers=$8, notes=$9, active=$10
                   WHERE id=$11 RETURNING *`, [...params, id], db)
      : await one(`INSERT INTO places (society_id, name, kind, tags, address, distance_m, timings, delivers, notes, active)
                   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, params, db);
    if (!row) throw notFound();
    // The price list residents can look at (there is no cart for places)
    if (Array.isArray(b.items)) {
      await one('DELETE FROM place_items WHERE place_id = $1 RETURNING id', [row.id], db);
      let i = 0;
      for (const item of b.items.slice(0, 200)) {
        const itemName = str(item.name, 120);
        if (!itemName) continue;
        const price = item.price === '' || item.price === null || item.price === undefined ? null : Number(item.price);
        if (price !== null && !(price >= 0)) throw bad(`Price for "${itemName}" must be a number (or empty)`);
        await one('INSERT INTO place_items (place_id, section, name, unit, price, sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
          [row.id, str(item.section, 60), itemName, str(item.unit, 40), price, i++], db);
      }
    }
    return row;
  });
}
r.post('/places', async (req, res) => res.json({ place: await savePlace(null, req.body) }));
r.put('/places/:id', async (req, res) => res.json({ place: await savePlace(intParam(req.params.id), req.body) }));

// ---------------- Requests ----------------
function requestFilters(q) {
  const params = [];
  const where = [];
  if (q.societyId) { params.push(Number(q.societyId)); where.push(`r.society_id = $${params.length}`); }
  if (q.status && q.status !== 'all') { params.push(str(q.status, 20)); where.push(`r.status = $${params.length}`); }
  if (q.type) { params.push(str(q.type, 10)); where.push(`r.type = $${params.length}`); }
  if (q.categoryId) { params.push(Number(q.categoryId)); where.push(`r.category_id = $${params.length}`); }
  if (q.from) { params.push(str(q.from, 10)); where.push(`r.created_at >= $${params.length}::date`); }
  if (q.to) { params.push(str(q.to, 10)); where.push(`r.created_at < $${params.length}::date + 1`); }
  return { params, where: where.length ? `WHERE ${where.join(' AND ')}` : '' };
}

const REQUEST_LIST_SQL = (where) => `
  SELECT r.id, r.type, r.title, r.status, r.priority, r.subcategory, r.created_at, r.updated_at, r.completed_at, r.sla_due_at,
         r.quote_cost, r.quote_premium, r.quote_status, r.cash_collected, r.outcome_reason,
         s.name AS society_name, c.name AS category_name, u.name AS resident_name, u.phone AS resident_phone, h.flat, t.name AS tower_name,
         p.name AS provider_name, a.name AS assistant_name, (SELECT score FROM ratings WHERE request_id = r.id) AS rating
    FROM requests r JOIN societies s ON s.id = r.society_id JOIN users u ON u.id = r.resident_id
    JOIN households h ON h.id = r.household_id LEFT JOIN towers t ON t.id = h.tower_id
    LEFT JOIN categories c ON c.id = r.category_id LEFT JOIN providers p ON p.id = r.assigned_provider_id
    LEFT JOIN users a ON a.id = r.assigned_assistant_id
   ${where} ORDER BY r.created_at DESC`;

r.get('/requests', async (req, res) => {
  const { params, where } = requestFilters(req.query);
  const rows = await many(`${REQUEST_LIST_SQL(where)} LIMIT 500`, params);
  res.json({ requests: rows.map((x) => ({ ...x, code: requestCode(x.id) })) });
});

r.get('/requests.csv', async (req, res) => {
  const { params, where } = requestFilters(req.query);
  const rows = await many(REQUEST_LIST_SQL(where), params);
  const cols = ['code', 'type', 'title', 'status', 'priority', 'society_name', 'tower_name', 'flat', 'resident_name', 'category_name', 'subcategory',
    'provider_name', 'assistant_name', 'quote_cost', 'quote_premium', 'quote_status', 'cash_collected', 'rating', 'outcome_reason',
    'created_at', 'completed_at'];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = v instanceof Date ? v.toISOString() : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(','), ...rows.map((x) => cols.map((c) => esc(c === 'code' ? requestCode(x.id) : x[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="habrio-requests-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

// Admin override: assign any provider or set any status
r.post('/requests/:id/override', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await one('SELECT * FROM requests WHERE id = $1', [id]);
  if (!request) throw notFound();
  const note = str(req.body.note, 1000) || 'Admin override';
  await tx(async (db) => {
    if (req.body.providerId !== undefined) {
      const pid = numOrNull(req.body.providerId);
      await one('UPDATE requests SET assigned_provider_id = $2, updated_at = now() WHERE id = $1 RETURNING id', [id, pid], db);
      await logEvent(db, id, req.user, { event: 'assign', note: `${note}: provider set to #${pid ?? 'none'}` });
    }
    if (req.body.status && req.body.status !== request.status) {
      if (!STATUSES.includes(req.body.status)) throw bad('Unknown status');
      await one(`UPDATE requests SET status = $2, updated_at = now(), completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END
                  WHERE id = $1 RETURNING id`, [id, req.body.status], db);
      await logEvent(db, id, req.user, { event: 'status', from: request.status, to: req.body.status, note });
    }
  });
  res.json({ ok: true });
});

// ---------------- Users ----------------
r.get('/users', async (req, res) => {
  const rows = await many(
    `SELECT u.id, u.name, u.phone, u.role, u.status, u.created_at, u.last_login_at, u.society_id, s.name AS society_name,
            h.flat, t.name AS tower_name, h.verification_status
       FROM users u LEFT JOIN societies s ON s.id = u.society_id LEFT JOIN households h ON h.id = u.household_id
       LEFT JOIN towers t ON t.id = h.tower_id
      WHERE ($1 = '' OR u.role = $1) ORDER BY u.role, u.status = 'pending' DESC, u.name`, [str(req.query.role, 20)]);
  res.json({ users: rows });
});

// Create Assistants and admins (residents sign up themselves in the resident app)
r.post('/users', async (req, res) => {
  const role = str(req.body.role, 20);
  if (!['assistant', 'admin'].includes(role)) throw bad('Role must be assistant or admin');
  const name = str(req.body.name, 80);
  if (!name) throw bad('Name required');
  const societyId = role === 'assistant' ? Number(req.body.societyId) : null;
  if (role === 'assistant' && !societyId) throw bad('Choose the Assistant\'s society');
  const u = await one(`INSERT INTO users (phone, name, role, society_id, status) VALUES ($1,$2,$3,$4,'active') RETURNING *`,
    [normalizePhone(req.body.phone), name, role, societyId]).catch((e) => {
    if (e.code === '23505') throw bad('This phone number is already registered');
    throw e;
  });
  res.json({ user: u });
});

r.put('/users/:id', async (req, res) => {
  const id = intParam(req.params.id);
  if (id === req.user.id && req.body.status && req.body.status !== 'active') throw bad('You cannot block yourself');
  const u = await one('SELECT * FROM users WHERE id = $1', [id]);
  if (!u) throw notFound();
  const status = ['pending', 'active', 'blocked'].includes(req.body.status) ? req.body.status : u.status;
  const name = str(req.body.name, 80) || u.name;
  const societyId = req.body.societyId !== undefined ? numOrNull(req.body.societyId) : u.society_id;
  await tx(async (db) => {
    await one('UPDATE users SET status = $2, name = $3, society_id = $4 WHERE id = $1 RETURNING id', [id, status, name, societyId], db);
    if (u.household_id && status !== u.status) {
      const v = status === 'active' ? 'verified' : status === 'blocked' ? 'rejected' : 'pending';
      await one('UPDATE households SET verification_status = $2 WHERE id = $1 RETURNING id', [u.household_id, v], db);
    }
  });
  res.json({ ok: true });
});

// ---------------- Pricing, plans and settings ----------------
r.get('/pricing', async (_req, res) => {
  const [rules, plans, settings] = await Promise.all([
    many('SELECT * FROM pricing_rules ORDER BY id'),
    many('SELECT * FROM plans ORDER BY sort_order, id'),
    many('SELECT key, value FROM settings ORDER BY key'),
  ]);
  res.json({ rules, plans, settings: Object.fromEntries(settings.map((s) => [s.key, s.value])) });
});

r.post('/pricing/rules', async (req, res) => {
  const b = req.body;
  if (!['fixed', 'percent'].includes(b.kind)) throw bad('Kind must be fixed or percent');
  const params = [str(b.name, 120) || 'Rule', b.kind, Number(b.value) || 0, numOrNull(b.min_amount), numOrNull(b.max_amount), numOrNull(b.category_id), b.active !== false];
  const row = b.id
    ? await one(`UPDATE pricing_rules SET name=$1, kind=$2, value=$3, min_amount=$4, max_amount=$5, category_id=$6, active=$7 WHERE id=$8 RETURNING *`, [...params, Number(b.id)])
    : await one(`INSERT INTO pricing_rules (name, kind, value, min_amount, max_amount, category_id, active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, params);
  res.json({ rule: row });
});

r.post('/pricing/plans', async (req, res) => {
  const b = req.body;
  const params = [str(b.name, 80), Number(b.price_monthly) || 0, str(b.benefits, 2000), b.active !== false, Number(b.sort_order) || 0];
  if (!params[0]) throw bad('Plan name required');
  const row = b.id
    ? await one(`UPDATE plans SET name=$1, price_monthly=$2, benefits=$3, active=$4, sort_order=$5 WHERE id=$6 RETURNING *`, [...params, Number(b.id)])
    : await one(`INSERT INTO plans (name, price_monthly, benefits, active, sort_order) VALUES ($1,$2,$3,$4,$5) RETURNING *`, params);
  res.json({ plan: row });
});

const SETTING_KEYS = ['subscription_enabled', 'custom_response_minutes', 'assistant_incentive_per_request', 'masked_number_pool', 'ai_wrap_up_after', 'ai_confidence'];
r.put('/settings', async (req, res) => {
  for (const [k, v] of Object.entries(req.body || {})) {
    if (!SETTING_KEYS.includes(k)) continue;
    await one(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value RETURNING key`, [k, JSON.stringify(v)]);
  }
  res.json({ ok: true });
});

// ---------------- Reports ----------------
r.get('/reports', async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
  const societyId = numOrNull(req.query.societyId);
  const p = [days, societyId];
  const scope = `r.created_at > now() - ($1 || ' days')::interval AND ($2::int IS NULL OR r.society_id = $2)`;

  const summary = await one(
    `SELECT
       count(*) AS requests,
       count(*) FILTER (WHERE r.type = 'booking') AS bookings,
       count(*) FILTER (WHERE r.type = 'custom') AS custom_raised,
       count(*) FILTER (WHERE r.type = 'custom' AND r.status = 'completed') AS custom_delivered,
       count(*) FILTER (WHERE r.type = 'custom' AND r.status = 'declined') AS custom_declined,
       count(*) FILTER (WHERE r.status = 'completed') AS completed,
       count(*) FILTER (WHERE r.status = 'cancelled') AS cancelled,
       count(DISTINCT r.household_id) AS active_households_requests,
       round(avg(EXTRACT(EPOCH FROM (r.completed_at - r.created_at)) / 3600) FILTER (WHERE r.status = 'completed')::numeric, 1) AS avg_hours_to_resolve,
       COALESCE(sum(r.quote_premium) FILTER (WHERE r.type = 'custom' AND r.status = 'completed'), 0) AS premium_earned
     FROM requests r WHERE ${scope}`, p);

  const chat = await one(
    `SELECT count(DISTINCT c.user_id) AS chatting_users,
            count(*) FILTER (WHERE m.ai_outcome = 'service') AS service_suggestions,
            count(*) FILTER (WHERE m.ai_outcome = 'service' AND m.request_id IS NOT NULL) AS service_converted,
            count(*) FILTER (WHERE m.ai_outcome = 'self_service') AS self_service_shown,
            count(*) FILTER (WHERE m.ai_outcome = 'self_service' AND m.request_id IS NOT NULL) AS self_service_to_custom,
            count(*) FILTER (WHERE m.ai_outcome = 'out_of_scope') AS out_of_scope
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.sender = 'ai' AND m.created_at > now() - ($1 || ' days')::interval AND ($2::int IS NULL OR c.society_id = $2)`, p);

  const households = await one(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM users u JOIN conversations c ON c.user_id = u.id
               WHERE u.household_id = h.id AND c.updated_at > now() - ($1 || ' days')::interval)
              OR EXISTS (SELECT 1 FROM requests r WHERE r.household_id = h.id AND r.created_at > now() - ($1 || ' days')::interval)) AS active
       FROM households h WHERE ($2::int IS NULL OR h.society_id = $2) AND h.verification_status = 'verified'`, p);

  const rating = await one(
    `SELECT round(avg(rt.score)::numeric, 2) AS avg_rating, count(*) AS ratings
       FROM ratings rt JOIN requests r ON r.id = rt.request_id WHERE ${scope}`, p);
  const escal = await one(`SELECT count(*) AS escalations FROM escalations e JOIN requests r ON r.id = e.request_id WHERE ${scope}`, p);

  const byCategory = await many(
    `SELECT COALESCE(c.name, 'Custom request') AS category, count(*) AS requests,
            count(*) FILTER (WHERE r.status = 'completed') AS completed,
            round(avg(rt.score)::numeric, 1) AS avg_rating
       FROM requests r LEFT JOIN categories c ON c.id = r.category_id LEFT JOIN ratings rt ON rt.request_id = r.id
      WHERE ${scope} GROUP BY 1 ORDER BY requests DESC`, p);

  const demandGaps = await many(
    `SELECT m.created_at, m.ai_outcome, m.ai_payload->>'custom_brief' AS brief,
            (SELECT body FROM messages x WHERE x.conversation_id = m.conversation_id AND x.id < m.id AND x.sender = 'resident' ORDER BY x.id DESC LIMIT 1) AS resident_said,
            m.request_id
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE m.sender = 'ai' AND m.ai_outcome IN ('custom','self_service','out_of_scope')
        AND m.created_at > now() - ($1 || ' days')::interval AND ($2::int IS NULL OR c.society_id = $2)
      ORDER BY m.created_at DESC LIMIT 100`, p);

  const activeHouseholds = Number(households.active) || 0;
  res.json({
    days,
    northStar: activeHouseholds ? Math.round((summary.completed / activeHouseholds) * (30 / days) * 100) / 100 : 0,
    summary, chat, households, rating, escalations: escal.escalations,
    conversion: chat.service_suggestions ? Math.round((chat.service_converted / chat.service_suggestions) * 100) : null,
    completionRate: summary.requests ? Math.round((summary.completed / summary.requests) * 100) : null,
    byCategory, demandGaps,
  });
});

// ---------------- AI logs ----------------
r.get('/ai-logs', async (req, res) => {
  const rows = await many(
    `SELECT l.*, u.name AS user_name FROM ai_logs l LEFT JOIN users u ON u.id = l.user_id
      WHERE ($1 = '' OR l.output->>'outcome' = $1 OR ($1 = 'gap' AND l.output ? 'gap')) ORDER BY l.id DESC LIMIT 200`, [str(req.query.outcome, 20)]);
  res.json({ logs: rows });
});

export default r;

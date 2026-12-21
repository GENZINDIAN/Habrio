// What the AI knows about Habrio's catalogue: query categories (broad areas), provider categories (who does it)
// and fulfilment mechanisms (how it is done). All of it is edited in the admin dashboard. Cached for a short while.
// Also the shop menus and place price lists a conversation needs.
import { many } from '../db.js';
import { BEHAVIOURS } from '../lib/catalog.js';
import { cardFor } from '../lib/cards.js';

let cache = null;
const TTL_MS = 30_000;

export function clearKnowledgeCache() { cache = null; }

/** The whole catalogue. */
export async function loadCatalog() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.data;
  const [qcs, pcs, mechs, subs] = await Promise.all([
    // Every area counts: there is no on/off for query categories, every message is welcome
    many('SELECT * FROM query_categories ORDER BY sort_order, name'),
    many('SELECT * FROM categories WHERE active ORDER BY sort_order, name'),
    many('SELECT * FROM fulfilment_mechanisms ORDER BY sort_order, name'),
    // Services inside a provider category, with what the admin wrote for one of them: guidance and price
    many('SELECT category_id, name, ai_context, pricing_policy FROM subcategories WHERE active ORDER BY sort_order, name'),
  ]);
  const pcById = new Map(pcs.map((p) => [p.id, p]));
  const pcByCode = new Map(pcs.map((p) => [p.code, p]));
  const qcByCode = new Map(qcs.map((q) => [q.code, q]));
  const mechByCode = new Map(mechs.map((m) => [m.code, m]));
  const subsByPc = new Map();
  for (const s of subs) (subsByPc.get(s.category_id) || subsByPc.set(s.category_id, []).get(s.category_id)).push(s);
  const data = { qcs, pcs, mechs, pcById, pcByCode, qcByCode, mechByCode, subsByPc };
  cache = { at: Date.now(), data };
  return data;
}

/** The mechanism a provider category is fulfilled by (a custom request if it has none or it is switched off). */
export function mechanismOf(catalog, pc) {
  const m = catalog.mechByCode.get(pc?.mechanism);
  if (m && m.active) return m;
  return catalog.mechs.find((x) => x.behaviour === 'custom_request' && x.active)
    || { code: 'custom_request', name: 'Custom request', behaviour: 'custom_request', description: '', resident_message: '', ai_guidance: '', fee: null, fee_note: '', response_text: '' };
}

/**
 * What the app does with a provider category in one society:
 *   service       a booking card the resident confirms (shop delivery, live booking, provider found on request)
 *   self_service  places nearby, with an Assistant errand on offer
 *   custom        a custom request for the Habrio team
 *   emergency     numbers and steps, Assistant alerted
 * A category that is switched off in this society is arranged by the team as a custom request, never a dead end.
 */
export function outcomeFor(catalog, pc, enabledIds) {
  const mech = mechanismOf(catalog, pc);
  const offered = Boolean(pc?.active) && enabledIds.has(pc.id);
  if (mech.behaviour === 'emergency') return { outcome: 'emergency', offered: true, mech };
  if (!offered) return { outcome: 'custom', offered: false, mech };
  return { outcome: BEHAVIOURS[mech.behaviour]?.outcome || 'custom', offered: true, mech };
}

/** The booking card of a provider category: its mechanism's standard card with its own details. Another `mech` when it is done another way this time. */
export const cardOf = (catalog, pc, mech = mechanismOf(catalog, pc)) => cardFor(pc, mech, mechanismOf(catalog, pc));

const trim = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** "need — alternative" lines, as one readable line for the AI. */
const gapText = (v) => String(v || '').split('\n').map((l) => l.trim()).filter(Boolean).join('; ');

/** The custom request mechanism, which every "do it for me" falls back to. */
export const customMechanism = (catalog) => catalog.mechs.find((m) => m.behaviour === 'custom_request' && m.active) || mechanismOf(catalog, null);

/** Delivery shops for one provider category in a society, with their menus (in stock only). */
export async function shopsWithMenus(societyId, categoryId, { maxShops = 3, maxItems = 60 } = {}) {
  const shops = await many(
    `SELECT p.id, p.name, p.rating_avg, p.rating_count, p.timings, p.availability_note, p.rate_card, p.ai_context, ps.distance_m
       FROM providers p JOIN provider_societies ps ON ps.provider_id = p.id AND ps.society_id = $1
       JOIN provider_categories pc ON pc.provider_id = p.id AND pc.category_id = $2
      WHERE p.status = 'active' AND p.type = 'shop'
      ORDER BY p.flagged, ps.distance_m NULLS LAST, p.rating_avg DESC LIMIT $3`, [societyId, categoryId, maxShops]);
  if (!shops.length) return [];
  const items = await many(
    `SELECT id, provider_id, section, name, unit, description, price::float AS price FROM catalog_items
      WHERE provider_id = ANY($1) AND available ORDER BY provider_id, sort_order, id`, [shops.map((s) => s.id)]);
  return shops.map((s) => ({ ...s, items: items.filter((i) => i.provider_id === s.id).slice(0, maxItems) }));
}

/** Price lists of self-serve places (view only: there is no cart for places). */
export async function placeItems(placeIds) {
  if (!placeIds.length) return new Map();
  const rows = await many(
    `SELECT place_id, section, name, unit, price::float AS price FROM place_items WHERE place_id = ANY($1) ORDER BY place_id, sort_order, id`, [placeIds]);
  const out = new Map();
  for (const r of rows) (out.get(r.place_id) || out.set(r.place_id, []).get(r.place_id)).push(r);
  return out;
}

// ---------------------------------------------------------------------------------------------------
// What the AI reads: three small pieces instead of one big one. The compact index finds the area and the provider; the
// area pack and the fact sheet are loaded only for the area and the provider the resident is talking about.
// ---------------------------------------------------------------------------------------------------

const lines = (v) => String(v || '').split('\n').map((l) => l.trim()).filter(Boolean);
/** What a "need — what to do instead" line is about, without the advice. */
const needsOnly = (v) => lines(v).map((l) => l.split(/\s+[—–-]\s+/)[0]).join('; ');

/**
 * The one question that tells an area's providers apart, as the admin writes it (Query categories → "Which one?"), one per line:
 *   Is this for a few hours today, or regular help? | A few hours today = PC001 | Someone every day = PC002
 */
export function disambiguationOf(catalog, code) {
  return lines(catalog.qcByCode.get(code)?.disambiguation).map((line) => {
    const [question, ...rest] = line.split('|').map((x) => x.trim());
    const options = rest.map((o) => o.match(/^(.*?)\s*(?:=|→|->)\s*(PC\d+)$/i)).filter(Boolean)
      .map(([, label, pc]) => ({ label: label.trim(), pc: pc.toUpperCase() })).filter((o) => o.label && catalog.pcByCode.has(o.pc));
    return { question, options };
  }).filter((d) => d.question && d.options.length >= 2);
}

/** Every area on one line, with its providers as code and name: all that is needed to find who a message is for. */
export function compactIndex(catalog) {
  const byQc = new Map();
  for (const pc of catalog.pcs) (byQc.get(pc.qc_code) || byQc.set(pc.qc_code, []).get(pc.qc_code)).push(pc);
  return catalog.qcs.map((qc) => {
    const list = byQc.get(qc.code) || [];
    const gaps = [needsOnly(qc.not_offered), needsOnly(qc.coming_soon)].filter(Boolean).join('; ');
    const tells = disambiguationOf(catalog, qc.code).flatMap((d) => d.options.map((o) => `${o.label} = ${o.pc}`)).join('; ');
    return [
      `${qc.code} ${qc.name}: ${trim(qc.covers, 80)}`,
      ...list.map((pc) => `  ${pc.code} ${pc.name}`),
      tells && `  tell apart: ${trim(tells, 260)}`,
      gaps && `  nobody does (no_fit): ${trim(gaps, 170)}`,
    ].filter(Boolean).join('\n');
  }).join('\n');
}

/** One area in full: how conversations in it go, safety, common questions, and what Habrio does not do there. */
export function areaPack(catalog, code) {
  const qc = catalog.qcByCode.get(code);
  if (!qc) return '';
  return [
    `Area: ${qc.name}${qc.covers ? ` — ${qc.covers}` : ''}`,
    qc.ai_context && `How conversations in this area go: ${qc.ai_context}`,
    qc.safety && `Safety: ${lines(qc.safety).join(' ')}`,
    qc.info_faq && `Common questions:\n${qc.info_faq}`,
    qc.coming_soon && `Coming soon to Habrio (say so, and what to do meanwhile): ${gapText(qc.coming_soon)}`,
    qc.not_offered && `Not offered by Habrio (say so kindly, and where to go instead): ${gapText(qc.not_offered)}`,
  ].filter(Boolean).join('\n');
}

/**
 * What is known about one provider category, as facts: what they do and do not do, prices, timing, who is here. No
 * rules about booking and no questions to ask, so a question about the service gets an answer and nothing else.
 */
export function factSheet(pc, catalog, enabledIds, providers = []) {
  const { offered, mech } = outcomeFor(catalog, pc, enabledIds);
  const out = [];
  const add = (label, v) => { if (v && String(v).trim()) out.push(`${label}: ${String(v).trim()}`); };
  const subs = catalog.subsByPc.get(pc.id) || [];
  add('Service', `${pc.name} (${pc.code})`);
  add('What they do', pc.services || pc.description);
  add('Services', subs.map((s) => s.name).join(', '));
  add('Not included', pc.exclusions);
  add('Price (indicative)', pc.pricing_policy);
  add('Rate card and rules', pc.rate_rules);
  add('Price by service', subs.filter((s) => s.pricing_policy).map((s) => `${s.name}: ${s.pricing_policy}`).join(' | '));
  add('Timing', pc.timing_modes);
  add('Habrio responds', mech.response_text || pc.sla_target);
  add('How Habrio does it', mech.resident_message || mech.description);
  if (mech.fee) add('Habrio fee', `₹${Number(mech.fee)}${mech.fee_note ? ` (${mech.fee_note})` : ''}`);
  else add('Habrio charge', mech.fee_note);
  add('Good to know', [pc.ai_context, ...subs.filter((s) => s.ai_context).map((s) => `${s.name}: ${s.ai_context}`)].filter(Boolean).join(' '));
  add('Common questions', pc.info_answers);
  add('If nobody is free or it cannot be done', pc.fallback_message);
  // Who comes is the Assistant's choice, so only shops are known by name here
  if (mech.behaviour !== 'shop_delivery' && providers.length) add('Verified providers in this society', `${providers.length} (the Assistant assigns one once it is confirmed)`);
  else add('Shops here', providers.slice(0, 5).map((p) => `${p.name}${p.ai_context ? ` (${p.ai_context})` : ''}`).join('; '));
  if (!offered) add('Status', 'Not set up in this society yet: the Habrio team arranges it as a custom request, if it can be done.');
  return out.join('\n');
}

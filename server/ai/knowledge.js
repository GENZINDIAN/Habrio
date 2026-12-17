// What the AI knows about Habrio's catalogue: query categories (broad areas), provider categories (who does it)
// and fulfilment mechanisms (how it is done). All of it is edited in the admin dashboard. Cached for a short while.
// Also the shop menus and place price lists a conversation needs.
import { many } from '../db.js';
import { BEHAVIOURS } from '../lib/catalog.js';
import { resolveSchema } from './rules.js';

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
    // Services inside a provider category, with what the admin wrote for one of them: guidance, price, question ideas
    many('SELECT category_id, name, ai_context, pricing_policy, flow FROM subcategories WHERE active ORDER BY sort_order, name'),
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
    || { code: 'custom_request', name: 'Custom request', behaviour: 'custom_request', description: '', resident_message: '', ai_guidance: '', required_fields: [], fee: null, fee_note: '', response_text: '' };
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

/** The booking card of a provider category: its own fields, plus any field its mechanism requires that it lacks. */
export function cardSchemaFor(catalog, pc) {
  const subNames = (catalog.subsByPc.get(pc.id) || []).map((s) => s.name);
  const own = resolveSchema(pc.card_schema, subNames);
  const extra = (mechanismOf(catalog, pc).required_fields || []).filter((f) => f?.key && !own.some((o) => o.key === f.key));
  return [...own, ...resolveSchema(extra, subNames)];
}

const trim = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const firstLines = (s, n) => String(s || '').split('\n').map((l) => l.trim()).filter((l) => l && !/^signal words:/i.test(l)).slice(0, n).join('; ');

/** "need — alternative" lines, as one readable line for the AI. */
const gapText = (v) => String(v || '').split('\n').map((l) => l.trim()).filter(Boolean).join('; ');

/**
 * The catalogue as the first AI step reads it: each broad area with its guidance (how to tell its provider
 * categories apart), what is coming soon or not offered in it, then the provider categories inside it:
 * how each is fulfilled, what it covers and how residents ask for it.
 */
export function catalogIndex(catalog, enabledIds) {
  const lines = [];
  const byQc = new Map();
  for (const pc of catalog.pcs) (byQc.get(pc.qc_code) || byQc.set(pc.qc_code, []).get(pc.qc_code)).push(pc);
  const qcs = [...catalog.qcs, ...(byQc.has(null) ? [{ code: null, name: 'Other', covers: '' }] : [])];
  for (const qc of qcs) {
    const list = byQc.get(qc.code) || [];
    if (!list.length && !qc.ai_context && !qc.not_offered && !qc.coming_soon) continue;
    lines.push(`${qc.code || '--'} ${qc.name}${qc.covers ? ` — ${trim(qc.covers, 140)}` : ''}`);
    if (qc.ai_context) lines.push(`  Guidance: ${trim(qc.ai_context, 900)}`);
    if (gapText(qc.coming_soon)) lines.push(`  Coming soon: ${trim(gapText(qc.coming_soon), 400)}`);
    if (gapText(qc.not_offered)) lines.push(`  Not offered: ${trim(gapText(qc.not_offered), 500)}`);
    for (const pc of list) {
      const { mech, offered } = outcomeFor(catalog, pc, enabledIds);
      const services = (catalog.subsByPc.get(pc.id) || []).map((s) => s.name).join(', ');
      lines.push(`  ${pc.code} | ${trim(pc.name, 60)} | ${mech.name}${offered ? '' : ' [not offered here: team arranges as custom request]'} | covers: ${trim(pc.services || pc.description || services, 110)} | e.g. ${trim(firstLines(pc.example_phrases, 3), 100)}${pc.timing_modes ? ` | timing: ${trim(pc.timing_modes, 40)}` : ''}`);
    }
  }
  return lines.join('\n');
}

/** One area in full, for the conversation step: what it covers, how conversations in it go, and its gaps. */
export function qcBrief(catalog, code) {
  const qc = catalog.qcByCode.get(code);
  if (!qc) return '';
  return [
    `Area: ${qc.code} ${qc.name}${qc.covers ? ` — ${qc.covers}` : ''}`,
    qc.ai_context ? `How conversations in this area go: ${qc.ai_context}` : '',
    gapText(qc.coming_soon) ? `Coming soon to Habrio (say it is coming soon and suggest what to do meanwhile): ${gapText(qc.coming_soon)}` : '',
    gapText(qc.not_offered) ? `Not offered by Habrio (say so kindly and suggest where to go instead): ${gapText(qc.not_offered)}` : '',
  ].filter(Boolean).join('\n');
}

/** How each mechanism works, in short, for the first AI step. */
export function mechanismsIndex(catalog) {
  return catalog.mechs.filter((m) => m.active).map((m) => `- ${m.name}: ${trim(m.description, 260)}${m.fee ? ` Fee: ₹${Number(m.fee)}${m.fee_note ? ` (${m.fee_note})` : ''}.` : m.fee_note ? ` ${m.fee_note}.` : ''}`
    // What a custom request can and cannot be matters before anything is offered, so its rule is given in full
    + (m.behaviour === 'custom_request' && m.ai_guidance ? `\n  Rule: ${trim(m.ai_guidance, 900)}` : '')).join('\n');
}

/** What the admin set for one service inside a provider category, if anything. */
const subFor = (catalog, pc, name) => (pc && name ? (catalog.subsByPc.get(pc.id) || []).find((s) => s.name === name) || null : null);

/** Everything about one provider category and how it is fulfilled, for the conversation step. */
export function categoryBrief(pc, catalog, enabledIds, providers = [], subName = '') {
  const { outcome, offered, mech } = outcomeFor(catalog, pc, enabledIds);
  const sub = subFor(catalog, pc, subName);
  const own = [];
  const add = (label, v) => { if (v && String(v).trim()) own.push(`${label}: ${String(v).trim()}`); };
  const ideas = (flow) => (Array.isArray(flow) ? flow : []).map((s) => s.question).filter(Boolean).join(' | ');
  const qc = catalog.qcByCode.get(pc.qc_code);
  add('Provider category', `${pc.code} ${pc.name}${qc ? ` (area: ${qc.name})` : ''}`);
  add('Fulfilment mechanism', `${mech.name}. ${mech.description}`);
  add('How to handle this mechanism', mech.ai_guidance);
  add('What the resident is told', mech.resident_message);
  if (mech.fee) add('Habrio fee', `₹${Number(mech.fee)}${mech.fee_note ? ` (${mech.fee_note})` : ''}`);
  else add('Habrio charge', mech.fee_note);
  add('Response', mech.response_text || pc.sla_target);
  add('Services included', pc.services || pc.description);
  add('Services offered', (catalog.subsByPc.get(pc.id) || []).map((s) => s.name).join(', '));
  add('Not included / boundaries', pc.exclusions);
  add('Habrio rules and rate card', pc.rate_rules);
  add('Indicative pricing', sub?.pricing_policy || pc.pricing_policy);
  // What the admin set for single services (Categories → For one service): name the service in "service" to use it
  const special = (catalog.subsByPc.get(pc.id) || []).filter((x) => x !== sub && (x.pricing_policy || x.ai_context));
  if (special.length) add('Per service', special.map((x) => `${x.name}${x.pricing_policy ? ` — price: ${x.pricing_policy}` : ''}${x.ai_context ? ` — ${x.ai_context}` : ''}`).join(' | '));
  add('Timing modes', pc.timing_modes);
  add('Questions the owner suggests asking (use only what is still unknown)', pc.clarifying);
  add('If it cannot be done', pc.fallback_message);
  add('Guidance from the admin', pc.ai_context);
  add(`Guidance for "${subName}"`, sub?.ai_context);
  add('More question ideas', [ideas(sub?.flow), ideas(pc.flow)].filter(Boolean).join(' | '));
  if (providers.length) add('Providers here', providers.map((p) => `${p.name}${p.ai_context ? ` (${p.ai_context})` : ''}`).join('; '));
  if (!offered) add('Status', 'Not offered in this society yet. The Habrio team can arrange it as a custom request, if it is feasible.');
  return { text: own.join('\n'), outcome, offered, mech };
}

/**
 * Booking card fields with what is known so far, for the conversation step.
 * `preset` holds what the card pre-selects by itself (today, as soon as possible, cash on delivery), so the AI
 * neither asks for it nor tells the resident to pick it.
 */
/** Design choices a provider found on request goes through with the resident at the meeting, never asked in the chat. */
export const MEETING_CHOICES = /\b(theme|design|colou?rs?|style|menu|decor ideas?)\b/i;

export function fieldsBrief(schema, card, asked = {}, preset = {}, { meeting = false } = {}) {
  const has = (v) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);
  return schema.filter((f) => f.type !== 'photo').map((f) => {
    const kindNote = f.kind === 'when' ? ', time: card has tap buttons, never ask on its own' : f.kind === 'card' ? ', chosen on the card, never ask'
      : f.kind === 'extra' ? ', optional, never ask'
        : meeting && !f.required && MEETING_CHOICES.test(`${f.key.replace(/_/g, ' ')} ${f.label}`) ? ', the provider goes through this at the meeting: never ask, note it if they say it' : '';
    const bits = [`${f.key} (${f.type}${f.required ? ', REQUIRED' : ''}${kindNote})`, f.label];
    if (f.options?.length) bits.push(`one of ${JSON.stringify(f.options)}`);
    const state = has(card?.[f.key]) ? `KNOWN = ${JSON.stringify(card[f.key])}`
      : has(preset[f.key]) ? `not said; the card pre-selects ${JSON.stringify(preset[f.key])} (fill it only if they said something else)`
        : `unknown${asked[f.key] ? ` (asked ${asked[f.key]}x already)` : ''}`;
    return `  - ${bits.join(' — ')} → ${state}`;
  }).join('\n');
}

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

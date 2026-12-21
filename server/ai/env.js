// What one message is answered with: the society, the catalogue, the shops, the places, the photos. Loaded once per
// message and shared by every step of the chat.
import { config } from '../config.js';
import { readPhoto } from '../lib/storage.js';
import { many, one } from '../db.js';
import { loadCatalog, outcomeFor, mechanismOf, cardOf, shopsWithMenus, placeItems } from './knowledge.js';
import { sinceLastRequest, turnsAbout, transcript } from './rules.js';

export const shortName = (name) => String(name || '').replace(/\s*\(.*\)\s*$/, '');

/** The AI context that residents get: the latest published version. */
export async function getPublishedContext() {
  const row = await one(`SELECT * FROM ai_context_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1`);
  return row ? { version: row.version, content: row.content } : { version: 0, content: {} };
}

/** Provider categories that are offered in a society (active and switched on), each with its full booking card. */
export async function getSocietyCategories(societyId) {
  const [catalog, rows] = await Promise.all([
    loadCatalog(),
    many('SELECT category_id FROM society_categories WHERE society_id = $1 AND enabled', [societyId]),
  ]);
  const on = new Set(rows.map((r) => r.category_id));
  return catalog.pcs.filter((pc) => on.has(pc.id)).map((pc) => ({
    ...pc,
    fields: cardOf(catalog, pc),
    mechanism_info: mechanismInfo(mechanismOf(catalog, pc)),
  }));
}

export async function getSocietyPlaces(societyId) {
  return many(
    `SELECT id, name, kind, tags, distance_m, timings, delivers FROM places
      WHERE society_id = $1 AND active ORDER BY distance_m NULLS LAST, name LIMIT 80`,
    [societyId],
  );
}

/** What the resident app needs to know about a mechanism to draw its card. */
export const mechanismInfo = (m) => (m ? {
  code: m.code, name: m.name, behaviour: m.behaviour, message: m.resident_message || '', fee: m.fee === null || m.fee === undefined ? null : Number(m.fee),
  fee_note: m.fee_note || '', response: m.response_text || '',
} : null);

/** A photo the resident sent, for the AI to look at (from Supabase Storage or the uploads/ folder). */
export async function photoPart(url) {
  try {
    const photo = await readPhoto(url);
    if (!photo) return null;
    const mimeType = /^image\//.test(photo.contentType) ? photo.contentType : 'image/jpeg';
    return { inlineData: { mimeType, data: photo.data.toString('base64') } };
  } catch {
    return null;
  }
}

export const AI_BUDGET_MS = Number(process.env.AI_BUDGET_MS) || 45000; // all AI calls for one message must finish within this

export async function buildEnv({ societyId, history, photos, said, contextOverride, offline = false }) {
  const published = await getPublishedContext();
  const [society, catalog, enabledRows, places, providerRows] = await Promise.all([
    one('SELECT * FROM societies WHERE id = $1', [societyId]),
    loadCatalog(),
    many('SELECT category_id FROM society_categories WHERE society_id = $1 AND enabled', [societyId]),
    getSocietyPlaces(societyId),
    many(`SELECT p.name, p.ai_context, pc.category_id FROM providers p
            JOIN provider_societies ps ON ps.provider_id = p.id AND ps.society_id = $1
            JOIN provider_categories pc ON pc.provider_id = p.id
           WHERE p.status = 'active' ORDER BY p.id LIMIT 200`, [societyId]),
  ]);
  return {
    ctx: contextOverride || published.content, published, society, societyId, catalog, places, history, photos, text: said.trim(),
    enabledIds: new Set(enabledRows.map((r) => r.category_id)),
    providersByCat: providerRows.reduce((m, r) => ((m[r.category_id] ||= []).push(r), m), {}),
    menus: new Map(),
    useAI: !offline && Boolean(config.aiProvider), trace: [], errors: [],
    // All AI calls for one message share this budget; after it the rules and keyword fallback answer
    deadline: Date.now() + AI_BUDGET_MS,
  };
}

/** Partner shops with their store menus for one provider category, fetched once per message. */
export function menusFor(env, code) {
  const pc = env.catalog.pcByCode.get(code);
  if (!pc) return Promise.resolve([]);
  if (!env.menus.has(code)) env.menus.set(code, shopsWithMenus(env.societyId, pc.id));
  return env.menus.get(code);
}

/**
 * The shops a shopping list can go to: the partner shops of the provider categories asked for, plus the stores of
 * the other delivery categories in the same area (milk and fish are both groceries), so a list that spans shops is
 * split into a cart per shop instead of losing what one shop does not sell. Each shop says which category it is for.
 */
export async function basketShops(env, codes) {
  const { catalog } = env;
  const areas = new Set(codes.map((c) => catalog.pcByCode.get(c)?.qc_code).filter(Boolean));
  const siblings = catalog.pcs.filter((p) => areas.has(p.qc_code) && !codes.includes(p.code)
    && outcomeFor(catalog, p, env.enabledIds).offered && mechanismOf(catalog, p).behaviour === 'shop_delivery').map((p) => p.code);
  const all = [...codes, ...siblings];
  const lists = await Promise.all(all.map((c) => menusFor(env, c)));
  const seen = new Set();
  const shops = [];
  all.forEach((code, i) => {
    for (const s of lists[i]) {
      // Another category's shop helps only with a menu to match against
      if (seen.has(s.id) || (i >= codes.length && !s.items.length)) continue;
      seen.add(s.id);
      shops.push({ ...s, pc_code: code, for: shortName(catalog.pcByCode.get(code)?.name) });
    }
  });
  return shops.slice(0, 8);
}

/** Each place gets its price list, for the AI and for the card. */
export async function withPlaceItems(env) {
  if (env.placesWithItems) return;
  const items = await placeItems(env.places.map((p) => p.id));
  env.places = env.places.map((p) => ({ ...p, items: items.get(p.id) || [] }));
  env.placesWithItems = true;
}

/**
 * What the AI reads of the conversation. Whatever led to a booking that is already raised is over, so it is left out.
 * A call about one need reads only the turns about that need; a call that finds out what a message is about reads them all.
 */
export async function messageParts(env, { need = null, photos = [], turns = 14 } = {}) {
  const history = sinceLastRequest(env.history);
  const convo = transcript((need ? turnsAbout(history, need.id) : history).slice(-turns));
  const now = env.tap ? `(tapped "${env.text}")` : env.text || '(sent a photo)';
  const parts = [{ text: `${convo ? `Conversation so far:\n${convo}\n\n` : ''}Resident's new message: ${now}${env.photos.length ? `\n(${env.photos.length} photo(s) attached)` : ''}` }];
  // Earlier photos of this need stay visible, so follow-up answers keep their context
  for (const url of [...photos, ...env.photos].slice(-4)) {
    const part = await photoPart(url);
    if (part) parts.push(part);
  }
  return parts;
}

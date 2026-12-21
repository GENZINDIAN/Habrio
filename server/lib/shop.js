// Delivery shops and their menus. Prices always come from the database, never from the app.
import { many } from '../db.js';
import { bad } from './http.js';

const SHOP_WHERE = `p.status = 'active' AND p.type = 'shop'
  AND EXISTS (SELECT 1 FROM provider_societies s WHERE s.provider_id = p.id AND s.society_id = $1)
  AND EXISTS (SELECT 1 FROM catalog_items i WHERE i.provider_id = p.id AND i.available)`;

/** Shops with a store. Each comes with the provider category its orders are for: one that is delivered, when it has several (a tiffin service also takes meal plans). */
export async function listShops(societyId, categoryId = null) {
  return many(
    `SELECT p.id, p.name, p.rating_avg, p.rating_count, p.jobs_count, ps.distance_m, p.timings, p.availability_note, p.rate_card,
            (SELECT count(*)::int FROM catalog_items i WHERE i.provider_id = p.id AND i.available) AS item_count,
            (SELECT pc.category_id FROM provider_categories pc JOIN categories c ON c.id = pc.category_id
                LEFT JOIN fulfilment_mechanisms m ON m.code = c.mechanism LEFT JOIN society_categories sc ON sc.category_id = c.id AND sc.society_id = $1
              WHERE pc.provider_id = p.id
              ORDER BY COALESCE(m.behaviour = 'shop_delivery', FALSE) DESC, (c.id = $2) DESC NULLS LAST, COALESCE(sc.enabled, FALSE) DESC, c.id LIMIT 1) AS category_id
       FROM providers p JOIN provider_societies ps ON ps.provider_id = p.id AND ps.society_id = $1
      WHERE ${SHOP_WHERE}
        AND ($2::int IS NULL OR EXISTS (SELECT 1 FROM provider_categories pc WHERE pc.provider_id = p.id AND pc.category_id = $2))
      ORDER BY p.flagged, p.rating_avg DESC`,
    [societyId, categoryId],
  );
}

export async function shopMenu(societyId, providerId) {
  const shop = (await listShops(societyId)).find((s) => s.id === providerId);
  if (!shop) throw bad('This shop is not available right now');
  const items = await many(
    `SELECT id, section, name, unit, description, price::float AS price FROM catalog_items
      WHERE provider_id = $1 AND available ORDER BY sort_order, id`, [providerId]);
  return { shop, items };
}

/** Turn [{id, qty}] from the app into priced order lines. */
export async function priceCart(societyId, providerId, cart) {
  const { shop, items } = await shopMenu(societyId, providerId);
  const lines = (Array.isArray(cart) ? cart : []).slice(0, 60).map(({ id, qty }) => {
    const item = items.find((i) => i.id === Number(id));
    const n = Math.floor(Number(qty));
    if (!item || !(n >= 1 && n <= 99)) throw bad('Something in your cart is no longer available. Please review it.');
    return { id: item.id, name: item.name, unit: item.unit, price: item.price, qty: n };
  });
  if (!lines.length) throw bad('Your cart is empty');
  return { shop, lines };
}

/**
 * The shop a delivery order goes to, assigned automatically: the shop the resident ordered from, or the only
 * partner shop for that provider category in the society. Null when there is a choice to make (the Assistant picks).
 */
export async function shopForOrder(societyId, categoryId, preferredId = null) {
  const shops = await many(
    `SELECT p.id, p.name FROM providers p
       JOIN provider_societies ps ON ps.provider_id = p.id AND ps.society_id = $1
       JOIN provider_categories pc ON pc.provider_id = p.id AND pc.category_id = $2
      WHERE p.status = 'active' AND p.type = 'shop'`, [societyId, categoryId]);
  return shops.find((s) => s.id === Number(preferredId)) || (shops.length === 1 ? shops[0] : null);
}

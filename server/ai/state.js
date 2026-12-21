// What Habrio remembers about a conversation between messages: each need the resident brought up, how far it has come,
// and which one is being talked about. Stored in conversation_state and needs. A chat that is not saved (the admin
// test chat, npm run chat:sim) carries the same state inside Habrio's last message instead.
import crypto from 'node:crypto';
import { many, one, tx } from '../db.js';

/** The stages of a need. Open ones are still being talked about; the rest wait, or are finished. */
export const OPEN_STAGES = ['new', 'area_known', 'provider_known', 'informing', 'collecting', 'card_shown'];
const MAX_WAITING = 4;

export const emptyState = () => ({ active: null, queue: [], needs: {} });

export function newNeed(v = {}) {
  return {
    id: crypto.randomUUID(), summary: '', qc: null, pc: null, candidates: [], confidence: 0, intent: 'do', mechanism: null, stage: 'new',
    slots: {}, asked: { provider: 0, total: 0, fields: {} }, soft_offers: 0, explores: 0, ladder: 0, said: [], photos: [], items: [],
    question: null, offer: null, request_id: null, ...v,
  };
}

export const activeNeed = (state) => (state.active && state.needs[state.active]) || null;

export function addNeed(state, need, { activate = true } = {}) {
  state.needs[need.id] = need;
  if (activate) { state.active = need.id; state.queue = state.queue.filter((id) => id !== need.id); }
  return need;
}

/** The needs waiting their turn, oldest first, as the app shows them ("Next: a cook"). */
export const waiting = (state) => state.queue.map((id) => state.needs[id]).filter((n) => n && n.stage === 'parked');

/** Put a need aside: it is offered later. One that only asked a question, or whose card is on screen, has nothing left to do. */
export function park(state, need) {
  if (!need) return;
  if (state.active === need.id) state.active = null;
  if (need.stage === 'card_shown' || need.intent !== 'do' || !OPEN_STAGES.includes(need.stage)) return;
  need.stage = 'parked';
  state.queue = [...state.queue.filter((id) => id !== need.id), need.id].slice(0, MAX_WAITING);
}

// ---------------------------------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------------------------------

const DATA_KEYS = ['confidence', 'explores', 'ladder', 'said', 'when', 'photos', 'items', 'question', 'offer', 'basket', 'carts', 'shown', 'service', 'title', 'urgent', 'extracted', 'price', 'custom_brief', 'go', 'lead_in', 'places', 'no_fit', 'asked_only', 'unsure'];

const fromRow = (r) => newNeed({
  id: r.id, summary: r.summary, qc: r.qc_code, pc: r.pc_code, candidates: r.pc_candidates || [], intent: r.intent, mechanism: r.mechanism, stage: r.stage,
  slots: r.slots || {}, asked: { provider: 0, total: 0, fields: {}, ...(r.asked || {}) }, soft_offers: r.soft_offers, request_id: r.request_id, ...(r.data || {}),
});

/** The state a conversation is in: stored, or carried in the last message. */
export async function loadState({ conversationId, history }) {
  const row = conversationId && await one('SELECT * FROM conversation_state WHERE conversation_id = $1', [conversationId]);
  if (row) {
    // Finished needs are only history: the open ones and the latest few are enough to carry on
    const needs = await many(`SELECT n.*, c.code AS pc_code FROM needs n LEFT JOIN categories c ON c.id = n.category_id
                               WHERE n.conversation_id = $1 ORDER BY n.updated_at DESC LIMIT 12`, [conversationId]);
    const state = { active: row.active_need_id, queue: row.queue || [], needs: Object.fromEntries(needs.map((n) => [n.id, fromRow(n)])) };
    if (state.active && !state.needs[state.active]) state.active = null;
    return state;
  }
  const last = [...history].reverse().find((m) => m.sender === 'ai' && m.ai_payload)?.ai_payload;
  return structuredClone({ ...emptyState(), ...(!conversationId && last?.flow_state) });
}

// ---------------------------------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------------------------------

/** Only what the chat still needs, for a conversation that is carried in its messages. */
export function carried(state) {
  const keep = new Set([state.active, ...state.queue, ...Object.values(state.needs).filter((n) => OPEN_STAGES.includes(n.stage)).map((n) => n.id).slice(-4)]);
  return { active: state.active, queue: state.queue, needs: Object.fromEntries(Object.entries(state.needs).filter(([id]) => keep.has(id))) };
}

export async function saveState(conversationId, state, catalog) {
  await tx(async (db) => {
    for (const n of Object.values(state.needs)) {
      const data = Object.fromEntries(DATA_KEYS.filter((k) => n[k] !== undefined && n[k] !== null).map((k) => [k, n[k]]));
      const asked = n.asked || {};
      await one(
        `INSERT INTO needs (id, conversation_id, summary, qc_code, category_id, pc_candidates, intent, mechanism, stage, slots, asked, soft_offers, data)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET summary=$3, qc_code=$4, category_id=$5, pc_candidates=$6, intent=$7, mechanism=$8,
           -- a request raised while this answer was being written stays raised
           stage = CASE WHEN needs.request_id IS NOT NULL THEN 'confirmed' ELSE $9 END,
           slots=$10, asked=$11, soft_offers=$12, data=$13, updated_at=now()
         WHERE needs.conversation_id = $2 RETURNING id`,
        [n.id, conversationId, String(n.summary || '').slice(0, 300), catalog.qcByCode.has(n.qc) ? n.qc : null, catalog.pcByCode.get(n.pc)?.id || null,
          JSON.stringify(n.candidates || []), n.intent || 'do', catalog.mechByCode.has(n.mechanism) ? n.mechanism : null, n.stage, JSON.stringify(n.slots || {}),
          JSON.stringify(asked), n.soft_offers || 0, JSON.stringify(data)], db);
    }
    await one(
      `INSERT INTO conversation_state (conversation_id, active_need_id, queue) VALUES ($1,$2,$3)
       ON CONFLICT (conversation_id) DO UPDATE SET active_need_id=$2, queue=$3, updated_at=now() RETURNING conversation_id`,
      [conversationId, state.active, JSON.stringify(state.queue)], db);
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/** The resident confirmed the card of this need: it is finished, and linked to the request it became. */
export async function confirmNeed(needId, requestId, db) {
  if (!UUID.test(String(needId || ''))) return;
  // With carts from several shops, the first order confirms the need; the other carts stay in the chat and can still be ordered
  const n = await one(`UPDATE needs SET stage = 'confirmed', request_id = $2, updated_at = now() WHERE id = $1 RETURNING conversation_id`, [needId, requestId], db);
  if (n) await one('UPDATE conversation_state SET active_need_id = NULL, updated_at = now() WHERE conversation_id = $1 AND active_need_id = $2 RETURNING conversation_id', [n.conversation_id, needId], db);
}

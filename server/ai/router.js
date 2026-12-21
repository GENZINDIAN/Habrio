// Where a message to Habrio comes in. It loads what the answer needs, hands the message to the chat flow (flow.js) and
// keeps the log.
import { config } from '../config.js';
import { one } from '../db.js';
import { buildEnv } from './env.js';
import { nextChip, NEXT_AFTER } from './outcomes.js';
import { converse, previewClassify, crashOutcome, saveTurns } from './flow.js';

/**
 * Handle one resident message.
 * @param {object} p
 * @param {number} p.societyId
 * @param {number|null} p.userId
 * @param {number|null} p.conversationId
 * @param {string} p.text
 * @param {string[]} p.photos  uploaded photo URLs
 * @param {Array} p.history  earlier messages, oldest first
 * @param {{pc?: string, action?: 'card'|'assist'|'custom', need?: string, draft?: object}|null} p.hint  a tap: a suggested
 *        answer that leads to a provider category, a go-ahead chip ("card": show the card, "assist": a Habrio Assistant
 *        should do it, "custom": yes, arrange it as a custom request), or "Next: …" (a need waiting its turn). `draft` is
 *        what is filled in on the open card and not sent yet
 * @param {object} [p.contextOverride]  AI context content to test (admin test chat)
 * @param {boolean} [p.isTest]
 * @returns the outcome; `before` holds any messages shown ahead of it in the same turn (a cart per shop, places)
 */
export async function routeMessage({ societyId, userId = null, conversationId = null, text: said = '', photos = [], history = [], hint = null, contextOverride, isTest = false }) {
  const started = Date.now();
  const env = await buildEnv({ societyId, history, photos, said, contextOverride });
  env.conversationId = conversationId;

  let result;
  try {
    result = await converse(env, { hint });
  } catch (err) {
    // Last line of defence: whatever went wrong, the resident still gets a way forward
    console.error('[ai] conversation failed:', err);
    env.errors.push(err.message);
    env.trace.push({ stage: 'crash', note: err.message });
    result = crashOutcome(env);
  }
  const before = Array.isArray(result.before) ? result.before.filter(Boolean) : [];
  delete result.before;
  const engine = env.useAI ? `${config.geminiModel}${env.errors.length ? ' + fallback' : ''}` : 'fallback';
  result.queue ||= [];
  for (const m of [...before, result]) Object.assign(m, { suggestions: m.suggestions || [], photos: m.photos || [], engine, queue: result.queue });
  // A need is done for now (a card, a cart, places, an answer) and another is waiting: offer it, never start it unasked.
  // Not when Habrio has just asked something with suggested answers: that question comes first.
  if (result.queue.length && NEXT_AFTER.includes(result.outcome) && !result.suggestions.some((c) => ['say', 'next'].includes(c.kind))) {
    result.suggestions = [...result.suggestions, nextChip(result.queue[0])];
  }
  result.trace = env.trace;
  if (env.errors.length) result.ai_error = env.errors.join(' | ').slice(0, 400);
  if (before.length) result.before = before;

  const ms = Date.now() - started;
  const log = await one(
    `INSERT INTO ai_logs (user_id, conversation_id, context_version, is_test, input_text, photo_count, output, engine, latency_ms, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [userId, conversationId, contextOverride ? null : env.published.version, isTest, said || '', photos.length, JSON.stringify(result), engine, ms, result.ai_error || null],
  );
  await saveTurns(env, { logId: log.id, ms });
  return result;
}

/** Only the first step (which area, who should do it, and what the resident wants), for checking it against example messages. Nothing is saved. */
export const previewRoute = async ({ societyId, text: said, offline = false, photos = [] }) => previewClassify(await buildEnv({ societyId, history: [], photos, said, offline }));

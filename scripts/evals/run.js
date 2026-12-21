// Runs whole chats and single messages through Habrio for the evals, many at a time. Nothing is booked: no conversation is
// saved, only rows marked as tests in the AI log. EVAL_ROOT points at another copy of the app (to compare versions).
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.EVAL_ROOT || path.resolve(import.meta.dirname, '..', '..');
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
export const { config } = await load('server/config.js');
export const db = await load('server/db.js');
export const router = await load('server/ai/router.js');

export const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true; };
if (arg('model')) config.geminiModel = arg('model');
if (arg('offline')) { config.geminiKey = ''; config.vertexProject = ''; }
export const society = await db.one('SELECT id FROM societies ORDER BY id LIMIT 1');

/** Run fn over every case, `size` at a time. */
export async function each(cases, fn, size = Number(arg('parallel')) || 16) {
  const out = new Array(cases.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, cases.length) }, async () => {
    while (next < cases.length) {
      const i = next++;
      try { out[i] = await fn(cases[i], i); } catch (e) { out[i] = { error: e.message }; }
    }
  }));
  return out;
}

const hintFor = (c) => (c.kind === 'next' ? { need: c.need, pc: c.pc } : ['card', 'assist', 'custom'].includes(c.kind) ? { action: c.kind } : c.pc ? { pc: c.pc } : null);

/** A chat that has not been saved: say() sends one message and returns everything Habrio answered. */
export function chat() {
  const history = [];
  let last = null;
  return {
    history,
    async say(line) {
      let text = line;
      let hint = null;
      if (line.startsWith('#')) {
        const chip = (last?.suggestions || []).find((c) => c.kind === line.slice(1));
        if (!chip) return { missingChip: line, messages: [], main: last };
        text = chip.label;
        hint = hintFor(chip);
      }
      const t = Date.now();
      const out = await router.routeMessage({ societyId: society.id, text, history: [...history], hint, isTest: true });
      const { before = [], ...main } = out;
      history.push({ sender: 'resident', body: text, attachments: [] });
      for (const m of [...before, main]) history.push({ sender: 'ai', body: m.reply, ai_outcome: m.outcome, ai_payload: m });
      last = main;
      return { messages: [...before, main], main, ms: Date.now() - t };
    },
  };
}

// Facts come from this copy of the app, whichever version is being tested
const { loadCatalog, factSheet, areaPack, shopsWithMenus, customMechanism } = await import('../../server/ai/knowledge.js');
const { groundPrices } = await import('../../server/ai/rules.js');
let about = null;
/** Prices in a message that are nowhere in what Habrio knows about that provider (nor in the resident's own words). */
export async function ungrounded(m, said = []) {
  const catalog = await loadCatalog();
  about ||= JSON.stringify((await db.one(`SELECT content FROM ai_context_versions WHERE status = 'published' ORDER BY version DESC LIMIT 1`))?.content || {});
  const pc = catalog.pcByCode.get(m.route?.pc_code);
  const on = new Set(catalog.pcs.map((p) => p.id));
  const all = pc ? [pc] : catalog.pcs;
  const menus = pc ? JSON.stringify(await shopsWithMenus(society.id, pc.id)) : '';
  const places = JSON.stringify(await db.many('SELECT name, unit, price::float AS price FROM place_items'));
  const context = [...all.map((p) => `${factSheet(p, catalog, on)} ${areaPack(catalog, p.qc_code)}`), menus, places, about, customMechanism(catalog).pricing_guide, JSON.stringify(m.cart || ''), JSON.stringify(m.price || ''), ...said].join(' ');
  return groundPrices(m.reply, context).ungrounded;
}

export const SHOWN = ['service', 'custom', 'cart', 'self_service', 'emergency'];
export const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : 100);

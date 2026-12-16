// Try the chat from the terminal, without the app. Each argument is one message from the resident.
//   npm run chat:sim -- "my kitchen tap is leaking" "dripping from the base"
// Use #1, #2 ... to tap an option Habrio offered. Add --offline to test without the AI (keyword matching only).
import { pool, one } from '../server/db.js';
import { config } from '../server/config.js';
import { routeMessage } from '../server/ai/router.js';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
if (offline) { config.geminiKey = ''; config.vertexProject = ''; }
const messages = args.filter((a) => !a.startsWith('--'));
if (!messages.length) {
  console.log('Usage: npm run chat:sim -- "first message" "second message" ... [--offline]');
  process.exit(0);
}

const society = await one('SELECT id FROM societies ORDER BY id LIMIT 1');
const history = [];
let last = null;
for (const raw of messages) {
  let text = raw;
  let hint = null;
  const tap = raw.match(/^#(\d)$/);
  if (tap && last?.quick_replies?.[Number(tap[1]) - 1]) {
    text = last.quick_replies[Number(tap[1]) - 1];
    const opt = last.pending?.options?.find((o) => o.label === text);
    if (opt) hint = { pc: opt.pc };
  }
  console.log(`\n\x1b[1mResident:\x1b[0m ${text}`);
  const t = Date.now();
  history.push({ sender: 'resident', body: text, attachments: [] });
  const r = await routeMessage({ societyId: society.id, text, history: history.slice(0, -1), hint, isTest: true });
  history.push({ sender: 'ai', body: r.reply, ai_outcome: r.outcome, ai_payload: r });
  last = r;
  console.log(`\x1b[36mHabrio:\x1b[0m ${r.reply}`);
  if (r.quick_replies?.length) console.log(`  options: ${r.quick_replies.map((o, i) => `[#${i + 1}] ${o}`).join('  ')}`);
  const route = r.route ? `${r.route.qc_code || '-'} ${r.route.qc_name || ''} › ${r.route.pc_code} ${r.route.pc_name} › ${r.route.mechanism_name} (${Math.round((r.route.confidence || 0) * 100)}%)` : `(no provider category yet${r.qc ? `; area ${r.qc}` : ''})`;
  console.log(`  → \x1b[33m${r.outcome}\x1b[0m  ${route}  [${Date.now() - t} ms, ${r.engine}]`);
  if (Object.keys(r.card || {}).length) console.log(`  card: ${JSON.stringify(r.card)}`);
  if (r.missing?.length) console.log(`  still missing on the card: ${r.missing.join(', ')}`);
  if (r.pending) console.log(`  waiting for: ${r.pending.kind === 'route' ? 'which provider' : r.pending.kind === 'explore' ? `more about the need${r.pending.candidates?.length ? ` (maybe ${r.pending.candidates.join(', ')})` : ''}` : (r.pending.fields || []).join(', ') || 'free question'}`);
  if (r.not_feasible) console.log(`  not feasible: ${r.not_feasible.reason}`);
  if (r.mechanism && ['service', 'custom', 'self_service'].includes(r.outcome)) console.log(`  mechanism: ${r.mechanism.name}${r.mechanism.fee ? ` (fee ₹${r.mechanism.fee})` : ''}`);
  if (r.places?.length) console.log(`  places: ${r.places.map((p) => p.name).join(', ')}`);
  if (r.queue?.length) console.log(`  also mentioned: ${r.queue.map((n) => n.summary).join('; ')}`);
  if (r.emergency) console.log(`  emergency: ${r.emergency.numbers.map((n) => `${n.label} ${n.number}`).join(', ')}`);
  console.log(`  trace: ${r.trace.map((s) => `${s.stage}${s.action ? `:${s.action}` : s.reason ? `:${s.reason}` : s.how ? `:${s.how}` : s.ok === false ? ':FAILED' : ''}`).join(' → ')}`);
  if (r.ai_error) console.log(`  \x1b[31mai error: ${r.ai_error}\x1b[0m`);
  if (['service', 'custom', 'self_service', 'emergency'].includes(r.outcome)) {
    console.log('  (card shown: the resident would confirm it here)');
  }
}
await pool.end();

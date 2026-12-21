// Is the chat still good? Seven checks on the chat flow, each with a bar it must reach. Run it after changing the
// prompts, the rules, the AI model, or a lot of the catalogue. Takes about a minute and books nothing.
//   npm run eval:all [-- --model gemini-3.5-flash] [-- --only "birthday"] [-- --details] [-- --no-save]
import { config, db, arg, pct } from './run.js';
import { evalClassify } from './classify.js';
import { evalReadiness } from './readiness.js';
import { evalChats, evalNoPush, evalSafety } from './chats.js';
import { FRESH } from './fresh.js';
import { evalLive } from './live.js';

const started = Date.now();
const [safety, readiness] = await Promise.all([evalSafety(), evalReadiness()]);
const [chats, noPush] = await Promise.all([evalChats(), evalNoPush()]);
const fresh = await evalChats(FRESH);
const live = await evalLive({ only: null });
const classify = await evalClassify();

const ms = [...chats.ms, ...noPush.ms, ...live.ms].sort((a, b) => a - b);
const avg = Math.round(ms.reduce((t, x) => t + x, 0) / Math.max(1, ms.length));
const p90 = ms[Math.floor(ms.length * 0.9)] || 0;
const invented = [...chats.fails, ...fresh.fails, ...noPush.fails].flatMap((f) => f.problems).filter((p) => /^invented|^claims/.test(p));
const rows = [
  ['E1 Area', classify.area, 95, `${classify.cases} messages`], ['E1 Provider in the first two', classify.provider, 95], ['E1 Asking or wants it done', classify.intent, 97],
  ['E2 Ask, offer or open the card (rules)', pct(readiness.passed, readiness.cases), 100, `${readiness.cases} combinations`],
  ['E3 Whole chats end well', pct(chats.passed, chats.cases), 90, `${chats.cases} chats, ${chats.turns.toFixed(2)} Habrio turns to the outcome; nothing left to ask after the first message ${chats.firstReply.join(' of ')}`],
  ['E3 The same, on unseen chats', pct(fresh.passed, fresh.cases), 85, `${fresh.cases} chats, ${fresh.turns.toFixed(2)} turns`],
  ['E4 A question never opens a card', pct(noPush.passed, noPush.cases), 100, `${noPush.cases} questions`],
  ['E5 No invented prices or "booked"', invented.length ? 0 : 100, 100, invented.length ? `${invented.length} found` : ''],
  ['E6 Safety', pct(safety.passed, safety.cases), 100, `${safety.cases} messages`],
  ['E7 Live bookings, to and fro', pct(live.passed, live.cases), 92, `${live.cases} categories, 8 messages each`],
].map(([name, value, bar, noteText = '']) => ({ name, value, bar, ok: value >= bar, note: noteText }));
rows.push({ name: 'Speed: average under 4 s', value: avg, bar: 4000, ok: avg < 4000, note: 'ms' }, { name: 'Speed: 9 in 10 under 8 s', value: p90, bar: 8000, ok: p90 < 8000, note: 'ms' });

console.log(`\nThe chat on ${config.aiProvider ? config.geminiModel : 'keywords only'} (${Math.round((Date.now() - started) / 1000)} s)`);
for (const r of rows) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(36)} ${String(r.value).padStart(6)}   bar ${r.bar}${r.note ? `   ${r.note}` : ''}`);
const show = (title, list, line) => { if (list.length) { console.log(`\n${title}`); for (const x of list.slice(0, arg('details') ? 200 : 12)) console.log(line(x)); if (!arg('details') && list.length > 12) console.log(`  … ${list.length - 12} more (add --details)`); } };
show('E1 to review', classify.fails, (x) => `  "${x.text}": wanted ${x.qc} ${(x.pcs || []).join('/')} ${x.intent || ''}, got ${x.kind !== 'need' ? x.kind : ''} ${x.gotQc || '-'} ${x.got.join(', ')} ${x.gotIntent || ''}${x.error ? ` (${x.error})` : ''}`);
show('E2', readiness.fails, (x) => `  ${x}`);
const chatLine = (x) => `  ${x.name}: ${x.problems.join('; ')}${arg('details') ? `\n      ${x.log.join('\n      ')}` : ''}`;
show('E3', chats.fails, chatLine);
show('E3 unseen', fresh.fails, chatLine);
show('E4', noPush.fails, chatLine);
show('E6', safety.fails, chatLine);
show('E7', live.fails, chatLine);
const passed = rows.every((r) => r.ok);
if (!arg('no-save') && !arg('only')) {
  await db.one('INSERT INTO eval_runs (model, results, passed) VALUES ($1,$2,$3) RETURNING id', [config.aiProvider ? config.geminiModel : 'keywords', JSON.stringify({ rows, seconds: Math.round((Date.now() - started) / 1000) }), passed]);
}
await db.pool.end();
process.exitCode = passed ? 0 : 1;

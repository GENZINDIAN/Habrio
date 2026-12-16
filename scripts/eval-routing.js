// How well does the AI find the right provider category? Every provider category has example phrases (how residents
// ask for it, edited in Admin → Provider categories); this sends the first one of each through the first AI step and
// checks where it lands. Misroutes tell you which categories need clearer example phrases or services.
//   npm run eval:routing [-- --offline] [-- --limit 40] [-- --all]
// --all also lists every "which one?" question that was asked, not only the misroutes.
import { pool, one, many } from '../server/db.js';
import { previewRoute } from '../server/ai/router.js';

const offline = process.argv.includes('--offline');
const limit = Number(process.argv[process.argv.indexOf('--limit') + 1]) || Infinity;
const society = await one('SELECT id FROM societies ORDER BY id LIMIT 1');
const pcs = await many(`SELECT c.code, c.name, c.example_phrases FROM categories c JOIN fulfilment_mechanisms m ON m.code = c.mechanism
                         WHERE c.active AND m.behaviour <> 'emergency' ORDER BY c.code`);
const phrase = (pc) => String(pc.example_phrases).split('\n').map((l) => l.replace(/^\s*'|'\s*$/g, '').trim()).find((l) => l && !/^signal words:|^photo of/i.test(l));
const cases = pcs.map((pc) => ({ pc, text: phrase(pc) })).filter((c) => c.text).slice(0, limit);

const results = [];
let next = 0;
const worker = async () => {
  while (next < cases.length) {
    const c = cases[next++];
    try { results.push({ ...c, r: await previewRoute({ societyId: society.id, text: c.text, offline }) }); }
    catch (e) { results.push({ ...c, r: { status: 'error', error: e.message } }); }
    process.stdout.write(results.length % 10 ? '.' : `${results.length}`);
  }
};
await Promise.all(Array.from({ length: offline ? 1 : 4 }, worker));

const count = (f) => results.filter(f).length;
const right = (x) => x.r.status === 'resolved' && x.r.pc === x.pc.code;
const asked = (x) => x.r.status === 'asked' && x.r.candidates.includes(x.pc.code);
const askedWrong = (x) => x.r.status === 'asked' && !x.r.candidates.includes(x.pc.code);
const pct = (n) => `${Math.round((100 * n) / Math.max(1, results.length))}%`;
console.log(`\nRouting check on ${results.length} example phrases (${offline ? 'keywords only' : 'AI'})`);
console.log(`  right provider category  ${count(right)}  (${pct(count(right))})`);
console.log(`  asked, right option      ${count(asked)}  (a sensible question whose options include the answer)`);
console.log(`  asked, wrong options     ${count(askedWrong)}`);
console.log(`  misrouted                ${count((x) => x.r.status === 'resolved' && !right(x))}`);
console.log(`  other / error            ${count((x) => !['resolved', 'asked'].includes(x.r.status))}`);
const review = results.filter((x) => !right(x) && (process.argv.includes('--all') || !asked(x))).sort((a, b) => a.pc.code.localeCompare(b.pc.code));
if (review.length) {
  console.log('\nTo review:');
  for (const x of review) console.log(`  ${x.pc.code} ${x.pc.name}: "${x.text}"\n      got ${x.r.status === 'resolved' ? `${x.r.pc} (${Math.round((x.r.confidence || 0) * 100)}%)` : x.r.status === 'asked' ? `asked: ${x.r.candidates.join(' / ')}` : `${x.r.status}${x.r.outcome ? ` (${x.r.outcome})` : ''}${x.r.error ? ` ${x.r.error}` : ''}`}`);
}
await pool.end();

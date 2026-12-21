// Try the chat from the terminal, without the app. Each argument is one message from the resident.
//   npm run chat:sim -- "my kitchen tap is leaking" "dripping from the base" "yes"
//   npm run chat:sim -- "milk, eggs and fish"          (one cart per shop)
//   npm run chat:sim -- "my tap is leaking and I need a cook" "#1"
// The resident types, as in the app. #1, #2… taps the chips under Habrio's last message (a suggested answer, the
// go-ahead "Yes, book it", or "Next: …"). Add --offline to test without the AI (keyword matching only), --json to
// print each result in full.
import { pool, one } from '../server/db.js';
import { config } from '../server/config.js';
import { routeMessage } from '../server/ai/router.js';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const json = args.includes('--json');
if (offline) { config.geminiKey = ''; config.vertexProject = ''; }
const messages = args.filter((a) => !a.startsWith('--'));
if (!messages.length) {
  console.log('Usage: npm run chat:sim -- "first message" "#1" "second message" ... [--offline] [--json]   (#1 taps the first chip)');
  process.exit(0);
}

const society = await one('SELECT id FROM societies ORDER BY id LIMIT 1');
const history = [];
let last = null;
// What a chip sends with its words, as in the app
const hintFor = (c) => (c.kind === 'next' ? { need: c.need, pc: c.pc } : ['card', 'assist', 'custom'].includes(c.kind) ? { action: c.kind } : c.pc ? { pc: c.pc } : null);
for (const raw of messages) {
  let text = raw;
  let hint = null;
  const tap = raw.match(/^#b?(\d)$/);
  if (tap) {
    const chip = last?.suggestions?.[Number(tap[1]) - 1];
    if (!chip) {
      console.log(`\n\x1b[31m(${raw}: Habrio showed no such chip last turn, so the conversation stops here)\x1b[0m`);
      break;
    }
    text = chip.label;
    hint = hintFor(chip);
  }
  console.log(`\n\x1b[1mResident:\x1b[0m ${text}${tap ? `  [tapped a chip${hint ? `: ${JSON.stringify(hint)}` : ''}]` : ''}`);
  const t = Date.now();
  history.push({ sender: 'resident', body: text, attachments: [] });
  const out = await routeMessage({ societyId: society.id, text, history: history.slice(0, -1), hint, isTest: true });
  const { before = [], ...r } = out;
  // One message can hold several needs: a cart for each shop and places come first, as messages of their own
  for (const b of before) {
    history.push({ sender: 'ai', body: b.reply, ai_outcome: b.outcome, ai_payload: b });
    console.log(`\x1b[36mHabrio:\x1b[0m ${b.reply || '(card only)'}`);
    shown(b);
  }
  history.push({ sender: 'ai', body: r.reply, ai_outcome: r.outcome, ai_payload: r });
  last = r;
  console.log(`\x1b[36mHabrio:\x1b[0m ${r.reply || '(card only)'}`);
  if (r.suggestions?.length) console.log(`  chips: ${r.suggestions.map((c, i) => `[#${i + 1}] ${c.label}${c.kind !== 'say' ? ` (${c.kind})` : c.pc ? ` → ${c.pc}` : ''}`).join('  ')}`);
  const route = r.route ? `${r.route.qc_code || '-'} ${r.route.qc_name || ''} › ${r.route.pc_code} ${r.route.pc_name} › ${r.route.mechanism_name} (${Math.round((r.route.confidence || 0) * 100)}%)` : `(no provider category yet${r.qc ? `; area ${r.qc}` : ''})`;
  console.log(`  → \x1b[33m${r.outcome}${r.phase ? `/${r.phase}` : ''}\x1b[0m  ${route}${r.fulfil ? ` [fulfil: ${r.fulfil}]` : ''}  [${Date.now() - t} ms, ${r.engine}]`);
  if (r.decision) console.log(`  decision: ${r.decision.path} · ${r.decision.step} because ${r.decision.reason}${r.decision.questions ? ` · ${r.decision.questions} asked` : ''}${r.decision.ladder ? ` · ladder ${r.decision.ladder}` : ''}`);
  if (Object.keys(r.card || {}).length) console.log(`  card: ${JSON.stringify(r.card)}`);
  if (r.missing?.length) console.log(`  still missing on the card: ${r.missing.join(', ')}`);
  if (r.pending) console.log(`  waiting for: ${r.pending.kind === 'route' ? 'which provider' : r.pending.kind === 'explore' ? `more about the need${r.pending.candidates?.length ? ` (maybe ${r.pending.candidates.join(', ')})` : ''}` : r.pending.kind === 'offer' ? `a go-ahead${r.pending.mode ? ` (${r.pending.mode} ${r.pending.pc})` : ''}` : (r.pending.fields || []).join(', ') || 'free question'}`);
  if (r.gap) console.log(`  gap: ${r.gap.handling} — ${r.gap.need}${r.gap.alternative ? ` (instead: ${r.gap.alternative})` : ''}`);
  if (r.not_feasible) console.log(`  not feasible: ${r.not_feasible.reason}`);
  if (r.custom_brief && ['custom', 'follow_up'].includes(r.outcome) && (r.fulfil || r.outcome === 'custom')) console.log(`  brief: ${r.custom_brief}`);
  if (r.price) console.log(`  price: ₹${r.price.amount} (${r.price.basis})`);
  shown(r);
  if (r.show_shops) console.log('  (shops with a store are shown below the message)');
  if (r.shop) console.log(`  order goes to: ${r.shop.name}`);
  if (r.queue?.length) console.log(`  waiting their turn: ${r.queue.map((n) => n.summary).join('; ')}`);
  if (r.emergency) console.log(`  emergency: ${r.emergency.numbers.map((n) => `${n.label} ${n.number}`).join(', ')}`);
  console.log(`  trace: ${r.trace.filter((s) => !s.stage.endsWith('-call')).map((s) => `${s.stage}${s.action ? `:${s.action}` : s.reason ? `:${s.reason}` : s.how ? `:${s.how}` : s.note ? `(${s.note})` : s.ok === false ? ':FAILED' : ''}`).join(' → ')}`);
  if (r.ai_error) console.log(`  \x1b[31mai error: ${r.ai_error}\x1b[0m`);
  if (json) console.log(JSON.stringify({ ...r, trace: undefined }, null, 1));
}
await pool.end();

/** The card, cart or places a message shows. */
function shown(m) {
  if (m.cart) console.log(`  cart from ${m.cart.shop.name}${m.route ? ` [${m.route.pc_code}]` : ''}: ${m.cart.lines.map((l) => `${l.qty} × ${l.name} ₹${l.price}`).join(', ')} = ₹${m.cart.total}${m.cart.not_found.length ? `; not on the menu: ${m.cart.not_found.join(', ')}` : ''}`);
  if (m.places?.length) console.log(`  places: ${m.places.map((p) => `${p.name}${p.items?.length ? ` [${p.items.length} prices]` : ''}`).join(', ')}`);
  if (['service', 'custom', 'self_service', 'cart', 'emergency'].includes(m.outcome)) {
    console.log(`  \x1b[32m(${m.outcome === 'cart' ? 'cart' : m.outcome === 'self_service' ? 'places' : 'card'} shown)\x1b[0m`);
  }
}

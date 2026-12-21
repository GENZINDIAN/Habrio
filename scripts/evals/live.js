// E7: every live-booking category, the same way. First its card against the standard one; then one conversation that goes
// back and forth between booking and asking: book → "not clear" → what it is, in messy words → a question → day and time
// → "not clear" again → something added → "ok book it". What was said must be on the card in Habrio's words, and nothing
// else may change it.
import { chat, each, arg, db } from './run.js';
const { loadCatalog, mechanismOf, cardOf } = await import('../../server/ai/knowledge.js');
const { standardCard, policyFor, isEmpty, todayIST } = await import('../../server/lib/cards.js');

/** code: [booking it, what it is, as people type, where it must end up, something added, where that must end up] */
export const LIVE = {
  PC001: ['Book instant house help for a few hours', 'umm ghar pe jhadu pocha and bartan karwana hai yaar, 2 ghante', { tasks: /(sweep|mop|jhadu|floor).*(utensil|dish|bartan)/i, hours_needed: /2/ }, 'also the dusting please', { tasks: /dust/i }],
  PC002: ['Book a daily part-time maid', 'actually she should do sweeping mopping and also wash the utensils i guess', { tasks: /(sweep|mop|jhadu).*(utensil|dish)/i }, 'also clean the bathroom', { tasks: /bathroom/i }],
  PC003: ['Book a part-time cook', 'hi so basically we want dinner made for us, we are 4 people and only veg', { meals_day: /dinner/i, food_preference: /veg/i }, 'lunch also', { meals_day: /lunch.*dinner|dinner.*lunch/i }],
  PC005: ['Book a plumber', 'yaar bathroom wala nal kal se tapak raha hai, please fix it', { problem: /bathroom.*tap|tap.*bathroom/i }, 'the kitchen sink is also blocked', { problem: /tap.*(sink|block)|(sink|block).*tap/i }],
  PC006: ['Book an electrician', 'i think the bedroom fan is making some weird noise and its very slow, please see', { problem: /fan/i }, 'one switch in the hall also sparks sometimes', { problem: /fan.*switch|switch.*fan/i }],
  PC007: ['Book a carpenter', 'so my cupboard door hinge broke yesterday and it keeps falling, pls help', { job_type: /hinge|door/i }, 'also a kitchen drawer is stuck', { job_type: /drawer/i }],
  PC008: ['Book a handyman', 'i want to put up 2 photo frames on the bedroom wall actually', { tasks: /frame/i }, 'and curtain rods in the hall', { tasks: /curtain/i }],
  PC011: ['Book an AC technician', 'the split AC in my bedroom is running but no cooling at all since 2 days, do something', { issue: /cool/i }, 'water is also dripping from it', { issue: /cool.*(water|drip|leak)|(water|drip|leak).*cool/i }],
  PC012: ['Book washing machine repair', 'hey my front load machine is not draining the water i think', { issue: /drain/i }, 'it also shakes a lot while spinning', { issue: /(shak|vibrat)/i }],
  PC013: ['Book fridge repair', 'bhai fridge thanda nahi kar raha since morning, all food will spoil', { issue: /cool|cold/i }, 'there is a loud noise from the back too', { issue: /nois/i }],
  PC014: ['Book TV repair', 'so the tv has sound but the screen stays black, i dont know', { issue: /(screen|display|picture).*(black|blank)|(black|blank).*(screen|display|picture)|sound/i }, 'it started after the power cut yesterday', { issue: /power/i }],
  PC015: ['Book an RO technician', 'the water purifier water tastes bad these days i feel', { issue: /tast/i }, 'and it is leaking from the bottom', { issue: /leak/i }],
  PC016: ['Book geyser repair', 'geyser is on but water is not getting hot at all please check', { issue: /hot|heat/i }, 'it trips the MCB also', { issue: /mcb|trip/i }],
  PC017: ['Book microwave repair', 'the plate rotates but food is not heating up at all yaar', { issue: /heat/i }, 'it also makes a humming sound', { issue: /hum|sound|nois/i }],
  PC020: ['Book a home deep cleaning', 'its a 3bhk flat and fully furnished only', { bhk: /3/ }, 'also add the balcony', { add_ons: /balcony/i }],
  PC021: ['Book kitchen and bathroom cleaning', 'i have like two bathrooms which are very dirty', { number_of_kitchens_bathrooms: /(2|two) bath/i }, 'and the kitchen too', { number_of_kitchens_bathrooms: /kitchen/i }],
  PC022: ['Book sofa cleaning', 'one 3 seater sofa, kids dropped juice on it', { items: /3.seater/i }, 'and one double mattress', { items: /mattress/i }],
  PC023: ['Book pest control', 'omg there are so many cockroaches in my kitchen please', { pest_type: /cockroach/i }, 'we also have ants', { pest_type: /ant/i }],
  PC024: ['Book water tank cleaning', 'its about 1000 litre i think, on the terrace', { tank_size: /1,?000/ }, 'sorry its actually 2000 litres', { tank_size: /2,?000/ }],
  PC027: ['Start a daily milk subscription', 'we want 1 litre milk every morning pls', { items: /(1|one).*milk/i }, 'add a loaf of bread daily', { items: /bread/i }],
  PC031: ['Book drinking water cans', 'send me 2 cans, bisleri is fine', { cans: /2/, brand: /bisleri/i }, 'make it 3 cans', { cans: /3/ }],
  PC034: ['Book a tiffin service', 'only lunch, and its for me so veg please', { meals: /lunch/i }, 'dinner as well', { meals: /lunch and dinner/i }],
  PC042: ['Book ironing pickup', 'i have around 10 shirts and 5 trousers to be pressed', { items: /shirt.*trouser/i }, 'also 2 sarees', { items: /saree/i }],
  PC043: ['Book a laundry pickup', 'there are 5 shirts and one blanket to be washed', { items: /shirt.*blanket|blanket.*shirt/i }, 'one suit for dry cleaning also', { items: /suit/i }],
  PC044: ['Book a tailor for alterations', 'i have 2 jeans which are too long for me', { items: /jeans/i }, 'a kurta also needs to be taken in', { items: /kurta/i }],
};
const DAY_ONLY = ['PC027', 'PC034']; // these come every day at the provider's own time

const value = (slots, key) => [].concat(slots[key] ?? '').join(', ');
const misses = (slots, want) => Object.entries(want).filter(([k, re]) => !re.test(value(slots, k)) && !(/issue|problem/.test(k) && re.test(value(slots, 'notes')))).map(([k]) => `${k} is "${value(slots, k)}"`);
const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const UNSURE = /not (clear|sure)|no idea|confus|samajh|do ?n.?t know|i think|i guess|\byaar\b|\bumm\b|please|\bpls\b/i;

/** Its card: its own details first, then day and time, photos and notes, the way every live booking has them. */
function cardProblems(pc, mech, catalog) {
  const card = cardOf(catalog, pc, mech);
  const keys = card.map((f) => f.key);
  const job = card.filter((f) => !f.standard);
  const out = [];
  const is = (ok, what) => { if (!ok) out.push(what); };
  is(job.some((f) => f.level === 'necessary'), 'nothing says what the job is');
  is(card.find((f) => f.key === 'preferred_date')?.level === 'necessary', 'the day is not necessary');
  is(DAY_ONLY.includes(pc.code) ? !keys.includes('time_window') : card.find((f) => f.key === 'time_window')?.level === 'necessary', 'the time is not as it should be');
  is(keys.includes('photos') && keys.includes('notes'), 'no photos or notes');
  is(keys.indexOf('preferred_date') > Math.max(...job.map((f) => keys.indexOf(f.key))), 'the day comes before the job');
  is(!keys.includes('time_window') || keys.indexOf('time_window') === keys.indexOf('preferred_date') + 1, 'the time is not next to the day');
  is(new Set(keys).size === keys.length, 'a detail is there twice');
  is(card.filter((f) => f.standard).map((f) => f.key).join() === standardCard(mech).filter((f) => keys.includes(f.key)).map((f) => f.key).join(), 'the standard details are in another order');
  is(card.every((f) => f.label && (f.type !== 'choice' || f.options?.length)), 'a detail without a label or choices');
  is(policyFor(mech).confirm_label === 'Confirm booking' && policyFor(mech).now_label === 'Book now', 'other button words');
  is(Boolean(pc.pricing_policy), 'no price');
  return out;
}

async function goThrough(pc, [book, detail, where, more, moreWhere], problems) {
  const s = chat();
  const bad = (step, what) => problems.push(`${step}: ${what}`);
  const slotsOf = (r) => { const st = r.main.flow_state; const n = st?.needs[st.active]; return n ? { ...n.slots } : {}; };
  const ms = [];
  let slots = {};
  const say = async (step, line, { card, same, path }) => {
    const r = await s.say(line);
    ms.push(r.ms);
    if (r.main.ai_error) bad(step, `AI error ${r.main.ai_error.slice(0, 60)}`);
    if (r.main.route?.pc_code !== pc.code) bad(step, `went to ${r.main.route?.pc_code}`);
    if (card !== (r.main.outcome === 'service')) bad(step, card ? `no card: "${r.main.reply}"` : 'showed a card');
    if (path && r.main.decision?.path !== path) bad(step, `took the ${r.main.decision?.path} path (${r.main.decision?.reason})`);
    if (!card && !r.main.suggestions?.some((x) => x.kind === 'card')) bad(step, 'no way back to the booking');
    if (!r.main.reply) bad(step, 'said nothing');
    const now = slotsOf(r);
    if (same && JSON.stringify(now) !== JSON.stringify(slots)) bad(step, `changed the booking: ${JSON.stringify(slots)} → ${JSON.stringify(now)}`);
    for (const [k, v] of Object.entries(now)) for (const x of [].concat(v)) {
      if (typeof x === 'string' && UNSURE.test(x)) bad(step, `raw words in ${k}: "${x}"`);
      if (typeof x === 'string' && x.split(' ').length > 4 && s.history.some((m) => m.sender === 'resident' && plain(m.body) === plain(x))) bad(step, `the message itself in ${k}: "${x}"`);
    }
    slots = now;
    return r;
  };
  await say('book', book, { card: true });
  const repair = ['problem', 'issue'].some((k) => k in where);
  await say('not clear', repair ? "I'm still not clear about my problem" : 'I am still not clear what exactly I need', { card: false, same: true, path: 'info' });
  await say('detail', detail, { card: true });
  for (const m of misses(slots, where)) bad('detail', m);
  await say('question', 'how much will it cost and what is included?', { card: false, same: true, path: 'info' });
  const r = await say('day and time', DAY_ONLY.includes(pc.code) ? 'start from tomorrow' : 'make it tomorrow evening', { card: true, path: 'booking' });
  if (slots.preferred_date !== todayIST(1) || (!DAY_ONLY.includes(pc.code) && !/^Evening/.test(slots.time_window || ''))) bad('day and time', JSON.stringify([slots.preferred_date, slots.time_window]));
  for (const m of misses(slots, where)) bad('day and time', `lost ${m}`);
  if (r.main.missing?.length) bad('day and time', `still asks for ${r.main.missing.join(', ')}`);
  await say('not clear again', repair ? 'samajh nahi aa raha exactly kya problem hai' : "hmm I'm confused, not sure about this", { card: false, same: true, path: 'info' });
  await say('added', more, { card: true, path: 'booking' });
  for (const m of misses(slots, moreWhere)) bad('added', m);
  if (slots.preferred_date !== todayIST(1)) bad('added', 'lost the day');
  const end = await say('ok book it', 'ok book it', { card: true, same: true });
  if (end.main.missing?.length || Object.keys(slots).some((k) => isEmpty(slots[k]))) bad('ok book it', `still missing ${end.main.missing}`);
  return { ms, slots, log: s.history.map((m) => `${m.sender === 'ai' ? `  Habrio [${m.ai_outcome}]` : 'Resident'}: ${m.body}`) };
}

export async function evalLive({ only = arg('only') } = {}) {
  const catalog = await loadCatalog();
  const on = new Set((await db.many('SELECT id FROM categories WHERE active')).map((c) => c.id));
  const pcs = catalog.pcs.filter((p) => on.has(p.id) && mechanismOf(catalog, p).behaviour === 'live_booking' && (typeof only !== 'string' || p.code === only));
  const r = await each(pcs, async (pc) => {
    const problems = cardProblems(pc, mechanismOf(catalog, pc), catalog).map((x) => `card: ${x}`);
    if (!LIVE[pc.code]) return { name: `${pc.code} ${pc.name}`, ok: false, problems: [...problems, 'no conversation to test it with: add one to scripts/evals/live.js'], ms: [], log: [] };
    const out = await goThrough(pc, LIVE[pc.code], problems);
    return { name: `${pc.code} ${pc.name}`, ok: !problems.length, problems, ...out };
  }, Math.min(8, Number(arg('parallel')) || 8)); // long chats at once run into the AI's rate limit
  const all = r.map((x, i) => (x.error ? { name: pcs[i].code, ok: false, problems: [`crashed: ${x.error}`], ms: [], log: [] } : x));
  return { cases: all.length, passed: all.filter((x) => x.ok).length, ms: all.flatMap((x) => x.ms), fails: all.filter((x) => !x.ok), all };
}

if (process.argv[1]?.endsWith('evals/live.js')) {
  const r = await evalLive();
  for (const x of r.all) {
    console.log(`${x.ok ? '✓' : '✗'} ${x.name}${x.slots ? `  ${JSON.stringify(x.slots)}` : ''}${x.problems.map((p) => `\n    ${p}`).join('')}`);
    if (arg('details')) console.log(`      ${x.log.join('\n      ')}`);
  }
  console.log(`\n${r.passed} of ${r.cases} live-booking categories`);
  await db.pool.end();
  process.exitCode = r.passed === r.cases ? 0 : 1;
}

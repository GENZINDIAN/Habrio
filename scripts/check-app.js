// Does the whole app work, from a fresh install? Creates a temporary local database, sets it up, starts a server of its
// own, and goes through it as a resident, the Habrio Assistant and the admin, over the real API. Everything it made is
// removed at the end; your own database is never touched. Takes about a minute.
//   npm run check:app [-- --offline] [-- --keep] [-- --model gemini-3.5-flash]
// (--offline: without the AI; --keep: leave the database to look at)
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
import { config, isLocalDb, ROOT } from '../server/config.js';
import { STANDARD_CARDS, todayIST } from '../server/lib/cards.js';

const offline = process.argv.includes('--offline');
const keep = process.argv.includes('--keep');
const model = process.argv[process.argv.indexOf('--model') + 1 || Infinity];
if (!isLocalDb) { console.error('✗ DATABASE_URL is not a local database: this check only runs on your own computer.'); process.exit(1); }

const name = `habrio_check_${Date.now()}_${process.pid}`;
const url = new URL(config.databaseUrl);
url.pathname = `/${name}`;
const port = await new Promise((ok) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const env = { ...process.env, DATABASE_URL: url.toString(), PORT: String(port), OTP_DEV_MODE: 'true', SITE_PASSWORD: '' };
const db = new pg.Pool({ connectionString: url.toString() });

let passed = 0;
const failed = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ✓ ${label}`); } else { failed.push(label); console.log(`  ✗ ${label}${detail ? `: ${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400)}` : ''}`); }
};

let server;
try {
  console.log(`Setting up ${name}…`);
  for (const s of ['db-create', 'migrate', 'seed-catalog', 'seed', 'upgrade-content']) execFileSync('node', [`scripts/${s}.js`], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] });
  // AI settings are read from .env, so they are changed inside the server's own process
  const start = `const { config } = await import('./server/config.js'); ${offline ? "config.geminiKey = ''; config.vertexProject = '';" : model ? `config.geminiModel = ${JSON.stringify(model)};` : ''} await import('./server/index.js');`;
  server = spawn('node', ['--input-type=module', '-e', start], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'inherit'] });
  const base = `http://localhost:${port}/api`;
  for (let i = 0; i < 60; i++) { if (await fetch(`${base}/auth/config`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 250)); }

  const login = async (phone) => {
    const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    await post('/auth/request-otp', { phone });
    const { token } = await post('/auth/verify-otp', { phone, code: '123456' });
    return async (method, path, body) => {
      const r = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      return { status: r.status, ...data };
    };
  };
  const [admin, assistant, priya, arjun] = await Promise.all(['9000000001', '9000000002', '9000000011', '9000000012'].map(login));
  const row = async (sql, p) => (await db.query(sql, p)).rows[0];
  const newChat = async (as) => {
    const { conversation } = await as('POST', '/resident/conversation/new');
    return { id: conversation.id, say: async (text, hint) => { const r = await as('POST', '/resident/chat', { text, hint, conversationId: conversation.id }); return { ...r, ai: (r.messages || []).filter((m) => m.sender === 'ai') }; } };
  };
  const field = (m, key) => m?.ai_payload.fields?.find((f) => f.key === key);
  const confirm = (as, m, over = {}) => as('POST', '/resident/requests', { type: 'booking', categoryId: m.ai_payload.category_id, messageId: m.id, cardData: m.ai_payload.card, title: m.ai_payload.title, ...over });

  console.log('\nA booking, from the first message to the Assistant');
  {
    const c = await newChat(priya);
    let r = await c.say('Plumber', { pc: 'PC005' });
    r = await c.say('the bathroom flush keeps running, tomorrow morning is good');
    const before = await row('SELECT slots FROM needs WHERE conversation_id = $1', [c.id]);
    r = await c.say('what will the plumber do and what is not included?');
    const asked = await row('SELECT slots FROM needs WHERE conversation_id = $1', [c.id]);
    check('a question while booking is answered, and changes nothing in the booking', r.ai.at(-1)?.ai_outcome !== 'service' && JSON.stringify(asked.slots) === JSON.stringify(before.slots), { before, asked, reply: r.ai.at(-1)?.body });
    check('describing a problem opens no card, but booking is one tap away', r.ai.at(-1)?.ai_outcome !== 'service' && r.ai.at(-1)?.ai_payload.suggestions?.some((x) => x.kind === 'card'), r.ai.at(-1));
    r = await c.say('Book now', { action: 'card' });
    const m = r.ai.at(-1);
    check('"Book now" opens the card, filled in', m?.ai_outcome === 'service' && /flush/i.test(JSON.stringify(m.ai_payload.card)), m);
    check('nothing internal is sent to the resident', m && !('handover' in m.ai_payload) && !('trace' in m.ai_payload) && !('flow_state' in m.ai_payload), Object.keys(m?.ai_payload || {}));
    check('the card carries its button', m?.ai_payload.confirm_label === 'Confirm booking', m?.ai_payload.confirm_label);
    const made = await confirm(priya, m);
    check('the resident can confirm it', made.request?.id, made);
    const need = await row('SELECT * FROM needs WHERE conversation_id = $1', [c.id]);
    check('the need is finished and linked to the request', need?.stage === 'confirmed' && need.request_id === made.request?.id, need);
    const again = await confirm(priya, m);
    check('the same card cannot be confirmed twice', again.status === 400, again);
    const detail = await priya('GET', `/resident/requests/${made.request?.id}`);
    check('what was only asked is not on the request', !/not included|what will/i.test(JSON.stringify(detail.request?.card_data || {}) + (detail.request?.ai_brief || '')), detail.request);
    const q = await assistant('GET', '/assistant/queue');
    check('the Assistant sees it', JSON.stringify(q).includes(made.request?.code || '-'), q);
    const turns = await db.query('SELECT * FROM ai_turns WHERE conversation_id = $1', [c.id]);
    check('every decision is logged with its reason', turns.rows.length && turns.rows.every((t) => t.step && t.step_reason), turns.rows);
    const tl = await admin('GET', `/admin/ai-logs/need/${need.id}`);
    check('the admin sees the life of the need', tl.need?.stage === 'confirmed' && tl.turns?.length >= 1, tl);

    // The same chat goes on: the booking is over
    r = await c.say('what does a maid do and not do?');
    check('a question after booking is about the new thing, and opens no card', !r.ai.some((x) => ['service', 'custom'].includes(x.ai_outcome)) && !/flush/i.test(r.ai.at(-1)?.body), r.ai.at(-1));
    await c.say('Plumber', { pc: 'PC005' });
    r = await c.say('Book now', { action: 'card' });
    const fresh = r.ai.at(-1);
    check('a second plumber starts with an empty card', fresh?.ai_outcome === 'service' && !/flush/i.test(JSON.stringify(fresh.ai_payload.card)) && !fresh.ai_payload.card.preferred_date, fresh?.ai_payload.card);
  }

  console.log('\nOne card for each kind of fulfilment');
  {
    const card = async (pc) => {
      const c = await newChat(priya);
      await c.say('I need this', { pc });
      return (await c.say('Book now', { action: 'card' })).ai.at(-1);
    };
    const [maid, plumber, decorator] = await Promise.all(['PC001', 'PC005', 'PC081'].map(card));
    check('a home visit has a day and a time, for every category', [maid, plumber].every((m) => field(m, 'preferred_date')?.required && field(m, 'time_window')?.required), [maid, plumber].map((m) => m?.ai_payload.fields));
    check('a provider found on request needs the day only', field(decorator, 'preferred_date')?.required && !field(decorator, 'time_window')?.required, decorator?.ai_payload.fields);
    const { shops } = await priya('GET', '/resident/shops');
    const stores = await Promise.all(shops.map((s) => priya('GET', `/resident/shops/${s.id}`)));
    check('every store has a cart and how to pay, and never asks for a day or a time', stores.length && stores.every((s) => s.items.length && s.fields.find((f) => f.key === 'payment')?.required && !s.fields.some((f) => f.required && !['items', 'payment'].includes(f.key)) && !s.fields.some((f) => f.key === 'time_window')), stores.map((s) => [s.shop.name, s.fields]));
    const order = await Promise.all(stores.map((s) => priya('POST', '/resident/requests', { type: 'booking', categoryId: s.categoryId, providerId: s.shop.id, cart: [{ id: s.items[0].id, qty: 2 }], cardData: { payment: 'Cash on delivery' } })));
    check('and an order goes straight to its shop', order.every((o) => o.request?.status === 'assigned'), order);
    const places = (await (await newChat(priya)).say('Where can I get a key made?', { pc: 'PC009' })).ai.at(-1);
    check('self-serve lists places, with no card', places?.ai_outcome === 'self_service' && places.ai_payload.places?.length && !places.ai_payload.fields?.length, places);
    const late = await confirm(arjun, plumber, { messageId: undefined, cardData: { problem: 'x', time_window: 'Morning (8 am–12 pm)' } });
    check('a time without a day is refused', late.status === 400 && /day/i.test(late.error), late);
    const odd = await confirm(arjun, plumber, { messageId: undefined, cardData: { problem: 'x', preferred_date: todayIST(1), time_window: 'As soon as possible' } });
    check('and so is a time that day does not have', odd.status === 400 && /time/i.test(odd.error), odd);
  }

  console.log('\nWhat is necessary is asked for, and cannot be skipped');
  {
    let c = await newChat(arjun);
    let r = await c.say('Book me a plumber');
    if (r.ai.at(-1)?.ai_payload.phase === 'route') r = await c.say('Plumber', { pc: 'PC005' });
    let m = r.ai.at(-1);
    check('asking to book in words opens the card, and says what is needed', m?.ai_outcome === 'service' && m.ai_payload.missing?.includes('problem') && /problem/i.test(m.body), m);
    const no = await confirm(arjun, m);
    check('the booking is refused without it', no.status === 400 && /problem/i.test(no.error), no);
    const picked = { category_id: m.ai_payload.category_id, need: m.ai_payload.need.id, message: m.id, card: { preferred_date: '2031-01-06', notes: 'Ring twice' } };
    r = await c.say("I'm still not clear about my problem", { draft: picked });
    const unsure = await row('SELECT slots FROM needs WHERE conversation_id = $1', [c.id]);
    check('"not clear about my problem" gets help, and is not put down as the problem', r.ai.at(-1)?.ai_outcome === 'follow_up' && r.ai.at(-1).ai_payload.decision?.reason === 'working_it_out' && !unsure.slots.problem, { slots: unsure.slots, reply: r.ai.at(-1)?.body });
    check('with a way back to the booking', r.ai.at(-1)?.ai_payload.suggestions?.some((x) => x.kind === 'card'), r.ai.at(-1)?.ai_payload.suggestions);
    const kept = (await arjun('GET', `/resident/conversation?id=${c.id}`)).messages.find((x) => x.id === m.id);
    check('what was picked on the card is still on it when it is opened again', kept?.ai_payload.card.preferred_date === '2031-01-06' && kept.ai_payload.card.notes === 'Ring twice', kept?.ai_payload.card);
    r = await c.say('the kitchen tap is leaking', { draft: { category_id: m.ai_payload.category_id, card: { ...m.ai_payload.card, notes: 'x', preferred_date: '2031-01-05', time_window: 'Morning (8 am–12 pm)' } } });
    m = r.ai.at(-1);
    check('typed in the chat, it lands on the card', m?.ai_outcome === 'service' && /tap/i.test(m.ai_payload.card.problem || '') && !m.ai_payload.missing.length, m);
    check('and what was picked on the card stays', m?.ai_payload.card?.preferred_date === '2031-01-05', m?.ai_payload.card);
    const sent = await confirm(arjun, m);
    check('now it can be booked', sent.request?.id, sent);
    const done = sent.message?.request;
    check('the chat confirms it: what, when, and where to track it', sent.message?.sender === 'system' && done?.id === sent.request?.id && done.code && done.behaviour === 'live_booking' && done.can_change && done.details.some((d) => /tap/i.test(d.value)) && done.details.some((d) => d.key === 'time_window'), sent.message);
    const reloaded = (await arjun('GET', `/resident/conversation?id=${c.id}`)).messages.at(-1);
    check('and still does when the chat is opened again', reloaded?.request?.id === sent.request?.id, reloaded);
    if (!offline) {
      r = await c.say('where is my plumber?');
      check('asking about it leads to tracking it', r.ai.at(-1)?.ai_payload.action?.to === `/resident/requests/${sent.request?.id}`, r.ai.at(-1));
    }

    // The maid's card has four necessary details
    c = await newChat(arjun);
    await c.say('I need a maid');
    r = await c.say('A few hours', { pc: 'PC001' });
    m = r.ai.at(-1);
    check('everything necessary is asked for in one message, with no card', m?.ai_outcome === 'follow_up' && /task|should they do|need done/i.test(m.body) && /hours/i.test(m.body) && /day/i.test(m.body) && /time/i.test(m.body), m);
    r = await c.say('Book now', { action: 'card' });
    m = r.ai.at(-1);
    check('"need a maid" is not a task, and no day or time is made up', m?.ai_outcome === 'service' && !m.ai_payload.card.tasks && !m.ai_payload.card.preferred_date && !m.ai_payload.card.time_window && m.ai_payload.missing.length === 4, m?.ai_payload);
    check('the card on screen knows the same', ['tasks', 'hours_needed', 'preferred_date', 'time_window'].every((k) => field(m, k)?.required), m?.ai_payload.fields);
    const half = await confirm(arjun, m, { cardData: { tasks: ['Sweeping'], preferred_date: '2031-01-05' } });
    check('the server refuses a card with one of them empty', half.status === 400 && /hours/i.test(half.error) && !/should they do/i.test(half.error), half);
    r = await c.say('sweeping and mopping for 2 hours tomorrow morning');
    m = r.ai.at(-1);
    check('one answer fills them all in', m?.ai_outcome === 'service' && !m.ai_payload.missing.length && /sweeping/i.test(String(m.ai_payload.card.tasks)), m?.ai_payload);
  }

  console.log('\nShopping, an emergency, and a person');
  {
    const c = await newChat(priya);
    const r = await c.say('2 litres milk and a loaf of bread');
    const cart = r.ai.find((m) => m.ai_outcome === 'cart');
    check('a list becomes a cart or an order', cart || r.ai.some((m) => ['service', 'follow_up'].includes(m.ai_outcome)), r.ai);
    const e = await (await newChat(priya)).say('there is a gas leak in my kitchen');
    check('an emergency shows the numbers and alerts the Assistant', e.ai.some((m) => m.ai_outcome === 'emergency' && m.ai_payload.emergency?.numbers?.length && m.request_id), e.ai);
    const p = await (await newChat(arjun)).say('I want to talk to a person');
    check('asking for a person leads to a request for a call', p.ai.at(-1)?.ai_outcome === 'custom', p.ai);
    const made = await arjun('POST', '/resident/requests', { type: 'custom', cardData: p.ai.at(-1)?.ai_payload.card, messageId: p.ai.at(-1)?.id });
    check('which can be sent', made.request?.id, made);
  }

  console.log('\nThe admin changes how the chat works');
  {
    const { mechanisms } = await admin('GET', '/admin/mechanisms');
    const live = mechanisms.find((m) => m.behaviour === 'live_booking');
    const put = (over) => admin('PUT', `/admin/mechanisms/${live.code}`, { ...live, conversation_rules: '', card: null, max_questions: 2, card_lead_in: '', confirm_label: '', now_label: '', soft_offer: '', supply_check: 'none', handover_template: '', ...over });
    const none = await put({ card: STANDARD_CARDS.live_booking, confirm_label: 'Confirm booking' });
    check('saving the defaults stores nothing of its own', none.mechanism?.card === null && none.mechanism.confirm_label === '' && none.mechanism.max_questions === null, none);
    const bad = await put({ max_questions: 9 });
    check('a wrong number of questions is refused', bad.status === 400, bad);
    await put({ max_questions: 0, confirm_label: 'Send my plumber' });
    const c = await newChat(arjun);
    const quiet = await c.say('Plumber', { pc: 'PC005' });
    check('no questions allowed: it only offers', quiet.ai.at(-1)?.ai_payload.phase === 'offer', quiet.ai.at(-1));
    const r = await c.say('Book now', { action: 'card' });
    check('and the card has the new button', r.ai.at(-1)?.ai_outcome === 'service' && r.ai.at(-1).ai_payload.confirm_label === 'Send my plumber', r.ai.at(-1));
    await put({ card: STANDARD_CARDS.live_booking.map((f) => (f.key === 'time_window' ? { ...f, level: 'off' } : f)) });
    const c2 = await newChat(arjun);
    await c2.say('Plumber', { pc: 'PC005' });
    const noTime = (await c2.say('Book now', { action: 'card' })).ai.at(-1);
    check('a change to the standard card reaches every category of that kind', noTime?.ai_outcome === 'service' && !field(noTime, 'time_window') && field(noTime, 'preferred_date'), noTime?.ai_payload.fields);
    await put({});

    const { categories } = await admin('GET', '/admin/categories');
    const plumber = categories.find((c) => c.code === 'PC005');
    const body = { ...plumber, subcategories: plumber.subcategories.filter((s) => s.active !== false).map((s) => s.name) };
    const put2 = (card, over = {}) => admin('PUT', `/admin/categories/${plumber.id}`, { ...body, card, ...over });
    const own = plumber.card.find((f) => f.type);
    await put2([{ ...own, level: 'optional' }, { key: 'time_window', level: 'optional' }, { key: 'preferred_date', label: 'Visit on', level: 'nonsense' }, { key: 'notes' }], { info_answers: 'Do you bring parts? — Common ones, yes.' });
    const now = await row('SELECT card, info_answers FROM categories WHERE id = $1', [plumber.id]);
    check('a provider category keeps only its own details and what it changes', now.card.length === 3 && now.card[1].level === 'optional' && now.card[2].label === 'Visit on' && !now.card[2].level && now.info_answers, now);
    const o = await newChat(arjun);
    await o.say('Plumber', { pc: 'PC005' });
    const changed = (await o.say('Book now', { action: 'card' })).ai.at(-1);
    check('and the resident gets that card', !field(changed, 'problem')?.required && !field(changed, 'time_window')?.required && field(changed, 'preferred_date')?.label === 'Visit on' && changed.ai_payload.missing.join() === 'preferred_date', changed?.ai_payload);
    const twice = await put2([own, own]);
    check('two details with the same key are refused', twice.status === 400, twice);
    await put2(plumber.card);

    const { qcs } = await admin('GET', '/admin/query-categories');
    const area = qcs.find((q) => q.code === 'QC02');
    const wrong = await admin('PUT', '/admin/query-categories/QC02', { ...area, name: 'Changed', disambiguation: 'Which? | Tap = PC005 | Other' });
    const after = await row(`SELECT name FROM query_categories WHERE code = 'QC02'`);
    check('a "which one?" line that cannot be read is refused, and nothing is saved', wrong.status === 400 && after.name === area.name, wrong);
    const right = await admin('PUT', '/admin/query-categories/QC02', { ...area, safety: 'Switch off the mains first.' });
    check('an area saves', right.qc?.safety === 'Switch off the mains first.', right);

    const test = await admin('POST', '/admin/ai-context/test', { text: 'Plumber', history: [] });
    check('the test chat shows its decision', test.result?.decision?.step, test);
    const [all, booking, esc, tests] = await Promise.all(['', '?path=booking', '?step=escalate', '?tests=1'].map((s) => admin('GET', `/admin/ai-logs${s}`)));
    check('the log can be filtered', all.logs.length > booking.logs.length && booking.logs.every((l) => l.turns.some((t) => t.path === 'booking')) && esc.logs.length >= 1, { all: all.logs.length, booking: booking.logs.length, esc: esc.logs.length });
    check('tests are kept apart from residents', all.logs.every((l) => !l.is_test) && tests.logs.length && tests.logs.every((l) => l.is_test));
  }
} catch (err) {
  failed.push(err.message);
  console.error(err);
} finally {
  server?.kill();
  await db.end().catch(() => {});
  if (keep) console.log(`\nThe database is still there: ${name}`);
  else {
    const root = new URL(config.databaseUrl);
    root.pathname = '/postgres';
    const c = new pg.Client({ connectionString: root.toString() });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await c.end();
  }
}
console.log(`\n${failed.length ? `✗ ${failed.length} of ${passed + failed.length} checks failed` : `✓ All ${passed} checks passed`}${offline ? ' (without the AI)' : ''}`);
process.exit(failed.length ? 1 : 0);

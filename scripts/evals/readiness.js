// E2: the booking decision (ask, offer, open the card), for every provider category and every combination of known details.
// No AI: the rules are written out again here in the plainest way, and both must agree every time.
import { db } from './run.js';
import { loadCatalog, cardOf, mechanismOf, customMechanism } from '../../server/ai/knowledge.js';
import { hasCard, policyFor, decide, LEVELS } from '../../server/lib/cards.js';

export async function evalReadiness() {
  const catalog = await loadCatalog();
  const fails = [];
  let cases = 0;
  const check = (pc, ok, what) => { cases++; if (!ok) fails.push(`${pc.code} ${pc.name}: ${what}`); };
  for (const pc of catalog.pcs) {
    for (const mech of new Set([mechanismOf(catalog, pc), customMechanism(catalog)])) {
      const card = cardOf(catalog, pc, mech);
      if (!hasCard(mech.behaviour)) { check(pc, !card.length, 'a card where nothing is booked'); continue; }
      const { max_questions: max } = policyFor(mech);
      const need = card.filter((f) => f.level === 'necessary').map((f) => f.key);
      const has = (k) => card.some((f) => f.key === k);
      check(pc, card.every((f) => LEVELS[f.level] && f.type && f.label), 'a detail has no level, type or label');
      check(pc, need.length > 0, 'nothing is necessary: whoever does it would come unprepared');
      check(pc, need.length <= 6, `${need.length} necessary details (${need.join(', ')}): too many to ask for in one message`);
      check(pc, mech.behaviour !== 'shop_delivery' || !has('time_window'), 'a delivery asks for a time');
      check(pc, !has('time_window') || has('preferred_date'), 'a time without a day');
      for (let bits = 0; bits < 2 ** need.length; bits++) {
        const slots = Object.fromEntries(need.filter((_, i) => bits & (1 << i)).map((k) => [k, 'known']));
        const open = need.filter((k) => !slots[k]);
        for (let total = 0; total <= max; total++) {
          for (const goAhead of [false, true]) {
            const d = decide({ card, slots, asked: { total, fields: {} }, max, goAhead });
            const want = goAhead ? 'open_card' : !open.length || total >= max ? 'offer' : 'ask_details';
            check(pc, d.step === want, `${JSON.stringify(slots)} after ${total} questions${goAhead ? ', told to go ahead' : ''}: ${d.step} instead of ${want}`);
            check(pc, d.missing.map((m) => m.key).join() === open.join(), 'the missing details are not all named');
          }
        }
        if (open.length) {
          const twice = Object.fromEntries(open.map((k) => [k, 2]));
          check(pc, decide({ card, slots, asked: { total: 1, fields: twice }, max: 4 }).step === 'offer', 'asks a third time for something asked twice');
        }
      }
    }
  }
  return { cases, passed: cases - fails.length, fails: [...new Set(fails)] };
}

if (import.meta.main) {
  const r = await evalReadiness();
  console.log(`${r.passed}/${r.cases}`); for (const f of r.fails) console.log(' ✗', f);
  await db.pool.end();
}

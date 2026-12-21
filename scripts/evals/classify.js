// E1: single messages. Is the area right, is the right provider among the first two, and is "asking" told apart from
// "wants it done"? Every example phrase of every provider category, the price questions, and the messages people really send.
import { KNOW, TRICKY, ALSO_RIGHT } from './cases.js';
import { router, society, each, db, pct } from './run.js';

/** The example phrases of each provider category, as the admin wrote them (without the signal words and photo notes). */
async function phrases() {
  const pcs = await db.many(`SELECT c.code, c.qc_code, c.example_phrases FROM categories c JOIN fulfilment_mechanisms m ON m.code = c.mechanism WHERE c.active AND m.behaviour <> 'emergency' ORDER BY c.code`);
  return pcs.flatMap((pc) => String(pc.example_phrases).split('\n').map((l) => l.replace(/^\s*['"“]|['"”]\s*(,\s*photo.*)?$/gi, '').replace(/,\s*photo of.*$/i, '').trim())
    .filter((l) => l && !/^signal words:|^photo of|\[photo/i.test(l)).map((text) => ({ text, qc: pc.qc_code, pcs: [pc.code], intent: null, set: 'phrases' })));
}

export async function evalClassify({ offline = false } = {}) {
  const cases = [
    ...(await phrases()),
    ...KNOW.map(([text, qc, pcs, intents]) => ({ text, qc, pcs, intent: intents || ['know'], set: 'know' })),
    ...TRICKY.map(([text, qc, pcs, intent]) => ({ text, qc, pcs, intent: intent ? [intent] : null, set: 'tricky' })),
  ];
  const qcOf = new Map((await db.many('SELECT code, qc_code FROM categories')).map((c) => [c.code, c.qc_code]));
  const r = await each(cases, async (c) => {
    const out = await router.previewRoute({ societyId: society.id, text: c.text, offline });
    const got = (out.top || []).slice(0, 2);
    // Messages that fit two areas equally ("cake for a party") count as right in either
    const areas = new Set([c.qc, ...(c.pcs || []).map((p) => qcOf.get(p))]);
    const also = ALSO_RIGHT[c.text] || [];
    const alsoOk = also.some((a) => got.includes(a) || a === out.kind || (a === 'several' && out.plan?.length > 1) || (a === 'no_fit' && out.status === 'gap'));
    return { ...c, kind: out.kind, got, gotQc: out.qc, gotIntent: out.intent, status: out.status, ms: out.ms,
      area: alsoOk || areas.has(out.qc) || (!c.pcs && areas.has(qcOf.get(got[0]))), provider: alsoOk || !c.pcs || c.pcs.some((p) => got.includes(p) || (out.plan || []).includes(p)), intentOk: !c.intent || c.intent.includes(out.intent), error: out.errors?.[0] };
  }, Number(process.env.EVAL_PARALLEL) || 16);
  const rate = (f, list = r) => pct(list.filter(f).length, list.length);
  const withIntent = r.filter((x) => x.intent);
  return { cases: r.length, area: rate((x) => x.area), provider: rate((x) => x.provider), intent: rate((x) => x.intentOk, withIntent),
    asked: rate((x) => x.status === 'asked'), ms: r.map((x) => x.ms).filter(Boolean), fails: r.filter((x) => !x.area || !x.provider || !x.intentOk) };
}

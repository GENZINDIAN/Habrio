// Provider categories: who does the work. Each sits in a query category (broad area) and is fulfilled by one
// fulfilment mechanism; it has its own services, rules, AI guidance, pricing and booking card.
import { useEffect, useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, CardForm } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';
import { Knowledge, knowledgeForm, knowledgeOut } from './Knowledge.jsx';
import { CardFieldsEditor, fieldsIn, fieldsOut } from './CardFields.jsx';

const TRACKS = { shop: 'Delivery shops', service: 'Services', both: 'Services + shop' };

export default function Categories() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => Promise.all([client.get('/admin/categories'), client.get('/admin/query-categories'), client.get('/admin/mechanisms')])
    .then(([c, q, m]) => ({ categories: c.categories, qcs: q.qcs, mechanisms: m.mechanisms })));
  const [selected, setSelected] = useState(() => Number(new URLSearchParams(window.location.search).get('id')) || null);
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const cats = data.categories;
  const current = selected === 'new'
    ? { track: 'service', name: '', icon: '🧰', description: '', example_phrases: '', sla_minutes: 120, card_schema: [], subcategories: [], active: true, sort_order: cats.length,
      qc_code: '', mechanism: 'live_booking' }
    : cats.find((c) => c.id === selected);
  const qcName = new Map(data.qcs.map((q) => [q.code, `${q.icon} ${q.name}`]));
  const groups = new Map();
  for (const c of cats) {
    const key = c.qc_code || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const mechName = new Map(data.mechanisms.map((m) => [m.code, m.name]));
  return (
    <div>
      <div className="page-head">
        <h1>Provider categories & booking cards</h1>
        <button className="btn primary" onClick={() => setSelected('new')}>+ New provider category</button>
      </div>
      <p className="muted small">A provider category is who does the work. It sits in a query category (the broad area, see Query categories) and is fulfilled by one fulfilment mechanism (see Fulfilment mechanisms). Switch it on or off per society in Societies.</p>
      <label className="field" style={{ maxWidth: 520 }}><span>Provider category</span>
        <select value={selected ?? ''} onChange={(e) => setSelected(e.target.value === 'new' ? 'new' : Number(e.target.value) || null)}>
          <option value="">Choose a provider category to edit…</option>
          {selected === 'new' && <option value="new">New provider category</option>}
          {[...groups.entries()].sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b))).map(([qc, list]) => (
            <optgroup key={qc} label={qc ? qcName.get(qc) || qc : 'No query category'}>
              {list.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name} · {mechName.get(c.mechanism) || 'no mechanism'} · {c.provider_count} providers{c.active ? '' : ' (off)'}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {current && <div className="split-main"><CategoryEditor key={selected} initial={current} qcs={data.qcs} mechanisms={data.mechanisms} onSaved={(id) => { reload(true); setSelected(id); }} /></div>}
    </div>
  );
}

function CategoryEditor({ initial, qcs, mechanisms, onSaved }) {
  const { client } = useSession();
  const [form, setForm] = useState(() => ({
    ...initial,
    ...knowledgeForm(initial),
    qc_code: initial.qc_code || '',
    mechanism: initial.mechanism || '',
    subKnow: Object.fromEntries((initial.subcategories || []).map((s) => [s.name, knowledgeForm(s)])),
    subText: (initial.subcategories || []).filter((s) => s.active !== false).map((s) => s.name).join('\n'),
    card_schema: fieldsIn(initial.card_schema),
  }));
  const [preview, setPreview] = useState({});
  const [busy, run] = useAction();
  const [subName, setSubName] = useState('');
  useEffect(() => setPreview({}), [form.card_schema]);

  const mech = mechanisms.find((m) => m.code === form.mechanism);
  const subs = form.subText.split('\n').map((s) => s.trim()).filter(Boolean);
  const own = fieldsOut(form.card_schema);
  // What the resident sees: the category's own fields, plus any field its mechanism requires that the card lacks
  const fromMech = (mech?.required_fields || []).filter((f) => !own.some((o) => o.key === f.key));
  const previewSchema = [...own, ...fromMech].map((f) => (f.type === 'choice' && f.options?.includes('$subcategories') ? { ...f, options: f.options.flatMap((o) => (o === '$subcategories' ? subs : [o])) } : f));

  const save = async () => {
    const body = {
      ...form, ...knowledgeOut(form), card_schema: own, subcategories: subs,
      sub_config: subs.filter((n) => form.subKnow[n]).map((n) => ({ name: n, ...knowledgeOut(form.subKnow[n]) })),
    };
    const r = await run(() => (form.id ? client.put(`/admin/categories/${form.id}`, body) : client.post('/admin/categories', body)), 'Provider category saved');
    if (r) onSaved(r.category.id);
  };

  return (
    <div>
      <div className="row">
        <Input form={form} setForm={setForm} k="icon" label="Icon" style={{ maxWidth: 70 }} />
        <Input form={form} setForm={setForm} k="name" label="Name" />
        <label className="field"><span>Track</span><select value={form.track} onChange={(e) => setForm({ ...form, track: e.target.value })}>{Object.entries(TRACKS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <Input form={form} setForm={setForm} k="sla_minutes" label="Response SLA (min)" type="number" />
      </div>

      <h3>Where it sits and how it is fulfilled</h3>
      <div className="row">
        <label className="field"><span>Query category (broad area)</span>
          <select value={form.qc_code} onChange={(e) => setForm({ ...form, qc_code: e.target.value })}>
            <option value="">None</option>
            {qcs.map((q) => <option key={q.code} value={q.code}>{q.icon} {q.name}{q.active ? '' : ' (off)'}</option>)}
          </select>
        </label>
        <label className="field"><span>Fulfilment mechanism</span>
          <select value={form.mechanism} onChange={(e) => setForm({ ...form, mechanism: e.target.value })}>
            <option value="">None (handled as a custom request)</option>
            {mechanisms.map((m) => <option key={m.code} value={m.code}>{m.name}{m.active ? '' : ' (off)'}</option>)}
          </select>
        </label>
      </div>
      {mech && <p className="muted small">{mech.description}{mech.fee ? ` Fee: ₹${Number(mech.fee)}.` : ''}</p>}
      <Check form={form} setForm={setForm} k="active" label="Active (offered by Habrio)" />

      <h3>What it covers</h3>
      <Input form={form} setForm={setForm} k="description" label="Description (residents and the AI see this)" type="textarea" rows={2} />
      <div className="row">
        <Input form={form} setForm={setForm} k="services" label="Services included (the AI reads this to recognise and explain it)" type="textarea" rows={3} />
        <Input form={form} setForm={setForm} k="exclusions" label="Not included / boundaries" type="textarea" rows={3} />
      </div>
      <div className="row">
        <Input form={form} setForm={setForm} k="example_phrases" label="How residents ask for it (one per line; a line starting “Signal words:” lists keywords)" type="textarea" rows={5} />
        <label className="field"><span>Services offered (one per line; each can have its own price and guidance below)</span><textarea rows={5} value={form.subText} onChange={(e) => setForm({ ...form, subText: e.target.value })} /></label>
      </div>
      <div className="row">
        <Input form={form} setForm={setForm} k="rate_rules" label="Habrio rules and rate card (for the AI)" type="textarea" rows={3} />
        <Input form={form} setForm={setForm} k="clarifying" label="Questions the AI may ask once this provider is chosen (only if still unknown)" type="textarea" rows={3} />
      </div>
      <div className="row">
        <Input form={form} setForm={setForm} k="fallback_message" label="If it cannot be done (shown or paraphrased to the resident)" type="textarea" rows={2} />
        <Input form={form} setForm={setForm} k="timing_modes" label="Timing (e.g. Instant; Scheduled). “Instant” pre-fills today, as soon as possible" />
      </div>

      <h3>AI guidance, pricing and question ideas</h3>
      <p className="muted small">For the whole provider category. A service below can add its own guidance, price and question ideas.</p>
      <Knowledge value={form} onChange={(v) => setForm({ ...form, ...v })} />
      <h3>For one service</h3>
      <select value={subName} onChange={(e) => setSubName(e.target.value)}>
        <option value="">Choose a service…</option>
        {subs.map((n) => <option key={n} value={n}>{n}{form.subKnow[n]?.flow.length ? ` (${form.subKnow[n].flow.length} questions)` : ''}</option>)}
      </select>
      {subs.includes(subName) && (
        <Knowledge key={subName} value={form.subKnow[subName] || knowledgeForm({})}
          onChange={(v) => setForm({ ...form, subKnow: { ...form.subKnow, [subName]: v } })} />
      )}

      <h3>Booking card</h3>
      <p className="muted small">The fields of the booking. The AI fills them from the chat and asks only for required details that are still unknown; the resident then only checks the card. For a choice field, put <code>$subcategories</code> as an option to list the services above.</p>
      <div className="two-col">
        <div>
          <CardFieldsEditor value={form.card_schema} onChange={(card_schema) => setForm({ ...form, card_schema })} />
          {fromMech.length > 0 && <p className="muted small">Added by the mechanism “{mech.name}”: {fromMech.map((f) => f.label).join(', ')}. Add a field with the same key here to change it for this category.</p>}
        </div>
        <div className="preview">
          <div className="muted small">Preview (what the resident sees)</div>
          <div className="outcome-card"><div className="oc-head"><b>{form.icon} {form.name}</b></div><CardForm schema={previewSchema} value={preview} onChange={setPreview} /></div>
        </div>
      </div>
      <button className="btn primary" disabled={busy} onClick={save}>Save provider category</button>
    </div>
  );
}

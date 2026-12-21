// Provider categories: who does the work. Each sits in a query category (broad area) and is fulfilled by one
// fulfilment mechanism; it has its own services, rules, AI guidance, pricing and booking card.
import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';
import { Knowledge, knowledgeForm } from './Knowledge.jsx';
import { CardFieldsEditor, StandardChanges, fieldsIn, fieldsOut } from './CardFields.jsx';
import { CardPreview } from '../shared/card.jsx';
import { cardFor, hasCard, nameOf, policyFor, standardCard } from '../../../server/lib/cards.js';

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
    ? { track: 'service', name: '', icon: '🧰', description: '', example_phrases: '', sla_minutes: 120, card: [], subcategories: [], active: true, sort_order: cats.length,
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
    info_answers: initial.info_answers || '',
    fallback_message: initial.fallback_message || '',
    // Whole details are the category's own; the rest only change a standard one
    own: fieldsIn((initial.card || []).filter((f) => f.type)),
    changes: (initial.card || []).filter((f) => !f.type),
  }));
  const [busy, run] = useAction();
  const [subName, setSubName] = useState('');

  const mech = mechanisms.find((m) => m.code === form.mechanism);
  const subs = form.subText.split('\n').map((s) => s.trim()).filter(Boolean);
  const card = [...form.changes, ...fieldsOut(form.own)];

  const save = async () => {
    const { own, changes, subKnow, subText, ...rest } = form;
    const body = { ...rest, card, subcategories: subs, sub_config: subs.filter((n) => subKnow[n]).map((n) => ({ name: n, ...subKnow[n] })) };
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
            {qcs.map((q) => <option key={q.code} value={q.code}>{q.icon} {q.name}</option>)}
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
      <Input form={form} setForm={setForm} k="rate_rules" label="Habrio rules and rate card (for the AI)" type="textarea" rows={3} />
      <div className="row">
        <Input form={form} setForm={setForm} k="fallback_message" label="If nobody is free or it cannot be done (what to suggest instead)" type="textarea" rows={2} />
        <Input form={form} setForm={setForm} k="timing_modes" label="Timing, as the AI may tell it (e.g. Instant; Scheduled)" />
      </div>

      <Input form={form} setForm={setForm} k="info_answers" label="Answers to common questions, one per line, as “Question? — answer”. The chat answers only from this and the facts above" type="textarea" rows={4} />

      <h3>AI guidance and pricing</h3>
      <p className="muted small">For the whole provider category. A service below can add its own.</p>
      <Knowledge value={form} onChange={(v) => setForm({ ...form, ...v })} />
      <h3>For one service</h3>
      <select value={subName} onChange={(e) => setSubName(e.target.value)}>
        <option value="">Choose a service…</option>
        {subs.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
      {subs.includes(subName) && (
        <Knowledge key={subName} value={form.subKnow[subName] || knowledgeForm({})}
          onChange={(v) => setForm({ ...form, subKnow: { ...form.subKnow, [subName]: v } })} />
      )}

      <CategoryCard form={form} setForm={setForm} card={card} mech={mech} custom={mechanisms.find((m) => m.behaviour === 'custom_request')} />
      <button className="btn primary" disabled={busy} onClick={save}>Save provider category</button>
    </div>
  );
}

/** Its booking card: the standard card of its mechanism, the changes to it, and the details of its own job. */
function CategoryCard({ form, setForm, card, mech, custom }) {
  const places = mech && !hasCard(mech.behaviour);
  // Nothing to book at a place nearby; the card is for when a Habrio Assistant does it instead
  const by = (places ? custom : mech) || custom || { behaviour: 'custom_request', name: 'Custom request' };
  const fields = cardFor({ card, services: form.services }, by, mech || by);
  const necessary = fields.filter((f) => f.level === 'necessary');
  if (mech?.behaviour === 'emergency') return <><h3>Booking card</h3><p className="muted small">None: the resident sees the numbers to call at once.</p></>;
  return (
    <>
      <h3>Booking card</h3>
      <p className="muted small">{places
        ? `“${mech.name}” has no booking card: the resident sees the list of places. The card here is only used when they ask a Habrio Assistant to do it instead.`
        : <>It starts from the standard card of <b>{by.name}</b>. Add what matters for this job, and change the standard details where this category differs. A <b>Necessary</b> detail is asked in the chat, and the booking cannot be confirmed without it.</>}</p>
      <p className="small level-sum">{necessary.length
        ? <>Asked in the chat: <b>{necessary.map(nameOf).join(', ')}</b>.</>
        : 'Nothing is necessary, so Habrio asks for nothing and just offers to book.'}</p>
      <div className="two-col">
        <div>
          <h4>Details of this job</h4>
          <CardFieldsEditor value={form.own} onChange={(own) => setForm({ ...form, own })} />
          {!places && (
            <>
              <h4>Standard details (from {by.name})</h4>
              <StandardChanges standard={standardCard(by)} changes={form.changes} onChange={(changes) => setForm({ ...form, changes })} />
            </>
          )}
        </div>
        <div className="preview">
          <div className="muted small">What the resident sees</div>
          <CardPreview fields={fields} icon={form.icon} title={form.name} sub={by.name} button={policyFor(by).confirm_label} />
        </div>
      </div>
    </>
  );
}

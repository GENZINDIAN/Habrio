// Query categories: the broad areas of household life (Repairs, Maid & Cook, Events…). There is no on/off:
// every message is welcome, and the AI places it in an area when it can. Each area tells the AI how
// conversations in it usually go and how to tell its provider categories apart, and what to say about needs
// Habrio does not cover: coming soon (suggest what to do meanwhile) or not offered (suggest where to go instead).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction } from '../shared/ui.jsx';
import { Input } from './common.jsx';

const lines = (v) => String(v || '').split('\n').map((l) => l.trim()).filter(Boolean);

export default function QueryCategories() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/query-categories'));
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const needle = q.trim().toLowerCase();
  const rows = data.qcs.map((qc) => ({ qc, pcs: data.pcs.filter((p) => p.qc_code === qc.code) }))
    .filter(({ qc, pcs }) => !needle || `${qc.name} ${qc.covers} ${qc.ai_context} ${qc.coming_soon} ${qc.not_offered} ${pcs.map((p) => p.name).join(' ')}`.toLowerCase().includes(needle));
  const orphans = data.pcs.filter((p) => !p.qc_code);
  return (
    <div>
      <div className="page-head">
        <h1>Query categories</h1>
        <div className="row">
          <input placeholder="Search, e.g. maid" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
          <button className="btn primary" onClick={() => setEditing({ name: '', icon: '🧰', covers: '', ai_context: '', coming_soon: '', not_offered: '', disambiguation: '', safety: '', info_faq: '', sort_order: data.qcs.length })}>+ New query category</button>
        </div>
      </div>
      <p className="muted small">
        The broad areas the AI recognises first. Every message is welcome: when a need fits an area, the area's guidance helps the AI find the right
        provider category in a natural conversation. When no provider category does it, the AI offers a custom request if a Habrio Assistant could
        do it, says it is coming soon, or says Habrio does not offer it and suggests where to go instead. Change a provider category's area or
        mechanism in Provider categories.
      </p>
      {editing && <QcEditor key={editing.code || 'new'} initial={editing} codes={data.pcs.filter((p) => p.qc_code && p.qc_code === editing.code)} onDone={() => { setEditing(null); reload(true); }} />}
      {rows.map(({ qc, pcs }) => (
        <section key={qc.code} className="panel pad" style={{ marginBottom: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{qc.icon} {qc.name} <span className="muted small">· {qc.code} · {pcs.length} provider categories</span></b>
            <button className="btn ghost small" onClick={() => setEditing(qc)}>Edit</button>
          </div>
          {qc.covers && <div className="muted small">{qc.covers}</div>}
          {qc.ai_context ? <p className="small">{qc.ai_context.length > 260 ? `${qc.ai_context.slice(0, 259)}…` : qc.ai_context}</p>
            : <p className="small attention">No guidance for the AI yet: add how to tell its provider categories apart.</p>}
          {lines(qc.disambiguation).map((l) => {
            const [question, ...options] = l.split('|').map((x) => x.trim());
            return <div key={l} className="small"><b>Which one?</b> {question} <span className="muted">{options.map((o) => o.replace(/\s*=\s*/, ' → ')).join(' · ')}</span></div>;
          })}
          {pcs.filter((p) => p.active).length > 1 && !lines(qc.disambiguation).length && qc.disambiguation !== undefined && <div className="small muted">No “which one?” question: the AI words its own when it cannot tell the providers apart.</div>}
          {lines(qc.coming_soon).length > 0 && <div className="small"><b>Coming soon:</b> {lines(qc.coming_soon).join(' · ')}</div>}
          {lines(qc.not_offered).length > 0 && <div className="small"><b>Not offered:</b> {lines(qc.not_offered).join(' · ')}</div>}
          {pcs.length > 0 && (
            <table className="table">
              <thead><tr><th>Provider category</th><th>Fulfilment mechanism</th><th>Providers</th></tr></thead>
              <tbody>
                {pcs.map((p) => (
                  <tr key={p.id}>
                    <td><Link to={`/admin/categories?id=${p.id}`}>{p.icon} {p.name}</Link>{p.active ? '' : ' (off)'}</td>
                    <td className="small">{p.mechanism_name || 'none'}</td>
                    <td className="small">{p.provider_count}{p.active && p.provider_count === 0 && ['live_booking', 'shop_delivery'].includes(p.behaviour) && <span className="attention"> · nobody yet</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
      {orphans.length > 0 && !needle && (
        <section className="panel pad"><b>Not in any query category</b>
          <p className="small">{orphans.map((p, i) => <span key={p.id}>{i ? ' · ' : ''}<Link to={`/admin/categories?id=${p.id}`}>{p.icon} {p.name}</Link></span>)}</p>
        </section>
      )}
    </div>
  );
}

function QcEditor({ initial, codes, onDone }) {
  const { client } = useSession();
  const [form, setForm] = useState(initial);
  const [busy, run] = useAction();
  const save = async () => {
    if (await run(() => (initial.code ? client.put(`/admin/query-categories/${initial.code}`, form) : client.post('/admin/query-categories', form)), 'Saved')) onDone();
  };
  return (
    <div className="panel pad" style={{ marginBottom: 14 }}>
      <h2>{initial.code ? `${initial.icon} ${initial.name}` : 'New query category'}</h2>
      <div className="row">
        <Input form={form} setForm={setForm} k="icon" label="Icon" style={{ maxWidth: 70 }} />
        <Input form={form} setForm={setForm} k="name" label="Name" />
        <Input form={form} setForm={setForm} k="sort_order" label="Order" type="number" style={{ maxWidth: 90 }} />
      </div>
      <Input form={form} setForm={setForm} k="covers" label="What it covers, in a line (shown in the dashboard and to the AI)" type="textarea" rows={2} />
      <Input form={form} setForm={setForm} k="ai_context" type="textarea" rows={6}
        label="Guidance for the AI: what residents usually ask here, how to tell the provider categories apart (which question decides it), what advice to give, when no provider is needed" />
      <Input form={form} setForm={setForm} k="disambiguation" type="textarea" rows={4}
        label="Which one? The one question that tells its provider categories apart, one per line, as “Question? | First answer = PC001 | Second answer = PC002”" />
      <p className="muted small">Asked at most once per need, with the answers as chips, and only when the message does not already say it. {codes.length > 0 && <>Codes here: {codes.map((c) => `${c.code} ${c.name}`).join(' · ')}</>}</p>
      <div className="two-col">
        <Input form={form} setForm={setForm} k="safety" type="textarea" rows={4} label="Safety: what the AI must always or never say here" />
        <Input form={form} setForm={setForm} k="info_faq" type="textarea" rows={4} label="Common questions, one per line, as “Question? — answer”. Questions are answered only from facts written here and in the provider categories" />
      </div>
      <div className="two-col">
        <Input form={form} setForm={setForm} k="coming_soon" type="textarea" rows={4}
          label="Coming soon: needs Habrio is adding, one per line, as “need — what to do meanwhile”" />
        <Input form={form} setForm={setForm} k="not_offered" type="textarea" rows={4}
          label="Not offered: needs Habrio does not do, one per line, as “need — where to go instead (apps, places)”" />
      </div>
      <p className="muted small">A need in this area that is in neither list and has no provider category: the AI offers a custom request when a Habrio Assistant could do it, otherwise it says Habrio does not offer it and suggests an alternative.</p>
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        <button className="btn ghost" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

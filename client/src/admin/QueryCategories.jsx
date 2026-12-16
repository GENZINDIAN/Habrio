// Query categories: the broad areas of household life (Repairs, Maid & Cook, Events…). The AI first works out the
// area, then which provider category inside it should do the work. They also make the tiles on the resident home screen.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';

export default function QueryCategories() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/query-categories'));
  const [editing, setEditing] = useState(null);
  const [q, setQ] = useState('');
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const needle = q.trim().toLowerCase();
  const rows = data.qcs.map((qc) => ({ qc, pcs: data.pcs.filter((p) => p.qc_code === qc.code) }))
    .filter(({ qc, pcs }) => !needle || `${qc.name} ${qc.covers} ${pcs.map((p) => p.name).join(' ')}`.toLowerCase().includes(needle));
  const orphans = data.pcs.filter((p) => !p.qc_code);
  return (
    <div>
      <div className="page-head">
        <h1>Query categories</h1>
        <div className="row">
          <input placeholder="Search, e.g. maid" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
          <button className="btn primary" onClick={() => setEditing({ name: '', icon: '🧰', covers: '', active: true, sort_order: data.qcs.length })}>+ New query category</button>
        </div>
      </div>
      <p className="muted small">
        The broad areas the AI recognises first. Inside each, the provider categories that do the work, and the fulfilment mechanism each uses.
        A switched-off area is hidden from the AI and the home screen. Change a provider category's area or mechanism in Provider categories.
      </p>
      {editing && <QcEditor initial={editing} onDone={() => { setEditing(null); reload(true); }} />}
      {rows.map(({ qc, pcs }) => (
        <section key={qc.code} className="panel pad" style={{ marginBottom: 10 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{qc.icon} {qc.name}{qc.active ? '' : ' (off)'} <span className="muted small">· {qc.code} · {pcs.length} provider categories</span></b>
            <button className="btn ghost small" onClick={() => setEditing(qc)}>Edit</button>
          </div>
          {qc.covers && <div className="muted small">{qc.covers}</div>}
          {pcs.length > 0 && (
            <table className="table">
              <thead><tr><th>Provider category</th><th>Fulfilment mechanism</th><th>Providers</th></tr></thead>
              <tbody>
                {pcs.map((p) => (
                  <tr key={p.id}>
                    <td><Link to={`/admin/categories?id=${p.id}`}>{p.icon} {p.name}</Link>{p.active ? '' : ' (off)'}</td>
                    <td className="small">{p.mechanism_name || 'none'}</td>
                    <td className="small">{p.provider_count}</td>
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

function QcEditor({ initial, onDone }) {
  const { client } = useSession();
  const [form, setForm] = useState(initial);
  const [busy, run] = useAction();
  const save = async () => {
    if (await run(() => (initial.code ? client.put(`/admin/query-categories/${initial.code}`, form) : client.post('/admin/query-categories', form)), 'Saved')) onDone();
  };
  return (
    <div className="panel pad" style={{ marginBottom: 14 }}>
      <div className="row">
        <Input form={form} setForm={setForm} k="icon" label="Icon" style={{ maxWidth: 70 }} />
        <Input form={form} setForm={setForm} k="name" label="Name" />
        <Input form={form} setForm={setForm} k="sort_order" label="Order" type="number" style={{ maxWidth: 90 }} />
      </div>
      <Input form={form} setForm={setForm} k="covers" label="What it covers (the AI reads this)" type="textarea" rows={2} />
      <Check form={form} setForm={setForm} k="active" label="Active" />
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={save}>Save</button>
        <button className="btn ghost" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

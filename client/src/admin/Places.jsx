import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, Modal, useAction } from '../shared/ui.jsx';
import { useSocieties, Input, Check } from './common.jsx';

export default function Places() {
  const { client } = useSession();
  const societies = useSocieties();
  const [societyId, setSocietyId] = useState('');
  const { data, error, loading, reload } = useLoad(() => client.get(`/admin/places${societyId ? `?societyId=${societyId}` : ''}`), [societyId]);
  const [edit, setEdit] = useState(null);
  const [busy, run] = useAction();
  const save = async () => {
    if (await run(() => (edit.id ? client.put(`/admin/places/${edit.id}`, edit) : client.post('/admin/places', edit)), 'Place saved')) { setEdit(null); reload(true); }
  };
  const sName = (id) => societies.find((s) => s.id === id)?.name || '';
  return (
    <div>
      <div className="page-head">
        <h1>Nearby places (self-service)</h1>
        <button className="btn primary" onClick={() => setEdit({ society_id: societyId || societies[0]?.id, active: true, delivers: false })}>+ Add place</button>
      </div>
      <p className="muted small">Shops and places Habrio knows but has not onboarded. The AI suggests them when no bookable category fits. Tags say what you can get there.</p>
      <div className="filters">
        <select value={societyId} onChange={(e) => setSocietyId(e.target.value)}><option value="">All societies</option>{societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table clickable">
          <thead><tr><th>Name</th><th>Kind</th><th>What's there (tags)</th><th>Distance</th><th>Timings</th><th>Society</th><th>Active</th></tr></thead>
          <tbody>{data.places.map((p) => (
            <tr key={p.id} onClick={() => setEdit(p)}>
              <td><b>{p.name}</b>{p.delivers ? <span className="muted tiny"> · delivers</span> : ''}</td><td>{p.kind}</td><td className="small">{p.tags}</td>
              <td>{p.distance_m != null ? `${p.distance_m} m` : ''}</td><td>{p.timings}</td><td className="small">{sName(p.society_id)}</td><td>{p.active ? '✓' : '–'}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {edit && (
        <Modal title={edit.id ? 'Edit place' : 'Add place'} onClose={() => setEdit(null)}>
          <label className="field"><span>Society</span>
            <select value={edit.society_id || ''} onChange={(e) => setEdit({ ...edit, society_id: Number(e.target.value) })}>{societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </label>
          <Input form={edit} setForm={setEdit} k="name" label="Name *" />
          <div className="row"><Input form={edit} setForm={setEdit} k="kind" label="Kind (e.g. stationery)" /><Input form={edit} setForm={setEdit} k="distance_m" label="Distance (m)" /></div>
          <Input form={edit} setForm={setEdit} k="tags" label="What you can get there (comma separated)" type="textarea" rows={2} />
          <Input form={edit} setForm={setEdit} k="address" label="Address" />
          <Input form={edit} setForm={setEdit} k="timings" label="Timings" />
          <Input form={edit} setForm={setEdit} k="notes" label="Notes" />
          <Check form={edit} setForm={setEdit} k="delivers" label="Delivers" />
          <Check form={edit} setForm={setEdit} k="active" label="Active" />
          <button className="btn primary block" disabled={busy} onClick={save}>Save</button>
        </Modal>
      )}
    </div>
  );
}

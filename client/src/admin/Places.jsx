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
      <p className="muted small">Shops and places Habrio knows but has not onboarded (self-serve). The AI suggests them with distance, timings and prices; residents go themselves. There is no cart here: if a resident wants it done for them, they ask in the chat and it becomes a custom request. Tags say what you can get there; the price list is optional.</p>
      <div className="filters">
        <select value={societyId} onChange={(e) => setSocietyId(e.target.value)}><option value="">All societies</option>{societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table clickable">
          <thead><tr><th>Name</th><th>Kind</th><th>What's there (tags)</th><th>Prices</th><th>Distance</th><th>Timings</th><th>Society</th><th>Active</th></tr></thead>
          <tbody>{data.places.map((p) => (
            <tr key={p.id} onClick={() => setEdit(p)}>
              <td><b>{p.name}</b>{p.delivers ? <span className="muted tiny"> · delivers</span> : ''}</td><td>{p.kind}</td><td className="small">{p.tags}</td>
              <td className="small">{p.items?.length ? `${p.items.length} items` : '–'}</td>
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
          <PriceList items={edit.items || []} onChange={(items) => setEdit({ ...edit, items })} />
          <button className="btn primary block" disabled={busy} onClick={save}>Save</button>
        </Modal>
      )}
    </div>
  );
}

/** What things cost at a place, for residents to look at (no cart). Leave a price empty for "ask there". */
function PriceList({ items, onChange }) {
  const set = (i, patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="field">
      <span>Price list (optional, view only)</span>
      {items.length > 0 && (
        <table className="table">
          <thead><tr><th>Section</th><th>Item</th><th>Unit</th><th>Price ₹</th><th /></tr></thead>
          <tbody>
            {items.map((x, i) => (
              <tr key={i}>
                {['section', 'name', 'unit', 'price'].map((k) => (
                  <td key={k}><input aria-label={k} value={x[k] ?? ''} inputMode={k === 'price' ? 'decimal' : undefined} placeholder={k === 'price' ? 'ask there' : ''} onChange={(e) => set(i, { [k]: e.target.value })} /></td>
                ))}
                <td><button type="button" className="icon-btn danger" onClick={() => onChange(items.filter((_, j) => j !== i))} title="Remove">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button type="button" className="btn ghost small" onClick={() => onChange([...items, { section: items.at(-1)?.section || '', name: '', unit: '', price: '' }])}>+ Add a price</button>
    </div>
  );
}

import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, Modal, useAction, PhotoPicker, MultiSelect } from '../shared/ui.jsx';
import { useSocieties, useCategories, Input, Check } from './common.jsx';

const STATUS = { pending_approval: 'Pending approval', active: 'Active', blocked: 'Blocked' };

export default function Providers() {
  const { client } = useSession();
  const [f, setF] = useState({ status: '', categoryId: '', q: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(() => client.get(`/admin/providers?${qs}`), [qs]);
  const { categories } = useCategories();
  const [edit, setEdit] = useState(null);
  const [busy, run] = useAction();
  const approve = async (p) => {
    if (await run(() => client.put(`/admin/providers/${p.id}`, { ...p, status: 'active', verification_status: 'verified' }), `${p.name} approved`)) reload(true);
  };
  return (
    <div>
      <div className="page-head">
        <h1>Providers & shops</h1>
        <button className="btn primary" onClick={() => setEdit({ type: 'individual', status: 'active', verification_status: 'pending', category_ids: [], subcategory_ids: [], catalog: [], ai_context: '', societies: [], verification_checklist: {}, kyc_docs: [] })}>+ Add provider</button>
      </div>
      <p className="muted small">Contact numbers are stored here and shown to Assistants, never to residents.</p>
      <div className="filters">
        <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All statuses</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input placeholder="Search name or phone" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table clickable">
          <thead><tr><th>Name</th><th>Type</th><th>Categories</th><th>Phone</th><th>Rating</th><th>Jobs</th><th>Verification</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.providers.map((p) => (
              <tr key={p.id} onClick={() => setEdit(p)}>
                <td><b>{p.name}</b>{p.flagged ? ' 🚩' : ''}<div className="muted tiny">{p.availability_note}</div></td>
                <td>{p.type === 'shop' ? 'Shop' : 'Person'}</td>
                <td className="small">{p.categories}</td>
                <td className="nowrap">{p.phone}</td>
                <td>★ {Number(p.rating_avg).toFixed(1)} <span className="muted tiny">({p.rating_count})</span></td>
                <td>{p.jobs_count}</td>
                <td>{p.verification_status}</td>
                <td>{STATUS[p.status]}</td>
                <td>{p.status === 'pending_approval' && <button className="btn primary small" disabled={busy} onClick={(e) => { e.stopPropagation(); approve(p); }}>Approve</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && <ProviderForm initial={edit} categories={categories} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(true); }} />}
    </div>
  );
}

const CHECKS = [['id_proof', 'ID proof'], ['address_proof', 'Address proof'], ['reference_check', 'References'], ['trial_job', 'Trial job'], ['rate_card_agreed', 'Rate card agreed']];

function ProviderForm({ initial, categories, onClose, onSaved }) {
  const { client } = useSession();
  const societies = useSocieties();
  const [form, setForm] = useState(initial);
  const [busy, run] = useAction();
  const soc = (id) => form.societies.find((s) => s.society_id === id);
  const toggleSoc = (id) => setForm({ ...form, societies: soc(id) ? form.societies.filter((s) => s.society_id !== id) : [...form.societies, { society_id: id, distance_m: '' }] });
  const setDist = (id, v) => setForm({ ...form, societies: form.societies.map((s) => (s.society_id === id ? { ...s, distance_m: v } : s)) });
  const save = async () => {
    const r = await run(() => (form.id ? client.put(`/admin/providers/${form.id}`, form) : client.post('/admin/providers', form)), 'Provider saved');
    if (r) onSaved();
  };
  return (
    <Modal title={form.id ? `Edit ${initial.name}` : 'Add provider'} onClose={onClose} wide>
      <div className="two-col">
        <div>
          <div className="row">
            <label className="field"><span>Type</span><select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="individual">Person</option><option value="shop">Shop / business</option></select></label>
            <label className="field"><span>Status</span><select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="field"><span>Verification</span><select value={form.verification_status} onChange={(e) => setForm({ ...form, verification_status: e.target.value })}><option value="pending">Pending</option><option value="verified">Verified</option><option value="rejected">Rejected</option></select></label>
          </div>
          <Input form={form} setForm={setForm} k="name" label="Name *" />
          <div className="row">
            <Input form={form} setForm={setForm} k="phone" label="Phone *" />
            <Input form={form} setForm={setForm} k="alt_phone" label="Alternate phone" />
          </div>
          <Input form={form} setForm={setForm} k="contact_person" label="Contact person (shops)" />
          <div className="row">
            <Input form={form} setForm={setForm} k="area" label="Area" />
            <Input form={form} setForm={setForm} k="timings" label="Timings" />
          </div>
          <Input form={form} setForm={setForm} k="address" label="Address" />
          <Input form={form} setForm={setForm} k="rate_card" label="Rate card" type="textarea" />
          <Input form={form} setForm={setForm} k="availability_note" label="Availability note (shown to Assistant)" />
          <Input form={form} setForm={setForm} k="notes" label="Internal notes" type="textarea" rows={2} />
          <Check form={form} setForm={setForm} k="flagged" label="🚩 Flagged (quality issue)" />
        </div>
        <div>
          <div className="field"><span>Categories</span>
            <MultiSelect placeholder="Add a category…" value={form.category_ids} onChange={(category_ids) => setForm({ ...form, category_ids })}
              options={categories.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} />
          </div>
          <div className="field"><span>Subcategories this provider handles</span>
            <MultiSelect placeholder={form.category_ids.length ? 'Add a subcategory…' : 'Choose a category first'} disabled={!form.category_ids.length}
              value={form.subcategory_ids} onChange={(subcategory_ids) => setForm({ ...form, subcategory_ids })}
              options={categories.filter((c) => form.category_ids.includes(c.id)).flatMap((c) => (c.subcategories || []).filter((x) => x.active !== false).map((x) => ({ value: x.id, label: `${c.name} › ${x.name}` })))} />
          </div>
          <Input form={form} setForm={setForm} k="ai_context" label="Rules the AI should know (order cut-off, areas, minimum order…)" type="textarea" rows={3} />
          <div className="field"><span>Societies served (distance from gate, m)</span>
            {societies.map((s) => (
              <div key={s.id} className="row">
                <label className="check"><input type="checkbox" checked={Boolean(soc(s.id))} onChange={() => toggleSoc(s.id)} /> {s.name}</label>
                {soc(s.id) && <input style={{ maxWidth: 100 }} inputMode="numeric" placeholder="metres" value={soc(s.id).distance_m ?? ''} onChange={(e) => setDist(s.id, e.target.value)} />}
              </div>
            ))}
          </div>
          <div className="field"><span>Verification checklist</span>
            {CHECKS.map(([k, label]) => (
              <label key={k} className="check"><input type="checkbox" checked={Boolean(form.verification_checklist?.[k])} onChange={(e) => setForm({ ...form, verification_checklist: { ...form.verification_checklist, [k]: e.target.checked } })} /> {label}</label>
            ))}
          </div>
          <div className="field"><span>KYC documents</span><PhotoPicker client={client} value={form.kyc_docs || []} onChange={(kyc_docs) => setForm({ ...form, kyc_docs })} label="Add document" /></div>
          {form.added_by_name && <p className="muted small">Added by {form.added_by_name}</p>}
        </div>
      </div>
      {form.type === 'shop' && <Menu items={form.catalog} onChange={(catalog) => setForm({ ...form, catalog })} />}
      <button className="btn primary" disabled={busy} onClick={save}>Save</button>
    </Modal>
  );
}

/** The shop's store: the items and prices residents fill a cart from. Orders go straight to this shop. */
function Menu({ items, onChange }) {
  const set = (i, patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div>
      <h3>Store menu ({items.length} items)</h3>
      <p className="muted small">Residents browse this like a shopping app, fill a cart and order; the order goes straight to this shop. Sections become shortcuts at the top of the store.</p>
      <table className="table">
        <thead><tr><th>Section</th><th>Item</th><th>Short description</th><th>Unit</th><th>Price ₹</th><th>In stock</th><th /></tr></thead>
        <tbody>
          {items.map((x, i) => (
            <tr key={i}>
              {['section', 'name', 'description', 'unit', 'price'].map((k) => <td key={k}><input aria-label={k} value={x[k] ?? ''} inputMode={k === 'price' ? 'decimal' : undefined} onChange={(e) => set(i, { [k]: e.target.value })} /></td>)}
              <td><input type="checkbox" aria-label="In stock" checked={x.available !== false} onChange={(e) => set(i, { available: e.target.checked })} /></td>
              <td><button type="button" className="icon-btn danger" onClick={() => onChange(items.filter((_, j) => j !== i))} title="Remove">✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" className="btn ghost small" onClick={() => onChange([...items, { section: items.at(-1)?.section || '', name: '', description: '', unit: '', price: '', available: true }])}>+ Add item</button>
    </div>
  );
}

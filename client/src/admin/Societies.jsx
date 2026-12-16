import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, Modal, MultiSelect } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';

export default function Societies() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/societies'));
  const [edit, setEdit] = useState(null);
  const [busy, run] = useAction();
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const save = async () => {
    const r = await run(() => (edit.id ? client.put(`/admin/societies/${edit.id}`, edit) : client.post('/admin/societies', {
      name: edit.name, area: edit.area, city: edit.city, address: edit.address, inviteCode: edit.invite_code,
      requireApproval: edit.require_approval, shopRadiusM: edit.shop_radius_m, aiNotes: edit.ai_notes,
    })), 'Society saved');
    if (r) { setEdit(null); reload(true); }
  };
  return (
    <div>
      <div className="page-head">
        <h1>Societies</h1>
        <button className="btn primary" onClick={() => setEdit({ name: '', area: '', city: 'Mumbai', invite_code: '', shop_radius_m: 400, require_approval: false, ai_notes: '', active: true })}>+ Add society</button>
      </div>
      {data.societies.map((s) => <SocietyCard key={s.id} s={s} onEdit={() => setEdit(s)} onChanged={() => reload(true)} />)}
      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : 'Add society'} onClose={() => setEdit(null)}>
          <Input form={edit} setForm={setEdit} k="name" label="Name *" />
          <div className="row"><Input form={edit} setForm={setEdit} k="area" label="Area" /><Input form={edit} setForm={setEdit} k="city" label="City" /></div>
          <Input form={edit} setForm={setEdit} k="address" label="Address" />
          <div className="row"><Input form={edit} setForm={setEdit} k="invite_code" label="Invite code *" /><Input form={edit} setForm={setEdit} k="shop_radius_m" label="Shop radius (m)" type="number" /></div>
          <Check form={edit} setForm={setEdit} k="require_approval" label="New households need Assistant approval" />
          {edit.id && <Check form={edit} setForm={setEdit} k="active" label="Active" />}
          <Input form={edit} setForm={setEdit} k="ai_notes" label="Notes for the AI about this society" type="textarea" />
          <button className="btn primary block" disabled={busy} onClick={save}>Save</button>
        </Modal>
      )}
    </div>
  );
}

function SocietyCard({ s, onEdit, onChanged }) {
  const { client } = useSession();
  const cats = useLoad(() => client.get(`/admin/societies/${s.id}/categories`), [s.id]);
  const [tower, setTower] = useState('');
  const [busy, run] = useAction();
  const toggle = async (c) => {
    if (await run(() => client.put(`/admin/societies/${s.id}/categories/${c.id}`, { enabled: !c.enabled }), `${c.name} ${c.enabled ? 'switched off' : 'switched on'}`)) cats.reload(true);
  };
  return (
    <div className="panel">
      <div className="row between">
        <div>
          <h2>{s.name} {!s.active && <span className="badge st-cancelled">Inactive</span>}</h2>
          <div className="muted small">{s.area}, {s.city} · invite code <b>{s.invite_code}</b> · shop radius {s.shop_radius_m} m · {s.households} households · {s.require_approval ? 'approval needed' : 'auto-approve with code'}</div>
          <div className="small">Assistants: {s.assistants?.map((a) => a.name).join(', ') || <span className="attention">none (add in Users)</span>}</div>
        </div>
        <button className="btn ghost" onClick={onEdit}>Edit</button>
      </div>
      {s.ai_notes && <p className="small muted">AI notes: {s.ai_notes}</p>}
      <div className="field"><span>Towers</span>
        <div className="chips">
          {(s.towers || []).map((t) => (
            <span key={t.id} className="chip">{t.name} <button className="icon-btn" onClick={async () => { if (await run(() => client.del(`/admin/towers/${t.id}`), 'Tower removed')) onChanged(); }}>✕</button></span>
          ))}
          <input style={{ maxWidth: 140 }} placeholder="New tower" value={tower} onChange={(e) => setTower(e.target.value)} />
          <button className="btn ghost small" disabled={busy || !tower.trim()} onClick={async () => { if (await run(() => client.post(`/admin/societies/${s.id}/towers`, { name: tower }), 'Tower added')) { setTower(''); onChanged(); } }}>Add</button>
        </div>
      </div>
      <div className="field"><span>Provider categories offered here </span>
        <MultiSelect placeholder="Switch on a category…" disabled={busy}
          value={(cats.data?.categories || []).filter((c) => c.enabled).map((c) => c.id)}
          onChange={(ids) => { const c = cats.data.categories.find((x) => x.enabled !== ids.includes(x.id)); if (c) toggle(c); }}
          options={(cats.data?.categories || []).filter((c) => c.active || c.enabled).map((c) => ({ value: c.id, label: `${c.icon} ${c.name}${c.mechanism_name ? ` · ${c.mechanism_name}` : ''}` }))} />
      </div>
    </div>
  );
}

import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, Modal, fmtDateTime } from '../shared/ui.jsx';
import { useSocieties, Input } from './common.jsx';

export default function Users() {
  const { client } = useSession();
  const [role, setRole] = useState('resident');
  const { data, error, loading, reload } = useLoad(() => client.get(`/admin/users?role=${role}`), [role]);
  const societies = useSocieties();
  const [busy, run] = useAction();
  const [add, setAdd] = useState(null);
  const setStatus = async (u, status) => { if (await run(() => client.put(`/admin/users/${u.id}`, { status }), 'Updated')) reload(true); };
  return (
    <div>
      <div className="page-head">
        <h1>Users</h1>
        <button className="btn primary" onClick={() => setAdd({ role: 'assistant', name: '', phone: '', societyId: societies[0]?.id || '' })}>+ Add Assistant or admin</button>
      </div>
      <div className="seg">
        {[['resident', 'Residents'], ['assistant', 'Assistants'], ['admin', 'Admins']].map(([k, v]) => (
          <button key={k} className={role === k ? 'on' : ''} onClick={() => setRole(k)}>{v}</button>
        ))}
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table">
          <thead><tr><th>Name</th><th>Phone</th><th>Society</th>{role === 'resident' && <th>Flat</th>}<th>Status</th><th>Last login</th><th /></tr></thead>
          <tbody>{data.users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.phone}</td><td>{u.society_name || '–'}</td>
              {role === 'resident' && <td>{u.tower_name} {u.flat}</td>}
              <td>{u.status}</td><td className="small">{fmtDateTime(u.last_login_at)}</td>
              <td className="nowrap">
                {u.status !== 'active' && <button className="btn primary small" disabled={busy} onClick={() => setStatus(u, 'active')}>{u.status === 'pending' ? 'Approve' : 'Unblock'}</button>}
                {u.status !== 'blocked' && <button className="btn ghost small danger" disabled={busy} onClick={() => setStatus(u, 'blocked')}>Block</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {add && (
        <Modal title="Add staff" onClose={() => setAdd(null)}>
          <label className="field"><span>Role</span><select value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}><option value="assistant">Habrio Assistant</option><option value="admin">Admin</option></select></label>
          <Input form={add} setForm={setAdd} k="name" label="Name" />
          <Input form={add} setForm={setAdd} k="phone" label="Mobile number (they log in with OTP)" />
          {add.role === 'assistant' && (
            <label className="field"><span>Society</span><select value={add.societyId} onChange={(e) => setAdd({ ...add, societyId: e.target.value })}>{societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          )}
          <button className="btn primary block" disabled={busy} onClick={async () => { if (await run(() => client.post('/admin/users', add), 'Added')) { setAdd(null); setRole(add.role); reload(true); } }}>Add</button>
        </Modal>
      )}
    </div>
  );
}

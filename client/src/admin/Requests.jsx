import { useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, StatusBadge, fmtDateTime, Modal, Photos, useAction, rupees, STATUS_LABEL, routeLabel } from '../shared/ui.jsx';
import { CardValues } from '../shared/card.jsx';
import { Timeline } from '../shared/RequestParts.jsx';
import { useSocieties, useCategories } from './common.jsx';

export default function Requests() {
  const { client } = useSession();
  const [f, setF] = useState({ societyId: '', status: 'all', type: '', categoryId: '', from: '', to: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, loading, reload } = useLoad(() => client.get(`/admin/requests?${qs}`), [qs]);
  const societies = useSocieties();
  const { categories } = useCategories();
  const [open, setOpen] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <div>
      <div className="page-head">
        <h1>Requests</h1>
        <button className="btn ghost" onClick={() => client.download(`/admin/requests.csv?${qs}`, 'habrio-requests.csv')}>⬇ Export CSV</button>
      </div>
      <div className="filters">
        <select value={f.societyId} onChange={set('societyId')}><option value="">All societies</option>{societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <select value={f.status} onChange={set('status')}><option value="all">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.type} onChange={set('type')}><option value="">Bookings + custom</option><option value="booking">Bookings</option><option value="custom">Custom</option></select>
        <select value={f.categoryId} onChange={set('categoryId')}><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label className="small">From <input type="date" value={f.from} onChange={set('from')} /></label>
        <label className="small">To <input type="date" value={f.to} onChange={set('to')} /></label>
      </div>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table clickable">
          <thead><tr><th>Code</th><th>Title</th><th>Status</th><th>Resident</th><th>Category</th><th>Provider</th><th>Created</th><th>★</th></tr></thead>
          <tbody>
            {data.requests.map((r) => (
              <tr key={r.id} onClick={() => setOpen(r.id)}>
                <td className="nowrap">{r.code}{r.priority === 'urgent' ? ' 🔴' : ''}</td>
                <td>{r.title}</td>
                <td><StatusBadge status={r.status} /></td>
                <td>{r.resident_name}<div className="muted tiny">{r.society_name} · {r.tower_name} {r.flat}</div></td>
                <td>{r.type === 'custom' ? 'Custom' : r.category_name}</td>
                <td>{r.provider_name || '–'}</td>
                <td className="nowrap">{fmtDateTime(r.created_at)}</td>
                <td>{r.rating || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <RequestModal id={open} onClose={() => setOpen(null)} onChanged={() => reload(true)} />}
    </div>
  );
}

function RequestModal({ id, onClose, onChanged }) {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get(`/requests/${id}`), [id]);
  const providers = useLoad(() => client.get('/admin/providers?status=active'));
  const [busy, run] = useAction();
  const [ov, setOv] = useState({ providerId: '', status: '', note: '' });
  if (loading) return <Modal title="Request" onClose={onClose}><Loading /></Modal>;
  if (error) return <Modal title="Request" onClose={onClose}><ErrorNote error={error} /></Modal>;
  const r = data.request;
  const save = async () => {
    const body = { note: ov.note };
    if (ov.providerId !== '') body.providerId = ov.providerId === 'none' ? null : Number(ov.providerId);
    if (ov.status) body.status = ov.status;
    if (await run(() => client.post(`/admin/requests/${r.id}/override`, body), 'Saved')) { reload(true); onChanged(); setOv({ providerId: '', status: '', note: '' }); }
  };
  return (
    <Modal title={`${r.code} · ${r.title}`} onClose={onClose} wide>
      <div className="two-col">
        <div>
          <p><StatusBadge status={r.status} /> {r.type === 'custom' ? 'Custom request' : r.category_name} · {r.society_name}</p>
          {routeLabel(r.route) && <p className="muted small">Routed as {routeLabel(r.route)}</p>}
          <p>{r.resident_name} · {r.tower_name} {r.flat} · +91 {r.resident_phone}</p>
          <p>Provider: <b>{r.provider_name || 'none'}</b> · Assistant: {r.assistant_name || 'none'}</p>
          {r.ai_brief && <p className="panel">{r.ai_brief}</p>}
          <CardValues fields={r.fields} data={r.card_data} skip={['what', 'photos']} />
          <Photos urls={r.photos} small />
          {r.quote_status !== 'none' && <p>Quote: {rupees(r.quote_cost)} + premium {rupees(r.quote_premium)} ({r.quote_status})</p>}
          {r.outcome_reason && <p>Reason: {r.outcome_reason}</p>}
          <div className="panel">
            <b>Override</b>
            <div className="row wrap">
              <select value={ov.providerId} onChange={(e) => setOv({ ...ov, providerId: e.target.value })}>
                <option value="">Provider unchanged</option>
                <option value="none">Remove provider</option>
                {providers.data?.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={ov.status} onChange={(e) => setOv({ ...ov, status: e.target.value })}>
                <option value="">Status unchanged</option>
                {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <input placeholder="Reason for override (goes in the audit trail)" value={ov.note} onChange={(e) => setOv({ ...ov, note: e.target.value })} />
            <button className="btn primary" disabled={busy || (!ov.providerId && !ov.status)} onClick={save}>Apply override</button>
          </div>
        </div>
        <div>
          <h3>Audit trail</h3>
          <Timeline events={r.events} showInternal />
          {r.messages.length > 0 && <>
            <h3>Messages</h3>
            {r.messages.map((m) => <p key={m.id} className="small"><b>{m.sender_name}:</b> {m.body}</p>)}
          </>}
          {r.calls.length > 0 && <p className="muted small">{r.calls.length} masked call(s) logged</p>}
        </div>
      </div>
    </Modal>
  );
}

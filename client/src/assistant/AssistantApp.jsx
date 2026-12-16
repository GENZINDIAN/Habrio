// Habrio Assistant app: the in-society concierge's tool. Three sections: Bookings, Custom requests, Profile.
import { useState } from 'react';
import { Routes, Route, NavLink, Link } from 'react-router-dom';
import { AuthGate, useSession } from '../shared/Login.jsx';
import { StatusBadge, SlaTimer, timeAgo, useLoad, Loading, ErrorNote, Empty, useAction, rupees, PhotoPicker, MultiSelect, toast } from '../shared/ui.jsx';
import AssistantRequest from './AssistantRequest.jsx';
import './assistant.css';

export default function AssistantApp() {
  return (
    <AuthGate app="assistant">
      <Shell />
    </AuthGate>
  );
}

const hasIssue = (r) => r.status === 'escalated' || Number(r.open_escalations) > 0;

function Shell() {
  const { user, client } = useSession();
  const open = useLoad(() => client.get('/assistant/queue?status=open'), [], { poll: 10000 });
  const badge = (type) => {
    const list = (open.data?.requests || []).filter((r) => r.type === type);
    if (!list.length) return null;
    const issues = list.filter(hasIssue).length;
    return <em className={issues ? 'hot' : ''}>{issues ? `⚠ ${issues}` : list.length}</em>;
  };
  return (
    <div className="phone wide assistant-app">
      <header className="top assistant">
        <b>Habrio Assistant</b>
        <span className="small">{user.societyName || 'All societies'}</span>
      </header>
      <main className="phone-main">
        <Routes>
          <Route index element={<Queue key="booking" type="booking" />} />
          <Route path="custom" element={<Queue key="custom" type="custom" />} />
          <Route path="requests/:id" element={<AssistantRequest />} />
          <Route path="profile" element={<Profile />} />
          <Route path="profile/add-provider" element={<AddProvider />} />
          <Route path="profile/residents" element={<PendingResidents />} />
        </Routes>
      </main>
      <nav className="tabs">
        <NavLink end to="/assistant">📋<span>Bookings</span>{badge('booking')}</NavLink>
        <NavLink to="/assistant/custom">✨<span>Custom requests</span>{badge('custom')}</NavLink>
        <NavLink to="/assistant/profile">👤<span>Profile</span></NavLink>
      </nav>
    </div>
  );
}

const STAGES = ['New', 'Assigned', 'In progress', 'Done'];
const CUSTOM_STAGES = ['New', 'Quoted', 'In progress', 'Delivered'];
const stageOf = (r) => ({ created: 0, assigned: 1, quoted: 1, in_progress: 2, completed: 3 }[r.status] ?? (r.provider_name ? 2 : 0));

function Queue({ type }) {
  const { client } = useSession();
  const [status, setStatus] = useState('open');
  const [categoryId, setCategoryId] = useState('');
  const qs = new URLSearchParams(Object.entries({ type, status, categoryId }).filter(([, v]) => v)).toString();
  const { data, error, loading } = useLoad(() => client.get(`/assistant/queue?${qs}`), [qs], { poll: 10000 });
  const cats = useLoad(() => client.get('/assistant/categories'));
  const booking = type === 'booking';
  const list = data?.requests || [];
  const issues = list.filter(hasIssue).length;
  const unassigned = list.filter((r) => booking && !r.provider_name && r.status === 'created').length;

  return (
    <div className="queue">
      <div className="queue-head">
        <h2>{booking ? 'Bookings' : 'Custom requests'}</h2>
        <div className="summary">
          <span>{list.length} shown</span>
          {issues > 0 && <span className="bad">⚠ {issues} escalated</span>}
          {unassigned > 0 && <span className="warn">{unassigned} need a provider</span>}
        </div>
        <div className="queue-filters">
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">All open</option>
            <option value="created">New</option>
            {booking ? <option value="assigned">Assigned</option> : <option value="quoted">Quote sent</option>}
            <option value="in_progress">In progress</option>
            <option value="escalated">Escalated</option>
            <option value="completed">Completed</option>
            <option value="all">Everything</option>
          </select>
          {booking && (
            <select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {cats.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
            </select>
          )}
        </div>
      </div>
      {loading && !data ? <Loading /> : error ? <ErrorNote error={error} /> : !list.length ? <Empty>Nothing here. 🎉</Empty>
        : list.map((r) => <JobCard key={r.id} r={r} />)}
    </div>
  );
}

function JobCard({ r }) {
  const issue = hasIssue(r);
  const booking = r.type === 'booking';
  const stages = booking ? STAGES : CUSTOM_STAGES;
  const closed = ['declined', 'cancelled'].includes(r.status);
  return (
    <Link to={`/assistant/requests/${r.id}`} className={`job ${issue ? 'escalated' : r.priority === 'urgent' ? 'urgent' : ''}`}>
      {issue && <div className="job-alert"><b>⚠ Escalation</b>{r.issue ? `: ${r.issue}` : ''}</div>}
      <div className="job-top">
        <span className="job-icon">{booking ? r.category_icon : '✨'}</span>
        <div className="job-title">
          <b>{r.title}</b>
          <small>{r.tower_name} {r.flat} · {r.resident_name}</small>
        </div>
        <div className="job-side">
          <StatusBadge status={r.status} />
          <SlaTimer due={r.sla_due_at} status={r.status} />
        </div>
      </div>
      {!closed && (
        <ol className="progress">
          {stages.map((label, i) => <li key={label} className={i <= stageOf(r) ? 'on' : ''}>{label}</li>)}
        </ol>
      )}
      <div className="job-foot">
        <span>
          {r.priority === 'urgent' && <span className="badge st-escalated">Urgent</span>}{' '}
          {r.provider_name ? `👷 ${r.provider_name}` : booking ? <span className="attention">Assign a provider →</span> : r.status === 'created' ? <span className="attention">Check and quote →</span> : null}
        </span>
        <small>{r.code} · {timeAgo(r.created_at)}</small>
      </div>
    </Link>
  );
}

function Profile() {
  const { client, user, logout } = useSession();
  const { data, error, loading } = useLoad(() => client.get('/assistant/my-day'), [], { poll: 20000 });
  const pending = useLoad(() => client.get('/assistant/residents/pending'), [], { poll: 30000 });
  const s = data?.stats;
  const waiting = pending.data?.residents.length || 0;
  return (
    <div className="pad">
      <div className="me">
        <span className="me-avatar">{user.name[0]}</span>
        <div><b>{user.name}</b><div className="muted small">+91 {user.phone} · {user.societyName || 'All societies'}</div></div>
      </div>
      <div className="menu-list">
        <Link to="/assistant/profile/add-provider"><span>➕ Add a provider or shop</span><span>›</span></Link>
        <Link to="/assistant/profile/residents"><span>🏠 Verify residents</span><span>{waiting > 0 && <em>{waiting}</em>} ›</span></Link>
      </div>
      <h3>My day</h3>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <>
          <div className="stat-grid">
            <Stat label="New" value={s.new_requests} />
            <Stat label="In hand" value={s.in_hand} />
            <Stat label="Escalated" value={s.escalated} warn={s.escalated > 0} />
            <Stat label="Overdue" value={s.overdue} warn={s.overdue > 0} />
            <Stat label="Completed today" value={s.completed_today} />
            <Stat label="My completed this month" value={s.my_completed_month} />
          </div>
          {data.incentivePerRequest > 0 && (
            <p className="panel">Incentive this month (estimate): <b>{rupees(s.my_completed_month * data.incentivePerRequest)}</b> at {rupees(data.incentivePerRequest)} per completed request.</p>
          )}
          <h3>Jobs in progress</h3>
          {!data.today.length ? <Empty>No jobs in hand.</Empty> : (
            <div className="list">
              {data.today.map((r) => (
                <Link key={r.id} to={`/assistant/requests/${r.id}`} className="list-item">
                  <div className="li-main">
                    <b>{r.title}</b>
                    <div className="muted small">{r.code} · {r.tower_name} {r.flat} · {r.provider_name || 'no provider'} · {r.card_data?.time_window || ''}</div>
                  </div>
                  <StatusBadge status={r.status} />
                </Link>
              ))}
            </div>
          )}
        </>
      )}
      <button className="btn ghost block" onClick={logout}>Log out</button>
    </div>
  );
}

const Stat = ({ label, value, warn }) => (
  <div className={`stat ${warn ? 'warn' : ''}`}><div className="stat-v">{value ?? 0}</div><div className="stat-l">{label}</div></div>
);

const CHECKLIST = [
  ['id_proof', 'ID proof seen (Aadhaar/PAN)'],
  ['address_proof', 'Address proof seen'],
  ['reference_check', 'Reference from 2 residents/customers'],
  ['trial_job', 'Trial job done or work photos seen'],
  ['rate_card_agreed', 'Rate card agreed'],
];

function AddProvider() {
  const { client, user } = useSession();
  const cats = useLoad(() => client.get('/assistant/categories'));
  const societies = useLoad(() => client.get('/assistant/societies'));
  const empty = { type: 'individual', name: '', contactPerson: '', phone: '', area: '', address: '', rateCard: '', availability: '', distanceM: '', categoryIds: [], checklist: {}, kycDocs: [], notes: '', societyId: '' };
  const [f, setF] = useState(empty);
  const [busy, run] = useAction();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const r = await run(() => client.post('/assistant/providers', { ...f, societyId: f.societyId || user.societyId }));
    if (r) { toast('Provider sent to admin for approval'); setF(empty); }
  };
  return (
    <form className="pad" onSubmit={submit}>
      <Link to="/assistant/profile" className="small">← Profile</Link>
      <h2>Add a provider or shop</h2>
      <p className="muted small">They go to the admin for approval before you can assign them. Phone numbers are never shown to residents.</p>
      <div className="row">
        <label className="field"><span>Type</span>
          <select value={f.type} onChange={set('type')}><option value="individual">Person</option><option value="shop">Shop / business</option></select>
        </label>
        <label className="field"><span>Phone *</span><input value={f.phone} onChange={set('phone')} inputMode="numeric" required /></label>
      </div>
      <label className="field"><span>Name *</span><input value={f.name} onChange={set('name')} required placeholder={f.type === 'shop' ? 'Shop name' : 'Full name'} /></label>
      {f.type === 'shop' && <label className="field"><span>Contact person</span><input value={f.contactPerson} onChange={set('contactPerson')} /></label>}
      {!user.societyId && (
        <label className="field"><span>Society</span>
          <select value={f.societyId} onChange={set('societyId')} required>
            <option value="">Choose…</option>
            {societies.data?.societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      <div className="field"><span>Categories *</span>
        <MultiSelect placeholder="Add a category…" value={f.categoryIds} onChange={(categoryIds) => setF({ ...f, categoryIds })}
          options={(cats.data?.categories || []).map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} />
      </div>
      <div className="row">
        <label className="field"><span>Area</span><input value={f.area} onChange={set('area')} placeholder="e.g. Oshiwara" /></label>
        <label className="field"><span>Distance from gate (m)</span><input value={f.distanceM} onChange={set('distanceM')} inputMode="numeric" /></label>
      </div>
      <label className="field"><span>Address</span><input value={f.address} onChange={set('address')} /></label>
      <label className="field"><span>Rate card</span><textarea rows={2} value={f.rateCard} onChange={set('rateCard')} placeholder="Visit ₹200, tap fitting ₹300…" /></label>
      <label className="field"><span>Availability</span><input value={f.availability} onChange={set('availability')} placeholder="Daily 9–7, Sunday off" /></label>
      <div className="field"><span>Verification checklist</span>
        {CHECKLIST.map(([k, label]) => (
          <label key={k} className="check"><input type="checkbox" checked={Boolean(f.checklist[k])} onChange={(e) => setF({ ...f, checklist: { ...f.checklist, [k]: e.target.checked } })} /> {label}</label>
        ))}
      </div>
      <div className="field"><span>ID / document photos</span><PhotoPicker client={client} value={f.kycDocs} onChange={(kycDocs) => setF({ ...f, kycDocs })} label="Add document" /></div>
      <label className="field"><span>Notes</span><textarea rows={2} value={f.notes} onChange={set('notes')} /></label>
      <button className="btn primary block" disabled={busy}>{busy ? 'Saving…' : 'Send for approval'}</button>
    </form>
  );
}

function PendingResidents() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/assistant/residents/pending'));
  const [busy, run] = useAction();
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  return (
    <div className="pad">
      <Link to="/assistant/profile" className="small">← Profile</Link>
      <h2>Verify residents</h2>
      <p className="muted small">Only used when a society is set to "approve new households" in the admin dashboard.</p>
      {!data.residents.length ? <Empty>No one is waiting.</Empty> : data.residents.map((u) => (
        <div key={u.id} className="panel row between">
          <div><b>{u.name}</b><div className="muted small">{u.tower_name} {u.flat} · +91 {u.phone} · {timeAgo(u.created_at)}</div></div>
          <div className="row">
            <button className="btn primary small" disabled={busy} onClick={async () => { if (await run(() => client.post(`/assistant/residents/${u.id}/approve`, { approve: true }), 'Approved')) reload(true); }}>Approve</button>
            <button className="btn ghost small danger" disabled={busy} onClick={async () => { if (await run(() => client.post(`/assistant/residents/${u.id}/approve`, { approve: false }), 'Rejected')) reload(true); }}>Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Resident app: chat with Habrio, my requests, account.
import { useEffect, useRef, useState } from 'react';
import { Routes, Route, NavLink, useParams, useSearchParams, Link } from 'react-router-dom';
import { AuthGate, useSession } from '../shared/Login.jsx';
import {
  StatusBadge, timeAgo, useLoad, Loading, ErrorNote, Empty, Photos, Stars, useAction, rupees, Modal,
} from '../shared/ui.jsx';
import { CardFields, CardValues, stillNeeded } from '../shared/card.jsx';
import { Timeline, RequestChat, CallButton } from '../shared/RequestParts.jsx';
import Chat from './Chat.jsx';
import Home from './Home.jsx';
import { Shops, ShopMenu } from './Shop.jsx';
import { Icon } from './parts.jsx';
import './resident.css';

export default function ResidentApp() {
  return (
    <AuthGate app="resident">
      <Shell />
    </AuthGate>
  );
}

function Shell() {
  const { user } = useSession();
  if (user.status === 'pending') {
    return (
      <div className="phone resident">
        <header className="top"><b>Habrio</b></header>
        <div className="pad">
          <h2>Almost there!</h2>
          <p>Your account for flat {user.flat} at {user.societyName} is waiting for approval by the Habrio Assistant. You'll be able to chat as soon as it's approved.</p>
          <AccountActions />
        </div>
      </div>
    );
  }
  return (
    <div className="phone resident">
      <header className="top">
        <span className="logo">H</span>
        <span className="brand"><b>Habrio</b><small>{user.towerName ? `${user.towerName} ` : ''}{user.flat} · {user.societyName}</small></span>
      </header>
      <main className="phone-main">
        <Routes>
          <Route index element={<Home />} />
          <Route path="chat" element={<Chat />} />
          <Route path="chat/:id" element={<Chat />} />
          <Route path="shops" element={<Shops />} />
          <Route path="shops/:id" element={<ShopMenu />} />
          <Route path="requests" element={<MyRequests />} />
          <Route path="requests/:id" element={<RequestDetail />} />
          <Route path="account" element={<Account />} />
        </Routes>
      </main>
      <nav className="tabs">
        <NavLink end to="/resident"><Icon name="home" /><span>Home</span></NavLink>
        <NavLink to="/resident/requests"><Icon name="list" /><span>My requests</span></NavLink>
        <NavLink to="/resident/account"><Icon name="user" /><span>Account</span></NavLink>
      </nav>
    </div>
  );
}

function MyRequests() {
  const { client } = useSession();
  const { data, error, loading } = useLoad(() => client.get('/resident/requests'), [], { poll: 15000 });
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  if (!data.requests.length) return <Empty>No requests yet. Tell Habrio what you need in <Link to="/resident/chat">Chat</Link>.</Empty>;
  return (
    <div className="list">
      {data.requests.map((r) => (
        <Link key={r.id} to={`/resident/requests/${r.id}`} className="list-item">
          <div className="li-icon">{r.type === 'custom' ? '✨' : r.category_icon}</div>
          <div className="li-main">
            <b>{r.title}</b>
            <div className="muted small">{r.code} · {r.type === 'custom' ? 'Custom request' : r.category_name} · {timeAgo(r.created_at)}</div>
            {r.quote_status === 'sent' && <div className="attention">Quote waiting for you</div>}
          </div>
          <StatusBadge status={r.status} />
        </Link>
      ))}
    </div>
  );
}

function RequestDetail() {
  const { id } = useParams();
  const { client, user } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get(`/requests/${id}`), [id], { poll: 10000 });
  const [busy, run] = useAction();
  const [editing, setEditing] = useState(null);
  const [rating, setRating] = useState({ score: 0, comment: '' });
  const [issue, setIssue] = useState(null);
  // The confirmation in the chat leads straight to changing the details, or to the Assistant
  const [params] = useSearchParams();
  const chat = useRef(null);
  const came = data && params.get('do');
  useEffect(() => {
    if (came === 'message') chat.current?.scrollIntoView({ block: 'start' });
    if (came === 'change' && data.request.type === 'booking' && ['created', 'assigned'].includes(data.request.status)) setEditing(data.request.card_data || {});
    // Once, when the page has loaded: not again at every refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [came]);

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const r = data.request;
  const act = async (fn, msg) => { if (await run(fn, msg)) reload(true); };
  const canEdit = r.type === 'booking' && !r.order_items?.length && ['created', 'assigned'].includes(r.status);
  const canCancel = ['created', 'assigned', 'quoted'].includes(r.status);

  return (
    <div className="detail">
      <Link to="/resident/requests" className="small">← My requests</Link>
      <div className="detail-head">
        <h2>{r.type === 'custom' ? '✨' : r.category_icon} {r.title}</h2>
        <StatusBadge status={r.status} />
      </div>
      <p className="muted small">{r.code} · {r.type === 'custom' ? 'Custom request' : r.category_name}</p>

      {r.provider_name && (
        <div className="panel">
          <div className="muted small">Your provider</div>
          <b>{r.provider_name}</b>{r.provider_rating ? <span className="muted"> · ★ {Number(r.provider_rating).toFixed(1)}</span> : null}
        </div>
      )}

      {r.order_items?.length > 0 && <OrderLines r={r} />}

      {r.type === 'custom' && r.quote_source === 'ai' && r.quote_status === 'accepted' && (
        <div className="panel">
          <div className="muted small">Service charge (agreed in the chat)</div>
          <b>{rupees(r.quote_premium)}</b>{r.quote_note ? <span className="muted small"> · {r.quote_note.replace(/^Shown in the chat: /, '')}</span> : null}
          <p className="muted small">Anything bought on the way is paid at actual cost; the Assistant coordinates it with you.</p>
        </div>
      )}

      {r.quote_status === 'sent' && (
        <div className="panel attention-panel">
          <b>{r.quote_source === 'assistant' && r.events?.some((e) => /Revised quote/.test(e.note)) ? 'Revised price from your Habrio Assistant' : 'Quote from the Habrio team'}</b>
          <p>{Number(r.quote_cost) > 0 ? `Expected cost ${rupees(r.quote_cost)} + ` : ''}Habrio service charge {rupees(r.quote_premium)}</p>
          {r.quote_note && <p className="muted">{r.quote_note}</p>}
          <p className="muted small">The service charge is paid only if it is done.</p>
          <div className="row">
            <button className="btn primary" disabled={busy} onClick={() => act(() => client.post(`/resident/requests/${r.id}/quote`, { accept: true }), 'Quote accepted')}>Accept</button>
            <button className="btn ghost" disabled={busy} onClick={() => act(() => client.post(`/resident/requests/${r.id}/quote`, { accept: false }), 'Quote declined')}>No thanks</button>
          </div>
        </div>
      )}

      {r.outcome_reason && ['declined', 'cancelled'].includes(r.status) && (
        <div className="panel"><div className="muted small">Reason</div>{r.outcome_reason}</div>
      )}

      <div className="panel">
        {r.type === 'custom' && <><div className="muted small">Your request</div><p style={{ whiteSpace: 'pre-line' }}>{r.ai_brief}</p></>}
        {editing
          ? <>
              <CardFields fields={r.fields} value={editing} onChange={setEditing} client={client} />
              {stillNeeded(r.fields, editing, r.photos) && <p className="bk-missing">Still needed: {stillNeeded(r.fields, editing, r.photos)}</p>}
              <div className="row">
                <button className="btn primary" disabled={busy || Boolean(stillNeeded(r.fields, editing, r.photos))} onClick={async () => { if (await run(() => client.patch(`/resident/requests/${r.id}`, { cardData: editing }), 'Booking updated')) { setEditing(null); reload(true); } }}>Save changes</button>
                <button className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          : <>
              {/* The items are shown as the order, the plan as the request, and the photos below */}
              <CardValues fields={r.fields} data={r.card_data} skip={['what', 'photos', ...(r.order_items?.length ? ['items'] : [])]} />
              {canEdit && <button className="btn link small" onClick={() => setEditing(r.card_data || {})}>Change details</button>}
            </>}
        <Photos urls={r.photos} small />
      </div>

      <div className="row wrap">
        <CallButton client={client} request={r} to="assistant" label="Call Assistant" onDone={() => reload(true)} />
        {r.assigned_provider_id && <CallButton client={client} request={r} to="provider" label="Call provider" onDone={() => reload(true)} />}
        {canCancel && <button className="btn ghost danger" disabled={busy} onClick={() => {
          const reason = window.prompt('Why are you cancelling? (optional)') ?? null;
          if (reason !== null) act(() => client.post(`/resident/requests/${r.id}/cancel`, { reason }), 'Request cancelled');
        }}>Cancel request</button>}
        {!['cancelled'].includes(r.status) && <button className="btn ghost" onClick={() => setIssue('')}>Report a problem</button>}
      </div>

      {r.status === 'completed' && !r.rating && (
        <div className="panel">
          <b>How did it go?</b>
          <Stars value={rating.score} onChange={(score) => setRating({ ...rating, score })} />
          <textarea rows={2} placeholder="Anything to add? (optional)" value={rating.comment} onChange={(e) => setRating({ ...rating, comment: e.target.value })} />
          <button className="btn primary" disabled={busy || !rating.score} onClick={() => act(() => client.post(`/resident/requests/${r.id}/rate`, rating), 'Thanks for rating!')}>Submit rating</button>
        </div>
      )}
      {r.rating && <div className="panel">Your rating: <Stars value={r.rating.score} size={18} /> {r.rating.comment}</div>}

      <h3 ref={chat}>Chat with Habrio Assistant</h3>
      <RequestChat client={client} request={r} me={user} onSent={() => reload(true)} />

      <h3>Timeline</h3>
      <Timeline events={r.events} />

      {issue !== null && (
        <Modal title="Report a problem" onClose={() => setIssue(null)}>
          <p className="muted small">The Habrio Assistant will look into it and get back to you.</p>
          <textarea rows={4} autoFocus value={issue} onChange={(e) => setIssue(e.target.value)} placeholder="What went wrong?" />
          <button className="btn primary block" disabled={busy || !issue.trim()} onClick={async () => {
            if (await run(() => client.post(`/resident/requests/${r.id}/escalate`, { issue }), 'Reported. The Assistant will get back to you.')) { setIssue(null); reload(true); }
          }}>Send</button>
        </Modal>
      )}
    </div>
  );
}

/** A delivery order: what was ordered, at what price, and anything the shop could not supply. */
function OrderLines({ r }) {
  const total = r.order_items.filter((l) => !l.unavailable).reduce((t, l) => t + Number(l.price) * l.qty, 0);
  return (
    <div className="panel">
      <div className="muted small">Your order{r.provider_name ? ` · ${r.provider_name}` : ''}</div>
      {r.order_items.map((l) => (
        <div key={l.id} className={`row between order-line${l.unavailable ? ' off' : ''}`}>
          <span>{l.qty} × {l.name} <span className="muted small">{l.unit}{l.unavailable ? ' · not available' : ''}</span></span>
          <span>{rupees(Number(l.price) * l.qty)}</span>
        </div>
      ))}
      <div className="row between"><b>Item total</b><b>{rupees(total)}</b></div>
      {r.order_note && <p className="muted small">Your note for the shop: {r.order_note}</p>}
      <p className="muted small">{r.status === 'assigned' ? 'Sent to the shop. Your Habrio Assistant is confirming the items with them.' : r.status === 'in_progress' ? 'The shop has confirmed your order.' : ''}</p>
    </div>
  );
}

function Account() {
  const { user, client } = useSession();
  const { data } = useLoad(() => client.get('/resident/plans'));
  return (
    <div className="pad">
      <h2>{user.name}</h2>
      <p className="muted">+91 {user.phone}<br />{user.householdName} · {user.towerName} {user.flat}<br />{user.societyName}</p>
      <div className="panel">
        <b>Habrio membership</b>
        {data?.subscriptionEnabled
          ? <p>Plans are coming to the app soon. Ask your Habrio Assistant to sign up.</p>
          : <p className="muted">Free during launch. Paid plans with extra benefits are coming later.</p>}
        {data?.plans?.map((p) => (
          <div key={p.id} className="plan">
            <b>{p.name}</b> {Number(p.price_monthly) > 0 ? `· ${rupees(p.price_monthly)}/month` : ''}
            <div className="muted small">{p.benefits}</div>
          </div>
        ))}
      </div>
      <AccountActions />
    </div>
  );
}

function AccountActions() {
  const { logout } = useSession();
  return <button className="btn ghost" onClick={logout}>Log out</button>;
}

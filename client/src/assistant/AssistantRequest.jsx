// One request in the Assistant app: brief, card, assign provider, custom request quote, status, chat.
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import {
  StatusBadge, SlaTimer, useLoad, Loading, ErrorNote, CardValues, Photos, PhotoPicker, useAction, rupees, fmtDateTime, Stars, Modal, STATUS_LABEL, routeLabel,
} from '../shared/ui.jsx';
import { Timeline, RequestChat, CallButton } from '../shared/RequestParts.jsx';

const NEXT = {
  created: ['in_progress', 'cancelled'],
  assigned: ['in_progress', 'completed', 'cancelled'],
  quoted: ['cancelled'],
  in_progress: ['completed', 'cancelled'],
  escalated: ['in_progress', 'completed', 'cancelled'],
  completed: [],
  declined: [],
  cancelled: [],
};

export default function AssistantRequest() {
  const { id } = useParams();
  const { client, user } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get(`/requests/${id}`), [id], { poll: 10000 });
  const [busy, run] = useAction();
  const [assignOpen, setAssignOpen] = useState(false);
  const [statusTo, setStatusTo] = useState(null);
  const [note, setNote] = useState({ note: '', photos: [], internal: false });
  const [showChat, setShowChat] = useState(false);

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const r = data.request;
  const act = async (fn, msg) => { if (await run(fn, msg)) { reload(true); return true; } return false; };
  const closed = ['completed', 'declined', 'cancelled'].includes(r.status);

  const notifyProvider = async () => {
    const m = await run(() => client.get(`/assistant/requests/${r.id}/provider-message`));
    if (m) window.open(m.whatsappUrl, '_blank', 'noopener');
  };

  return (
    <div className="detail">
      <Link to={r.type === 'custom' ? '/assistant/custom' : '/assistant'} className="small">← {r.type === 'custom' ? 'Custom requests' : 'Bookings'}</Link>
      <div className="detail-head">
        <h2>{r.type === 'custom' ? '✨' : r.category_icon} {r.title}</h2>
        <div className="col-right"><StatusBadge status={r.status} /><SlaTimer due={r.sla_due_at} status={r.status} /></div>
      </div>
      <p className="muted small">
        {r.code} · {r.type === 'custom' ? 'Custom request' : `${r.category_name}${r.subcategory ? ` › ${r.subcategory}` : ''}`} · raised {fmtDateTime(r.created_at)}
        {r.priority === 'urgent' && <> · <span className="badge st-escalated">Urgent</span></>}
      </p>
      {routeLabel(r.route) && <p className="muted small">Routed by Habrio as {routeLabel(r.route)}</p>}

      {r.escalations?.filter((e) => e.status === 'open').map((e) => <Escalation key={e.id} e={e} r={r} client={client} act={act} busy={busy} />)}

      <div className="panel">
        <div className="row between">
          <div>
            <b>{r.resident_name}</b>
            <div className="muted small">{r.tower_name} {r.flat} · {r.society_name} · +91 {r.resident_phone}</div>
          </div>
          <CallButton client={client} request={r} to="resident" label="Call" onDone={() => reload(true)} />
        </div>
      </div>

      {r.handover && <Handover h={r.handover} />}
      {r.order_items?.length > 0 && <OrderPanel r={r} client={client} act={act} busy={busy} closed={closed} onDelivered={() => setStatusTo('completed')} />}
      {r.ai_brief && <div className="panel"><div className="muted small">{r.type === 'custom' ? 'Brief confirmed by the resident' : 'Habrio AI note'}</div><p>{r.ai_brief}</p></div>}
      {(Object.keys(r.card_data || {}).length > 0 || r.photos?.length > 0) && (
        <div className="panel">
          <div className="muted small">Booking card</div>
          <CardValues schema={r.card_schema} data={r.order_items?.length
            ? Object.fromEntries(Object.entries(r.card_data || {}).filter(([k]) => k !== 'items' && (r.card_schema || []).find((f) => f.key === k)?.type !== 'items'))
            : r.card_data} />
          <Photos urls={r.photos} />
        </div>
      )}
      {r.chat?.length > 0 && (
        <div className="panel">
          <button className="btn link small" onClick={() => setShowChat(!showChat)}>{showChat ? 'Hide' : 'Show'} the resident's chat with Habrio ({r.chat.length})</button>
          {showChat && (
            <div className="mini-chat">
              {r.chat.map((m) => (
                <div key={m.id} className={`bubble ${m.sender === 'resident' ? 'mine' : 'ai'}`}>
                  {m.body}{m.ai_outcome ? <span className="muted tiny"> [{m.ai_outcome}]</span> : null}
                  <Photos urls={m.attachments} small />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Provider */}
      <div className="panel">
        <div className="row between">
          <div>
            <div className="muted small">Provider</div>
            {r.provider_name ? <b>{r.provider_name}</b> : <span className="attention">Not assigned</span>}
            {r.provider_phone && <div className="muted small">+91 {r.provider_phone}</div>}
          </div>
          {!closed && <button className="btn primary" onClick={() => setAssignOpen(true)}>{r.provider_name ? 'Reassign' : 'Assign provider'}</button>}
        </div>
        {r.provider_name && !closed && (
          <div className="row wrap">
            <button className="btn ghost" disabled={busy} onClick={notifyProvider}>Send job on WhatsApp</button>
            <CallButton client={client} request={r} to="provider" label="Call provider" onDone={() => reload(true)} />
          </div>
        )}
      </div>

      {r.type === 'custom' && <CustomPanel r={r} client={client} act={act} busy={busy} />}

      {/* Status */}
      {!closed && (
        <div className="panel">
          <div className="muted small">Move to</div>
          <div className="row wrap">
            {NEXT[r.status].map((s) => (
              <button key={s} className={`btn ${s === 'completed' ? 'primary' : s === 'cancelled' ? 'ghost danger' : 'ghost'}`} onClick={() => setStatusTo(s)}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      )}
      {r.cash_collected != null && <p className="small">Cash collected: {rupees(r.cash_collected)}</p>}
      {r.rating && <div className="panel">Resident rating: <Stars value={r.rating.score} size={18} /> {r.rating.comment}</div>}

      <div className="panel">
        <div className="muted small">Add a note or photo</div>
        <textarea rows={2} value={note.note} onChange={(e) => setNote({ ...note, note: e.target.value })} placeholder="e.g. Provider reached, part needed" />
        <div className="row wrap between">
          <PhotoPicker client={client} value={note.photos} onChange={(photos) => setNote({ ...note, photos })} />
          <label className="check"><input type="checkbox" checked={note.internal} onChange={(e) => setNote({ ...note, internal: e.target.checked })} /> Internal (hidden from resident)</label>
          <button className="btn ghost" disabled={busy || (!note.note.trim() && !note.photos.length)} onClick={async () => {
            if (await act(() => client.post(`/assistant/requests/${r.id}/note`, note), 'Note added')) setNote({ note: '', photos: [], internal: false });
          }}>Add note</button>
        </div>
      </div>

      <h3>Chat with resident</h3>
      <RequestChat client={client} request={r} me={user} onSent={() => reload(true)} />

      <h3>Timeline</h3>
      <Timeline events={r.events} showInternal />
      {r.calls?.length > 0 && <p className="muted small">{r.calls.length} masked call(s) logged.</p>}

      {assignOpen && <AssignModal r={r} client={client} onClose={() => setAssignOpen(false)} onDone={() => { setAssignOpen(false); reload(true); }} />}
      {statusTo && <StatusModal r={r} to={statusTo} client={client} onClose={() => setStatusTo(null)} onDone={() => { setStatusTo(null); reload(true); }} />}
    </div>
  );
}

function Escalation({ e, r, client, act, busy }) {
  const [d, setD] = useState({ resolution: '', flagProvider: false, nextStatus: '' });
  return (
    <div className="panel escalation">
      <b>⚠ Escalation</b>
      <p>“{e.issue}”</p>
      <p className="muted small">{e.raised_by_name} · {fmtDateTime(e.created_at)}</p>
      <textarea rows={2} placeholder="How was it resolved?" value={d.resolution} onChange={(ev) => setD({ ...d, resolution: ev.target.value })} />
      {r.status === 'escalated' && (
        <select aria-label="Status after resolving" value={d.nextStatus} onChange={(ev) => setD({ ...d, nextStatus: ev.target.value })}>
          <option value="">Choose where the job goes next…</option>
          <option value="assigned">Back to assigned</option>
          <option value="in_progress">Back to in progress</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      )}
      <div className="row wrap between">
        {r.assigned_provider_id ? <label className="check"><input type="checkbox" checked={d.flagProvider} onChange={(ev) => setD({ ...d, flagProvider: ev.target.checked })} /> Flag provider</label> : <span />}
        <button className="btn primary" disabled={busy || !d.resolution.trim() || (r.status === 'escalated' && !d.nextStatus)}
          onClick={() => act(() => client.post(`/assistant/escalations/${e.id}/resolve`, d), 'Escalation resolved')}>Resolve</button>
      </div>
    </div>
  );
}

function Handover({ h }) {
  const list = (title, items) => items?.length > 0 && (
    <>
      <div className="muted small">{title}</div>
      <ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </>
  );
  return (
    <div className="panel">
      <div className="muted small">AI handover from the chat (check before acting)</div>
      <p><b>{h.summary}</b></p>
      {h.timing && <div>When: {h.timing}</div>}
      {h.budget && <div>Budget: {h.budget}</div>}
      {h.price && <div>{h.price}</div>}
      {list('Details', h.details)}
      {list('Confirm with the resident', h.open_questions)}
      {list('Suggested next steps', h.next_actions)}
    </div>
  );
}

function AssignModal({ r, client, onClose, onDone }) {
  const [categoryId, setCategoryId] = useState(r.category_id || '');
  const [q, setQ] = useState('');
  const cats = useLoad(() => client.get('/assistant/categories'));
  const qs = new URLSearchParams({ ...(categoryId ? { categoryId } : {}), ...(q ? { q } : {}), societyId: r.society_id }).toString();
  const { data, loading } = useLoad(() => client.get(`/assistant/providers?${qs}`), [qs]);
  const [busy, run] = useAction();
  return (
    <Modal title="Assign a provider" onClose={onClose} wide>
      <div className="filters">
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">All categories</option>
          {cats.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
        </select>
        <input placeholder="Search name or rate card" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {loading ? <Loading /> : !data?.providers.length ? <p className="muted">No active providers match. Add one from "Add provider".</p> : (
        <div className="list">
          {data.providers.map((p) => (
            <div key={p.id} className={`list-item ${p.id === r.assigned_provider_id ? 'selected' : ''}`}>
              <div className="li-main">
                <b>{p.name}</b> {p.flagged && <span className="badge st-escalated">Flagged</span>}
                <div className="small">★ {Number(p.rating_avg).toFixed(1)} ({p.rating_count}) · {p.jobs_count} jobs · {p.open_jobs} open now</div>
                <div className="muted small">{p.availability_note}</div>
                {p.tags && <div className="small">Does: {p.tags}</div>}
                <div className="muted small">{p.rate_card}</div>
                {p.last_jobs?.length > 0 && <div className="muted tiny">Last: {p.last_jobs.map((j) => j.title).join(' · ')}</div>}
              </div>
              <button className="btn primary small" disabled={busy || p.id === r.assigned_provider_id}
                onClick={async () => { if (await run(() => client.post(`/assistant/requests/${r.id}/assign`, { providerId: p.id }), `Assigned ${p.name}`)) onDone(); }}>
                {p.id === r.assigned_provider_id ? 'Assigned' : 'Assign'}
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function StatusModal({ r, to, client, onClose, onDone }) {
  const [note, setNote] = useState('');
  const orderTotal = (r.order_items || []).filter((l) => !l.unavailable).reduce((t, l) => t + Number(l.price) * l.qty, 0);
  const [cash, setCash] = useState(to === 'completed' && orderTotal ? String(orderTotal) : '');
  const [busy, run] = useAction();
  const needsReason = to === 'cancelled';
  return (
    <Modal title={`Mark as ${STATUS_LABEL[to]}`} onClose={onClose}>
      <label className="field"><span>{needsReason ? 'Reason (shown to the resident) *' : 'Note (optional)'}</span>
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
      </label>
      {to === 'completed' && (
        <label className="field"><span>Cash collected by provider/Assistant (₹, optional)</span>
          <input inputMode="numeric" value={cash} onChange={(e) => setCash(e.target.value)} />
        </label>
      )}
      <button className="btn primary block" disabled={busy || (needsReason && !note.trim())}
        onClick={async () => { if (await run(() => client.post(`/assistant/requests/${r.id}/status`, { status: to, note, cashCollected: cash }), 'Status updated')) onDone(); }}>
        Confirm
      </button>
    </Modal>
  );
}

function CustomPanel({ r, client, act, busy }) {
  const [cost, setCost] = useState(r.quote_cost ?? '');
  const [premium, setPremium] = useState(r.quote_premium ?? '');
  const [note, setNote] = useState(r.quote_note || '');
  const [declineReason, setDeclineReason] = useState('');
  const [suggest, setSuggest] = useState(null);

  useEffect(() => {
    if (cost === '') return undefined;
    const t = setTimeout(() => client.get(`/assistant/requests/${r.id}/premium?cost=${Number(cost) || 0}`).then(setSuggest).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [cost, client, r.id]);

  const [revising, setRevising] = useState(false);
  const fromChat = r.quote_source === 'ai' && r.quote_status === 'accepted';
  if (['completed', 'declined', 'cancelled'].includes(r.status)) {
    return r.quote_status !== 'none' ? (
      <div className="panel"><div className="muted small">Price</div>{Number(r.quote_cost) > 0 ? `${rupees(r.quote_cost)} + ` : ''}service charge {rupees(r.quote_premium)} · {fromChat ? 'agreed in the chat' : r.quote_status}</div>
    ) : null;
  }
  return (
    <div className="panel custom-panel">
      <b>Custom request</b>
      {fromChat && (
        <p className="ok-note">Service charge {rupees(r.quote_premium)} agreed in the chat ({(r.quote_note || '').replace(/^Shown in the chat: /, '')}). Purchases on the way are paid at actual cost: coordinate them with the resident. Call them if anything needs confirming, then get it done.</p>
      )}
      {r.quote_status === 'sent' && <p className="attention">Price sent: waiting for the resident ({Number(r.quote_cost) > 0 ? `${rupees(r.quote_cost)} + ` : ''}{rupees(r.quote_premium)})</p>}
      {r.quote_status === 'accepted' && !fromChat && <p className="ok-note">Resident accepted {Number(r.quote_cost) > 0 ? `${rupees(r.quote_cost)} + ` : ''}{rupees(r.quote_premium)}. Get it done, then mark Completed.</p>}
      {r.quote_status === 'rejected' && <p className="muted">Resident rejected the price.</p>}
      {fromChat && !revising && <button className="btn ghost small" onClick={() => setRevising(true)}>Revise price</button>}
      {r.quote_status === 'none' || (fromChat && revising) ? (
        <>
          <div className="row">
            <label className="field"><span>Expected purchase cost (₹, 0 if none)</span><input inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} /></label>
            <label className="field"><span>Habrio service charge (₹)</span><input inputMode="numeric" value={premium} onChange={(e) => setPremium(e.target.value)} /></label>
          </div>
          {suggest?.rule && <p className="muted small">Suggested premium: {rupees(suggest.premium)} ({suggest.rule.name}) <button className="btn link small" onClick={() => setPremium(suggest.premium)}>Use</button></p>}
          <label className="field"><span>Note for the resident</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What we'll do and by when" /></label>
          <div className="row wrap">
            <button className="btn primary" disabled={busy || cost === '' || premium === ''} onClick={() => act(() => client.post(`/assistant/requests/${r.id}/quote`, { cost, premium, note }), 'Price sent to the resident')}>{fromChat ? 'Send revised price' : 'Send price'}</button>
            {!fromChat && <button className="btn ghost" disabled={busy} onClick={() => act(() => client.post(`/assistant/requests/${r.id}/feasibility`, { feasible: true }), 'Marked feasible')}>Mark feasible</button>}
          </div>
          <div className="row">
            <input placeholder="Reason it's not feasible (shown to resident)" value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} />
            <button className="btn ghost danger" disabled={busy || !declineReason.trim()} onClick={() => act(() => client.post(`/assistant/requests/${r.id}/feasibility`, { feasible: false, reason: declineReason }), 'Declined, no charge')}>Not feasible</button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/**
 * A delivery order. It went straight to the shop; the Assistant confirms it with them, adjusts anything they
 * cannot supply (the resident is told, with the new total), and marks it delivered.
 */
function OrderPanel({ r, client, act, busy, closed, onDelivered }) {
  const [editing, setEditing] = useState(null);
  const [note, setNote] = useState('');
  const lines = editing || r.order_items;
  const total = lines.filter((l) => !l.unavailable).reduce((t, l) => t + Number(l.price) * l.qty, 0);
  const set = (id, patch) => setEditing(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const save = async () => {
    if (await act(() => client.post(`/assistant/requests/${r.id}/order`, { lines: editing.map((l) => ({ id: l.id, qty: l.qty, unavailable: l.unavailable })), note }), 'Order updated; the resident has been told')) {
      setEditing(null);
      setNote('');
    }
  };
  return (
    <div className="panel">
      <div className="row between">
        <div className="muted small">Order{r.provider_name ? ` for ${r.provider_name}` : ''}{r.preferred_provider_id && r.preferred_provider_id === r.assigned_provider_id ? ' (sent automatically)' : ''}</div>
        {!closed && !editing && <button className="btn link small" onClick={() => setEditing(r.order_items.map((l) => ({ ...l })))}>Adjust items</button>}
      </div>
      {lines.map((l) => (
        <div key={l.id} className="row between" style={l.unavailable ? { opacity: 0.55, textDecoration: editing ? 'none' : 'line-through' } : null}>
          {editing ? (
            <span className="row">
              <label className="check"><input type="checkbox" checked={!l.unavailable} onChange={(e) => set(l.id, { unavailable: !e.target.checked })} /> In stock</label>
              <input type="number" min="1" max="99" style={{ width: 64 }} aria-label={`Quantity of ${l.name}`} value={l.qty} disabled={l.unavailable} onChange={(e) => set(l.id, { qty: Math.max(1, Number(e.target.value) || 1) })} />
              <span>{l.name} <span className="muted small">{l.unit}</span></span>
            </span>
          ) : <span>{l.qty} × {l.name} <span className="muted small">{l.unit}{l.unavailable ? ' · not available' : ''}</span></span>}
          <span>{rupees(Number(l.price) * l.qty)}</span>
        </div>
      ))}
      <div className="row between"><b>Item total</b><b>{rupees(total)}</b></div>
      {r.order_note && <p className="small">Resident's note: {r.order_note}</p>}
      {editing ? (
        <>
          <input placeholder="Message for the resident (optional), e.g. Shop has Amul instead, same price" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row">
            <button className="btn primary small" disabled={busy} onClick={save}>Save and tell the resident</button>
            <button className="btn ghost small" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </>
      ) : !closed && (
        <>
          <p className="muted small">{r.status === 'assigned' ? 'Call or WhatsApp the shop to confirm everything is in stock. If something is missing, adjust the items: the resident is told.' : r.status === 'in_progress' ? 'The shop confirmed. Mark it delivered when it reaches the resident.' : ''}</p>
          <div className="row wrap">
            {['created', 'assigned'].includes(r.status) && r.assigned_provider_id && (
              <button className="btn primary small" disabled={busy} onClick={() => act(() => client.post(`/assistant/requests/${r.id}/status`, { status: 'in_progress', note: 'Shop confirmed the order' }), 'Marked as confirmed by the shop')}>Shop confirmed</button>
            )}
            {r.status === 'in_progress' && <button className="btn primary small" disabled={busy} onClick={onDelivered}>Delivered</button>}
          </div>
        </>
      )}
    </div>
  );
}

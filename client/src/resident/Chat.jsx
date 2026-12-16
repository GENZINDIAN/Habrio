// The resident's chat with Habrio. A natural conversation: Habrio works out what is needed, asks only
// what is still missing, then shows a booking card that is already filled in. Other endings: nearby places,
// a custom request, a "not offered" note, an emergency banner.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { Icon, Options, Fields, Sheet, ShopList } from './parts.jsx';
import { Photos, PhotoPicker, useAction, useLoad, Loading, ErrorNote, toast } from '../shared/ui.jsx';
import { Categories } from './Home.jsx';

const SHOWN = ['service', 'custom', 'self_service', 'not_offered', 'emergency'];

export default function Chat() {
  const { client } = useSession();
  const { id } = useParams(); // an earlier chat opened from the home screen; none = the latest chat
  const location = useLocation();
  const navigate = useNavigate();
  const { data, error, loading, setData } = useLoad(() => client.get(`/resident/conversation${id ? `?id=${id}` : ''}`), [id]);
  const home = useLoad(() => client.get('/resident/home'));
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [thinking, setThinking] = useState(false);
  const bottom = useRef(null);
  const input = useRef(null);

  // Follow the conversation. A tall answer (a booking card) is shown from its top.
  useEffect(() => {
    if (!data?.messages?.length) return;
    const el = bottom.current;
    const turn = !thinking && el?.previousElementSibling;
    if (turn && turn.offsetHeight > el.parentElement.clientHeight) turn.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else el?.scrollIntoView({ behavior: 'smooth' });
  }, [data?.messages?.length, thinking]);

  const send = async (msgText = text, msgPhotos = photos, hint) => {
    if (thinking || (!msgText.trim() && !msgPhotos.length)) return;
    const optimistic = { id: `tmp-${Date.now()}`, sender: 'resident', body: msgText, attachments: msgPhotos };
    setData((d) => ({ ...d, messages: [...d.messages, optimistic] }));
    setText('');
    setPhotos([]);
    setThinking(true);
    try {
      const r = await client.post('/resident/chat', { text: msgText, photos: msgPhotos, hint, conversationId: data.conversation.id });
      setData((d) => ({
        ...d,
        // the emergency alert also marks the AI message as raised, so replace it in place
        messages: [...d.messages.filter((m) => m.id !== optimistic.id && !r.messages.some((n) => n.id === m.id)), ...r.messages],
      }));
    } catch (e) {
      toast(e.message, 'err');
      setData((d) => ({ ...d, messages: d.messages.filter((m) => m.id !== optimistic.id) }));
      setText(msgText);
      setPhotos(msgPhotos);
    } finally {
      setThinking(false);
    }
  };

  // A message typed on the home screen arrives with the chat: send it once the chat has loaded
  const firstSent = useRef(false);
  useEffect(() => {
    const first = location.state?.first;
    if (!first || !data || firstSent.current || String(data.conversation.id) !== String(id)) return;
    firstSent.current = true;
    navigate(location.pathname, { replace: true, state: null });
    send(first.text, first.photos || [], first.hint);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, id]);

  const newChat = async () => {
    const r = await client.post('/resident/conversation/new');
    navigate(`/resident/chat/${r.conversation.id}`);
  };

  // After a request is raised, mark the message and add the system note
  const onRaised = (messageId, request) => {
    setData((d) => ({
      ...d,
      messages: [
        ...d.messages.map((m) => (m.id === messageId ? { ...m, request_id: request.id } : m)),
        { id: `sys-${request.id}`, sender: 'system', body: `${request.type === 'custom' ? 'Custom request' : 'Booking'} ${request.code} created. Our Assistant will pick it up shortly.`, request_id: request.id },
      ],
    }));
  };

  const [picking, setPicking] = useState(null);

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const messages = data.messages;
  const areas = home.data?.areas || [];
  const last = messages[messages.length - 1];
  const hint = last?.ai_outcome === 'follow_up' ? last.ai_payload?.input_hint : null;
  // A card is out of date once a later message about the same need shows a newer one
  const replaced = new Set();
  let open = [];
  for (const m of messages) {
    if (m.sender === 'system' || m.ai_payload?.new_topic) open = [];
    if (SHOWN.includes(m.ai_outcome)) {
      open.forEach((id) => replaced.add(id));
      open = [m.id];
    }
  }
  // Something else the resident mentioned, offered right after a request was raised
  const raisedFrom = last?.sender === 'system' ? messages.find((m) => m.request_id === last.request_id && m.sender === 'ai') : null;
  const queue = raisedFrom?.ai_payload?.queue || [];

  return (
    <div className="chat-screen">
      <div className="chat-bar">
        <Link to="/resident" className="back"><Icon name="back" size={16} /> Home</Link>
      </div>
      <div className="chat-scroll">
        {messages.length === 0 && <Welcome areas={areas} onPick={setPicking} onSend={(t) => send(t, [])} />}
        {messages.map((m, i) => (
          <Message key={m.id} m={m} client={client} onRaised={onRaised}
            onSend={(t, h) => send(t, [], h)} onPhotos={(urls) => send(text, urls)} onType={() => input.current?.focus()}
            isLast={i === messages.length - 1} replaced={replaced.has(m.id)} />
        ))}
        {queue.length > 0 && !thinking && (
          <div className="queue">
            <small>You also mentioned</small>
            {queue.map((n) => (
              <button key={n.summary} className="suggest" onClick={() => send(n.summary, [], n.pc ? { pc: n.pc } : undefined)}>{n.summary}<Icon name="arrow" size={14} /></button>
            ))}
          </div>
        )}
        {thinking && <div className="msg ai typing"><span /><span /><span /></div>}
        <div ref={bottom} />
      </div>
      <div className="composer">
        {messages.length > 0 && <button className="new-chat" onClick={newChat}><Icon name="plus" size={14} /> New chat</button>}
        <form onSubmit={(e) => { e.preventDefault(); send(); }}>
          <PhotoPicker client={client} value={photos} onChange={setPhotos} label="" />
          <input ref={input} value={text} placeholder={hint ? `e.g. ${hint.replace(/^e\.g\.?,?\s*/i, '')}` : 'Tell Habrio what you need…'} onChange={(e) => setText(e.target.value)} />
          <button className="send" aria-label="Send" disabled={thinking || (!text.trim() && !photos.length)}><Icon name="send" /></button>
        </form>
      </div>
      {picking && (
        <Sheet title={`${picking.icon} ${picking.name}`} onClose={() => setPicking(null)}>
          <Options options={picking.types.map((t) => ({ label: t.name, code: t.code }))}
            onPick={(label) => { setPicking(null); send(label, [], { pc: picking.types.find((t) => t.name === label)?.code }); }}
            onType={() => { setPicking(null); input.current?.focus(); }} />
        </Sheet>
      )}
    </div>
  );
}

function Welcome({ areas, onPick, onSend }) {
  const { user } = useSession();
  return (
    <div className="welcome">
      <h1>Hi {user.name.split(' ')[0]},<br />what can I sort out?</h1>
      <p>Type it, send a photo, or start below. Anything else, just ask.</p>
      <Categories areas={areas} onPick={onPick} />
      <section>
        <h4>Try asking</h4>
        {['My kitchen tap is leaking', 'I need a part-time maid', 'Can someone get my shoes repaired?'].map((t) => (
          <button key={t} className="suggest" onClick={() => onSend(t)}>{t}<Icon name="arrow" size={14} /></button>
        ))}
      </section>
    </div>
  );
}

function Message({ m, client, onRaised, onSend, onPhotos, onType, isLast, replaced }) {
  const navigate = useNavigate();
  if (m.sender === 'resident') {
    return (
      <div className="msg mine">
        {m.body}
        <Photos urls={m.attachments} small />
      </div>
    );
  }
  if (m.sender === 'system') {
    return (
      <div className="system-note">
        <Icon name="check" size={14} /> {m.body} {m.request_id && <Link to={`/resident/requests/${m.request_id}`}>Track</Link>}
      </div>
    );
  }
  const p = m.ai_payload || {};
  const asking = m.ai_outcome === 'follow_up';
  const options = (p.quick_replies || []).map((label) => ({ label }));
  const tapped = (label) => { const pc = p.pending?.options?.find((o) => o.label === label)?.pc; onSend(label, pc ? { pc } : undefined); };
  return (
    <div className="ai-turn">
      <div className="msg ai">
        {m.body}
        {String(p.engine || '').includes('fallback') && <small>Simple matching (AI is off)</small>}
      </div>
      {replaced && !m.request_id ? <div className="soft">Updated below</div> : (
        <>
          {m.ai_outcome === 'service' && <BookingCard m={m} client={client} onRaised={onRaised} />}
          {m.ai_outcome === 'self_service' && <SelfService m={m} client={client} onRaised={onRaised} />}
          {m.ai_outcome === 'custom' && <CustomCard m={m} client={client} onRaised={onRaised} />}
          {m.ai_outcome === 'not_offered' && <NotOffered m={m} client={client} onRaised={onRaised} onSend={onSend} />}
          {m.ai_outcome === 'emergency' && <Emergency m={m} />}
        </>
      )}
      {m.ai_outcome === 'out_of_scope' && <div className="soft">Outside Habrio</div>}
      {m.ai_outcome === 'chat' && p.action && <button className="cta ghost" onClick={() => navigate(p.action.to)}>{p.action.label}</button>}
      {asking && m.shops?.length > 0 && !m.request_id && <ShopList shops={m.shops} query={`&messageId=${m.id}`} />}
      {isLast && (asking || options.length > 0) && (
        <Options options={options} onPick={tapped} onType={onType}>
          {p.ask_photo && <div className="ask-photo"><PhotoPicker client={client} value={[]} onChange={onPhotos} label="Upload a photo or list" /></div>}
        </Options>
      )}
    </div>
  );
}

function Raised({ id }) {
  return <div className="raised">✓ Request raised · <Link to={`/resident/requests/${id}`}>Track it</Link></div>;
}

const isEmpty = (v) => v === undefined || v === null || String(v).trim() === '' || (Array.isArray(v) && !v.some((x) => String(x).trim()));
const isoDay = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86400000));

/** A value as a person would read it: "Today", "Tomorrow", a list joined with commas. */
function readable(f, v) {
  if (f.type === 'date') {
    if (v === isoDay(0)) return 'Today';
    if (v === isoDay(1)) return 'Tomorrow';
    return new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** The booking, already filled in. Only what is still needed is asked; everything else is one tap to change. */
function BookingCard({ m, client, onRaised }) {
  const p = m.ai_payload;
  const schema = m.card_schema || [];
  const photoField = schema.find((f) => f.type === 'photo');
  const [card, setCard] = useState(() => ({ ...p.card, ...(photoField && p.photos?.length ? { [photoField.key]: p.photos } : {}) }));
  // Where each field sits is decided when the card appears, so a field does not jump into the summary while it is typed in
  const missingNow = (c) => schema.filter((f) => f.required && f.type !== 'photo' && isEmpty(c[f.key])).map((f) => f.key);
  const [layout, setLayout] = useState(() => ({ ask: missingNow(card), more: schema.filter((f) => !f.required && isEmpty(card[f.key])).map((f) => f.key) }));
  const [editing, setEditing] = useState(false);
  const [busy, run] = useAction();
  const [showCustom, setShowCustom] = useState(false);
  const mech = m.mechanism || p.mechanism;
  // Provider found on request: the Assistant searches first, so this is a request, not a booking
  const request = mech?.behaviour === 'provider_request';
  if (m.request_id) return <Raised id={m.request_id} />;

  const placed = new Set([...layout.ask, ...layout.more]);
  const filled = schema.filter((f) => f.type !== 'photo' && !placed.has(f.key) && !isEmpty(card[f.key]));
  const needed = schema.filter((f) => layout.ask.includes(f.key));
  const optional = schema.filter((f) => layout.more.includes(f.key));
  const ready = missingNow(card).length === 0;
  const toggleEditing = () => {
    // Something emptied while editing becomes a field to fill in, not a gap in the summary
    if (editing) setLayout((l) => ({ ask: [...new Set([...l.ask, ...missingNow(card)])], more: l.more }));
    setEditing(!editing);
  };

  const submit = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: 'booking', categoryId: p.category_id, messageId: m.id, cardData: card, photos: p.photos || [],
      title: p.title || undefined,
    }), request ? 'Request sent' : 'Booking created');
    if (r) onRaised(m.id, r.request);
  };
  if (showCustom) return <CustomCard m={{ ...m, ai_payload: { ...p, custom_brief: p.custom_brief || card.problem || card.issue || card.need || m.body } }} client={client} onRaised={onRaised} />;
  return (
    <div className="bk">
      <div className="bk-head">
        <div><small>{p.category_name}{p.subcategory ? ` · ${p.subcategory}` : ''}</small><b>{p.title || p.category_name}</b></div>
        {p.urgency === 'urgent' && <span className="urgent">Urgent</span>}
      </div>

      {editing ? (
        <Fields schema={schema} value={card} onChange={setCard} client={client} />
      ) : (
        <>
          {filled.length > 0 && (
            <dl className="bk-sum">
              {filled.map((f) => <div key={f.key}><dt>{f.label.replace(/\?$/, '')}</dt><dd>{readable(f, card[f.key])}</dd></div>)}
            </dl>
          )}
          {photoField && !placed.has(photoField.key) && card[photoField.key]?.length > 0 && <Photos urls={card[photoField.key]} small />}
          {needed.length > 0 && <Fields schema={needed} value={card} onChange={setCard} client={client} />}
          {optional.length > 0 && (
            <details className="bk-more">
              <summary>Add more details (optional)</summary>
              <Fields schema={optional} value={card} onChange={setCard} client={client} />
            </details>
          )}
        </>
      )}

      {m.card_note && <div className="bk-note">{m.card_note}{mech?.response ? ` ${mech.response}.` : ''}</div>}
      {m.pricing && <div className="bk-price"><b>Price</b> {m.pricing}</div>}
      <button className="cta" disabled={busy || !ready} onClick={submit}>{busy ? 'Sending…' : !ready ? 'Fill in the details above' : request ? 'Send request' : 'Confirm booking'}</button>
      <div className="bk-links">
        <button className="linkish" onClick={toggleEditing}>{editing ? 'Done editing' : 'Change something'}</button>
        <button className="linkish" onClick={() => setShowCustom(true)}>Not right? Ask the Habrio team</button>
      </div>
    </div>
  );
}

function SelfService({ m, client, onRaised }) {
  const p = m.ai_payload;
  // Closed at this hour, or a situation the team should handle: the custom request opens straight away
  const [asking, setAsking] = useState(Boolean(p.custom_first));
  const fee = p.mechanism?.behaviour === 'self_serve' ? p.mechanism.fee : null;
  if (m.request_id) return <Raised id={m.request_id} />;
  return (
    <div className="bk">
      <div className="bk-head"><b>Nearby places</b></div>
      <ul className="places">
        {p.places.map((pl) => (
          <li key={pl.id}>
            <b>{pl.name}</b>
            <div className="soft">{pl.distance_m != null ? `${pl.distance_m} m · ` : ''}{pl.timings}{pl.delivers ? ' · delivers' : ''}</div>
          </li>
        ))}
      </ul>
      {asking
        ? <CustomCard m={m} client={client} onRaised={onRaised} assist />
        : <button className="linkish" onClick={() => setAsking(true)}>Rather not go? A Habrio Assistant can do it{fee ? ` for ₹${fee}` : ''}</button>}
    </div>
  );
}

function NotOffered({ m, client, onRaised, onSend }) {
  const p = m.ai_payload;
  const alt = p.not_offered?.alternative;
  const [asking, setAsking] = useState(false);
  if (m.request_id) return <Raised id={m.request_id} />;
  return (
    <div className="bk">
      <div className="bk-head"><b>Not something Habrio does right now</b></div>
      {alt && <p className="soft">Closest thing we do offer: {alt.name}</p>}
      {asking
        ? <CustomCard m={m} client={client} onRaised={onRaised} />
        : <button className="linkish" onClick={() => setAsking(true)}>Ask the Habrio team to help anyway</button>}
    </div>
  );
}

function Emergency({ m }) {
  const e = m.ai_payload.emergency;
  if (!e) return null;
  return (
    <div className="emergency" role="alert">
      <b>{e.headline}</b>
      <div className="calls">
        {e.numbers.map((n) => <a key={n.number} className="call" href={`tel:${n.number}`}>📞 {n.label} · {n.number}</a>)}
      </div>
      <ol>{e.steps.map((s) => <li key={s}>{s}</li>)}</ol>
    </div>
  );
}

function CustomCard({ m, client, onRaised, assist = false }) {
  const p = m.ai_payload;
  const [brief, setBrief] = useState(p.custom_brief || '');
  const [photos, setPhotos] = useState(p.photos || []);
  const [busy, run] = useAction();
  if (m.request_id) return <Raised id={m.request_id} />;
  const submit = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: 'custom', brief, photos, messageId: m.id, title: p.title || brief.slice(0, 60), assist,
    }), 'Custom request raised');
    if (r) onRaised(m.id, r.request);
  };
  const mins = p.response_minutes || 120;
  return (
    <div className="bk">
      <div className="bk-head"><b>Custom request for the Habrio team</b></div>
      <label className="field"><span>What should the team do?</span>
        <textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} />
      </label>
      <PhotoPicker client={client} value={photos} onChange={setPhotos} />
      <p className="soft">
        The team replies within about {mins >= 60 ? `${Math.round(mins / 60)} hour${mins >= 120 ? 's' : ''}` : `${mins} minutes`} in working hours
        and may call you. {assist && p.mechanism?.fee ? `A Habrio Assistant does this for ₹${p.mechanism.fee}.` : p.mechanism?.behaviour === 'custom_request' && p.mechanism.fee_note ? `${p.mechanism.fee_note}.` : 'The service charge is confirmed before we start.'} You pay only if it is done.
      </p>
      <button className="cta" disabled={busy || !brief.trim()} onClick={submit}>{busy ? 'Sending…' : 'Raise custom request'}</button>
    </div>
  );
}

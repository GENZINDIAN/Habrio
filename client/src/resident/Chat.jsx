// The resident's chat with Habrio. A natural conversation: the resident types, and under Habrio's question there
// may be a few suggestion chips, like the follow-ups in Claude or Gemini, only when they help answer it. The booking
// card appears only when the resident asks for it, already filled in; the go-ahead chip shows only when it is clear
// they want it. One message can hold several needs: a cart for each shop and places to go come at once, anything
// that needs a conversation comes one at a time ("Next: …"). Other endings: nearby places (with their prices), a
// custom request for a Habrio Assistant, a note about a service Habrio does not offer (yet), an emergency banner.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { Icon, Options, Fields, Sheet, ShopList, money, writeCart } from './parts.jsx';
import { Photos, PhotoPicker, useAction, useLoad, Loading, ErrorNote, toast } from '../shared/ui.jsx';
import { Categories } from './Home.jsx';

const SHOWN = ['service', 'custom', 'self_service', 'cart', 'not_offered', 'emergency'];

/**
 * Which earlier cards a newer one replaces ("Updated below"): only a card for the same need, or a cart from the same
 * shop. One message can hold several needs, so a cart from the kirana store never hides the one from the fish shop.
 * Chats from before needs were tracked fall back to: a newer card replaces the older ones of the same topic.
 */
function replacedCards(messages) {
  const replaced = new Set();
  const bySlot = new Map();
  let legacy = [];
  for (const m of messages) {
    const p = m.ai_payload || {};
    if (m.sender === 'system' || p.new_topic) legacy = [];
    if (!SHOWN.includes(m.ai_outcome)) continue;
    const slot = m.ai_outcome === 'cart' && p.cart?.shop ? `shop:${p.cart.shop.id}` : p.need?.id ? `need:${p.need.id}` : null;
    if (!slot) {
      legacy.forEach((id) => replaced.add(id));
      legacy = [m.id];
      continue;
    }
    if (bySlot.has(slot)) replaced.add(bySlot.get(slot));
    bySlot.set(slot, m.id);
  }
  return replaced;
}

/** What a chip sends with its words: a provider category, a go-ahead, or the next need waiting. */
const hintFor = (c) => (c.kind === 'next' ? { need: c.need, pc: c.pc } : ['card', 'assist', 'custom'].includes(c.kind) ? { action: c.kind } : c.pc ? { pc: c.pc } : undefined);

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

  // After a request is raised, mark the message and add the note the server wrote for it
  const onRaised = (messageId, request, note) => {
    setData((d) => ({
      ...d,
      messages: [
        ...d.messages.map((m) => (m.id === messageId ? { ...m, request_id: request.id } : m)),
        { id: `sys-${request.id}`, sender: 'system', body: note || `Request ${request.code} created. Our Assistant will pick it up shortly.`, request_id: request.id },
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
  const photoAsked = last?.ai_outcome === 'follow_up' && last.ai_payload?.ask_photo;
  // A card is out of date once a later message about the same need (or from the same shop) shows a newer one
  const replaced = replacedCards(messages);
  // Chips under the latest message only: Habrio's suggestions, or after an order or booking, the next need waiting
  const latestAi = [...messages].reverse().find((m) => m.sender === 'ai');
  const chips = thinking ? []
    : last?.sender === 'ai' && !last.request_id ? [...(last.ai_payload?.suggestions || []), ...(last.ai_payload?.actions || []).map((a) => ({ ...a, kind: a.kind || 'card' }))]
      : last?.sender === 'system' && latestAi?.ai_payload?.queue?.length ? [nextChip(latestAi.ai_payload.queue[0])] : [];

  return (
    <div className="chat-screen">
      <div className="chat-bar">
        <Link to="/resident" className="back"><Icon name="back" size={16} /> Home</Link>
      </div>
      <div className="chat-scroll">
        {messages.length === 0 && <Welcome areas={areas} onPick={setPicking} />}
        {messages.map((m) => (
          <Message key={m.id} m={m} client={client} onRaised={onRaised} onSend={(t, h) => send(t, [], h)} replaced={replaced.has(m.id)} />
        ))}
        {chips.length > 0 && <Chips chips={chips} onSend={(t, h) => send(t, [], h)} />}
        {thinking && <div className="msg ai typing"><span /><span /><span /></div>}
        <div ref={bottom} />
      </div>
      <div className="composer">
        {messages.length > 0 && <button className="new-chat" onClick={newChat}><Icon name="plus" size={14} /> New chat</button>}
        <form onSubmit={(e) => { e.preventDefault(); send(); }}>
          <PhotoPicker client={client} value={photos} onChange={setPhotos} label="" />
          <input ref={input} value={text} aria-label="Message Habrio" onChange={(e) => setText(e.target.value)}
            placeholder={hint ? `e.g. ${hint.replace(/^e\.g\.?,?\s*/i, '')}` : photoAsked ? 'Type it, or send a photo with 📷' : 'Tell Habrio what you need…'} />
          <button className="send" aria-label="Send" disabled={thinking || (!text.trim() && !photos.length)}><Icon name="send" /></button>
        </form>
      </div>
      {picking && (
        <Sheet title={`${picking.icon} ${picking.name}`} onClose={() => setPicking(null)}>
          <Options options={picking.types.map((t) => ({ label: t.name, code: t.code }))}
            onPick={(label) => { setPicking(null); send(label, [], { pc: picking.types.find((t) => t.name === label)?.code }); }} />
        </Sheet>
      )}
    </div>
  );
}

function Welcome({ areas, onPick }) {
  const { user } = useSession();
  return (
    <div className="welcome">
      <h1>Hi {user.name.split(' ')[0]},<br />what can I sort out?</h1>
      <p>Type it in your own words, or send a photo. You can also start from a category below.</p>
      <Categories areas={areas} onPick={onPick} />
    </div>
  );
}

/** "Next: a cook": the next need the resident mentioned, offered once the one before it is done ("need a cook" → "a cook"). */
const nextChip = (n) => {
  const what = String(n.summary || '').replace(/^\s*(i\s+)?(also\s+)?(need|want|would like|am looking for|looking for|require|get me|get|book|find|order)\s+(to\s+)?/i, '').trim();
  return { label: `Next: ${what.length > 32 ? `${what.slice(0, 31).trim()}…` : what || 'the next one'}`, kind: 'next', need: n.id, pc: n.pc };
};

/**
 * Suggestion chips under Habrio's latest message, like the follow-ups in Claude or Gemini: tap one to say it, or
 * just type. A go-ahead ("Yes, book it") stands out a little; "Next: …" leads on to the next need.
 */
function Chips({ chips, onSend }) {
  return (
    <div className="chip-row" role="group" aria-label="Suggested replies">
      {chips.map((c) => (
        <button key={`${c.kind}-${c.label}`} type="button" className={`chip-s${['card', 'custom', 'assist'].includes(c.kind) ? ' go' : c.kind === 'next' ? ' next' : ''}`}
          onClick={() => onSend(c.label, hintFor(c))}>
          {c.label}{c.kind === 'next' && <Icon name="arrow" size={14} />}
        </button>
      ))}
    </div>
  );
}

/** Habrio's words: short paragraphs, and lines starting with "• " shown as a list. */
function Words({ text }) {
  const blocks = [];
  const item = (t) => { const last = blocks.at(-1); if (last?.items) last.items.push(t); else blocks.push({ items: [t] }); };
  for (const line of String(text || '').split('\n')) {
    const bullet = line.match(/^\s*(?:[•\-*]|\d+[.)])\s+(.*)$/);
    if (bullet) { item(bullet[1]); continue; }
    // "Is it: • the spout • the base" written on one line
    const [lead, ...rest] = line.split(/\s+•\s+/);
    if (lead.trim()) blocks.push({ text: lead.trim() });
    rest.forEach(item);
  }
  return blocks.map((b, i) => (b.items
    ? <ul key={i} className="said-list">{b.items.map((t, j) => <li key={j}>{t}</li>)}</ul>
    : <p key={i} className="said">{b.text}</p>));
}

function Message({ m, client, onRaised, onSend, replaced }) {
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
  return (
    <div className="ai-turn">
      {/* A second cart in the same answer comes without words of its own */}
      {(m.body || !SHOWN.includes(m.ai_outcome)) && (
        <div className="msg ai">
          <Words text={m.body} />
          {String(p.engine || '').includes('fallback') && <small>Simple matching (AI is off)</small>}
        </div>
      )}
      {replaced && !m.request_id ? <div className="soft">Updated below</div> : (
        <>
          {m.ai_outcome === 'service' && <BookingCard m={m} client={client} onRaised={onRaised} />}
          {m.ai_outcome === 'cart' && <CartPreview m={m} />}
          {m.ai_outcome === 'self_service' && <SelfService m={m} />}
          {m.ai_outcome === 'custom' && <CustomCard m={m} client={client} onRaised={onRaised} />}
          {m.ai_outcome === 'not_offered' && <NotOffered m={m} client={client} onRaised={onRaised} onSend={onSend} />}
          {m.ai_outcome === 'emergency' && <Emergency m={m} />}
        </>
      )}
      {m.ai_outcome === 'out_of_scope' && <div className="tag">Outside Habrio</div>}
      {p.gap?.handling === 'coming_soon' && <div className="tag soon">Coming soon to Habrio</div>}
      {p.gap?.handling === 'not_offered' && <div className="tag">Not something Habrio offers</div>}
      {m.ai_outcome === 'chat' && p.action && <button className="cta ghost" onClick={() => navigate(p.action.to)}>{p.action.label}</button>}
      {asking && m.shops?.length > 0 && !m.request_id && <ShopList shops={m.shops} query={`&messageId=${m.id}&chat=${m.conversation_id}`} />}
    </div>
  );
}

function Raised({ id, label = 'Request raised' }) {
  return <div className="raised">✓ {label} · <Link to={`/resident/requests/${id}`}>Track it</Link></div>;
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
  // A list order for a shop (no menu to pick from): it goes to the shop named here, or the Assistant picks one
  const order = mech?.behaviour === 'shop_delivery';
  if (m.request_id) return <Raised id={m.request_id} label={request ? 'Request sent' : order ? 'Order placed' : 'Booked'} />;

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
    }), request ? 'Request sent' : order ? 'Order sent' : 'Booking created');
    if (r) onRaised(m.id, r.request, r.note);
  };
  if (showCustom) return <CustomCard m={{ ...m, ai_payload: { ...p, custom_brief: p.custom_brief || card.problem || card.issue || card.need || m.body } }} client={client} onRaised={onRaised} />;
  return (
    <div className="bk">
      <div className="bk-head">
        <div><small>{p.category_name}{p.subcategory ? ` · ${p.subcategory}` : ''}{order && p.shop ? ` · from ${p.shop.name}` : ''}</small><b>{p.title || p.category_name}</b></div>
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
      <button className="cta" disabled={busy || !ready} onClick={submit}>{busy ? 'Sending…' : !ready ? 'Fill in the details above' : request ? 'Send request' : order ? 'Place order' : 'Confirm booking'}</button>
      <div className="bk-links">
        <button className="linkish" onClick={toggleEditing}>{editing ? 'Done editing' : 'Change something'}</button>
        <button className="linkish" onClick={() => setShowCustom(true)}>Not right? Ask the Habrio team</button>
      </div>
    </div>
  );
}

/** Nearby places: the answer itself. Nothing is booked; if the resident asks Habrio to do it instead, the chat makes it a custom request. */
function SelfService({ m }) {
  const p = m.ai_payload;
  if (m.request_id) return <Raised id={m.request_id} />;
  return (
    <div className="bk">
      <div className="bk-head"><b>Nearby places</b></div>
      <ul className="places">
        {p.places.map((pl) => <Place key={pl.id} pl={pl} />)}
      </ul>
      {p.mechanism?.message && <div className="bk-note">{p.mechanism.message}</div>}
    </div>
  );
}

function Place({ pl }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <b>{pl.name}</b>
      <div className="soft">{pl.distance_m != null ? `${pl.distance_m} m · ` : ''}{pl.timings}{pl.delivers ? ' · delivers' : ''}</div>
      {pl.items?.length > 0 && (
        <>
          <button className="linkish small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide prices' : `See prices (${pl.items.length})`}</button>
          {open && (
            <div className="price-list">
              {pl.items.map((i) => (
                <div key={`${i.section}-${i.name}`} className="line"><span>{i.name} <small>{i.unit}</small></span><b>{i.price !== null && i.price !== undefined ? money(i.price) : 'Ask there'}</b></div>
              ))}
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** Items Habrio found on a shop's menu for the list the resident typed. They review the cart in the store and order there. */
function CartPreview({ m }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const p = m.ai_payload;
  const c = p.cart;
  if (m.request_id) return <Raised id={m.request_id} label="Order placed" />;
  if (!c) return null;
  const review = () => {
    writeCart(user.id, c.shop.id, {
      items: Object.fromEntries(c.lines.map((l) => [l.id, l.qty])),
      note: c.not_found?.length ? `Also, if you have it: ${c.not_found.join(', ')}` : '',
    });
    // After the order the store comes back to this chat, where the other carts and the next need are
    navigate(`/resident/shops/${c.shop.id}?categoryId=${p.category_id || ''}&messageId=${m.id}&chat=${m.conversation_id}&review=1`);
  };
  return (
    <div className="bk cart-preview">
      <div className="bk-head">
        <div><small>Your cart</small><b>{c.shop.name}</b></div>
        {c.shop.distance_m != null && <span className="soft">{c.shop.distance_m} m away</span>}
      </div>
      {c.lines.map((l) => (
        <div key={l.id} className="line"><span>{l.qty} × {l.name} <small>{l.unit}</small></span><b>{money(l.price * l.qty)}</b></div>
      ))}
      <div className="line total"><span>Item total</span><b>{money(c.total)}</b></div>
      {c.not_found?.length > 0 && <p className="soft">Not on their menu: {c.not_found.join(', ')}. It goes to the shop as a note.</p>}
      <button className="cta" onClick={review}>Review cart and order</button>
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

/**
 * A custom request for a Habrio Assistant: the plan the AI wrote from the chat (editable), with the service
 * charge when the pricing guide covered it. Purchases on the way are paid at actual cost.
 */
function CustomCard({ m, client, onRaised }) {
  const p = m.ai_payload;
  const [brief, setBrief] = useState(p.custom_brief || '');
  const [photos, setPhotos] = useState(p.photos || []);
  const [busy, run] = useAction();
  if (m.request_id) return <Raised id={m.request_id} label="Request sent" />;
  const submit = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: 'custom', brief, photos, messageId: m.id, title: p.title || brief.slice(0, 60),
    }), 'Request sent to a Habrio Assistant');
    if (r) onRaised(m.id, r.request, r.note);
  };
  const mins = p.response_minutes || 120;
  const price = p.price;
  return (
    <div className="bk">
      <div className="bk-head">
        <div><small>Custom request{p.fulfil && p.category_name ? ` · ${p.category_name.replace(/\s*\(.*\)\s*$/, '')}` : ''}</small><b>{p.title || 'For a Habrio Assistant'}</b></div>
        {p.urgency === 'urgent' && <span className="urgent">Urgent</span>}
      </div>
      <label className="field"><span>What the Assistant will do</span>
        <textarea rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} />
      </label>
      <PhotoPicker client={client} value={photos} onChange={setPhotos} />
      <div className="bk-price">
        {price ? <><b>Service charge {money(price.amount)}</b> · {price.basis}</> : <b>The Assistant confirms the service charge with you before starting.</b>}
        <div className="soft">{p.mechanism?.behaviour === 'custom_request' && p.mechanism.message ? p.mechanism.message : 'Anything bought on the way is paid at actual cost; the Assistant coordinates it with you.'}</div>
      </div>
      <p className="soft">
        A Habrio Assistant picks it up within about {mins >= 60 ? `${Math.round(mins / 60)} hour${mins >= 120 ? 's' : ''}` : `${mins} minutes`} in working hours and calls you if anything needs confirming.
      </p>
      <button className="cta" disabled={busy || !brief.trim()} onClick={submit}>{busy ? 'Sending…' : 'Send to a Habrio Assistant'}</button>
    </div>
  );
}

// The resident's chat with Habrio. A natural conversation: the resident types, and under Habrio's question there
// may be a few suggestion chips, like the follow-ups in Claude or Gemini, only when they help answer it. The booking
// card opens only when the resident asks for it: the "Book now" chip, or "book me a plumber". It comes filled in, and
// what is still needed can be typed or picked on it: one card for every category (shared/card.jsx), with the details its
// fulfilment needs. A booking is in the chat once: when the conversation goes on its card folds into one line, a changed
// card comes up again at the bottom instead of the old one, and once confirmed it becomes "Booked" with a way to track it.
// A shop delivery is a store and a cart instead, places nearby are a list, an emergency a banner.
// One message can hold several needs: carts and places come at once, anything that needs a conversation comes one at a
// time ("Next: …").
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { Icon, ShopList, writeCart } from './parts.jsx';
import { Photos, PhotoPicker, StatusBadge, useAction, useLoad, Loading, ErrorNote, toast, rupees } from '../shared/ui.jsx';
import { CardHead, CardFields, plainName, stillNeeded } from '../shared/card.jsx';
import { isEmpty, readable } from '../../../server/lib/cards.js';

const SHOWN = ['service', 'custom', 'self_service', 'cart', 'emergency'];

/**
 * Which earlier cards are gone because a newer one took their place: only a card for the same need, or a cart from the
 * same shop. The card of another booking stays where it was left.
 */
function replacedCards(messages) {
  const replaced = new Set();
  const bySlot = new Map();
  for (const m of messages) {
    const p = m.ai_payload || {};
    if (!SHOWN.includes(m.ai_outcome)) continue;
    const slot = m.ai_outcome === 'cart' && p.cart?.shop ? `shop:${p.cart.shop.id}` : p.need?.id && `need:${p.need.id}`;
    if (!slot) continue;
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
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [thinking, setThinking] = useState(false);
  const bottom = useRef(null);
  const input = useRef(null);
  const draft = useRef(null); // what is filled in on the open booking card: sent along, so typing a detail does not lose it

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
      const r = await client.post('/resident/chat', { text: msgText, photos: msgPhotos, hint: draft.current ? { ...hint, draft: draft.current } : hint, conversationId: data.conversation.id });
      draft.current = null; // Habrio has it now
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

  // After a request is raised, its card gives way to the confirmation the server wrote, at the bottom of the chat
  const onRaised = (messageId, { request, message }) => {
    draft.current = null;
    setData((d) => ({
      ...d,
      messages: [
        ...d.messages.map((m) => (m.id === messageId ? { ...m, request_id: request.id } : m)),
        message,
      ],
    }));
  };

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const messages = data.messages;
  const last = messages[messages.length - 1];
  const hint = last?.ai_outcome === 'follow_up' ? last.ai_payload?.input_hint : null;
  const photoAsked = last?.ai_outcome === 'follow_up' && last.ai_payload?.ask_photo;
  // A card is out of date once a later message about the same need (or from the same shop) shows a newer one
  const replaced = replacedCards(messages);
  // How often the resident went on typing after each message: a card that is not the latest thing folds up
  const since = messages.map((_, i) => messages.slice(i + 1).filter((x) => x.sender === 'resident').length);
  // Chips under the latest message only: Habrio's suggestions, or after an order or booking, the next need waiting
  const latestAi = [...messages].reverse().find((m) => m.sender === 'ai');
  const chips = thinking ? []
    : last?.sender === 'ai' && !last.request_id ? last.ai_payload?.suggestions || []
      : last?.sender === 'system' && latestAi?.ai_payload?.queue?.length ? [nextChip(latestAi.ai_payload.queue[0])] : [];

  return (
    <div className="chat-screen">
      <div className="chat-bar">
        <Link to="/resident" className="back"><Icon name="back" size={16} /> Home</Link>
      </div>
      <div className="chat-scroll">
        {messages.length === 0 && <Welcome />}
        {messages.map((m, i) => (
          <Message key={m.id} m={m} since={since[i]} client={client} onRaised={onRaised} onSend={(t, h) => send(t, [], h)} onDraft={(d) => { draft.current = d; }} replaced={replaced.has(m.id)} />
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
    </div>
  );
}

function Welcome() {
  const { user } = useSession();
  return (
    <div className="welcome">
      <h1>Hi {user.name.split(' ')[0]},<br />what can I sort out?</h1>
      <p>Type it in your own words, or send a photo.</p>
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

function Message({ m, since, client, onRaised, onSend, onDraft, replaced }) {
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
    if (m.request && !m.request.emergency) return <Booked m={m} folded={since > 0} />;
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
      {/* Replaced by a newer card, or confirmed: it shows further down */}
      {!replaced && !(m.request_id && m.ai_outcome !== 'emergency') && (
        <>
          {['service', 'custom'].includes(m.ai_outcome) && <BookingCard m={m} since={since} client={client} onRaised={onRaised} onDraft={onDraft} onSend={onSend} />}
          {m.ai_outcome === 'cart' && <CartPreview m={m} />}
          {m.ai_outcome === 'self_service' && <SelfService m={m} />}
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

/** What each kind of card is called, what its button says when the admin has not written one, and what it is once sent. */
const KINDS = {
  live_booking: { sub: 'Booking', button: 'Confirm booking', done: 'Booked', title: 'Your booking is confirmed', track: 'Track booking' },
  provider_request: { sub: 'Request', button: 'Send request', done: 'Request sent', title: 'Your request is sent', track: 'Track request' },
  shop_delivery: { sub: 'Order', button: 'Place order', done: 'Order placed', title: 'Your order is placed', track: 'Track order' },
  custom_request: { sub: 'Custom request', button: 'Send to a Habrio Assistant', done: 'Request sent', title: 'Your request is sent', track: 'Track request' },
};

/** A card folded into one line, once the conversation has moved on. */
function Folded({ icon, title, tag, line, warn, action, ...rest }) {
  const body = (
    <>
      <span className="bk-ico" aria-hidden="true">{icon || '🏠'}</span>
      <span className="mini-text"><b>{title}{tag && <i>{tag}</i>}</b>{line && <small className={warn ? 'warn' : ''}>{line}</small>}</span>
      <span className="mini-go">{action} <Icon name="arrow" size={14} /></span>
    </>
  );
  return rest.to ? <Link className="mini done" to={rest.to}>{body}</Link> : <button type="button" className="mini" onClick={rest.onClick}>{body}</button>;
}

/** Confirmed: what was booked, what happens next, and the buttons to follow it. One line once the chat has moved on. */
function Booked({ m, folded }) {
  const r = m.request;
  const kind = KINDS[r.behaviour] || KINDS.live_booking;
  const to = `/resident/requests/${r.id}`;
  const name = r.category_name && !/custom request/i.test(r.category_name) ? plainName(r.category_name) : 'Habrio Assistant';
  const value = (k) => r.details.find((d) => d.key === k)?.value;
  const when = [value('preferred_date'), plainName(value('time_window'))].filter(Boolean).join(', ');
  if (folded) return <Folded to={to} icon={r.category_icon || '✨'} title={name} tag={r.status === 'created' ? kind.done : null} line={[r.status !== 'created' && STATUS_LINE[r.status], when, r.code].filter(Boolean).join(' · ')} action="Track" />;
  // The job itself and when it is: the rest is on the tracking page
  const job = r.details.filter((d) => !['preferred_date', 'time_window', 'notes', 'payment'].includes(d.key)).slice(0, 2);
  return (
    <div className="bk booked" role="status">
      <div className="booked-head">
        <span className="booked-tick"><Icon name="check" size={22} /></span>
        <div><b>{kind.title}</b><small>{name} · {r.code}</small></div>
        {r.status !== 'created' && <StatusBadge status={r.status} />}
      </div>
      <dl className="booked-what">
        {job.map((d) => <div key={d.key}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}
        {when && <div><dt>When</dt><dd>{when}</dd></div>}
        {r.provider_name && <div><dt>With</dt><dd>{r.provider_name}</dd></div>}
      </dl>
      <p className="booked-next">{m.body.replace(/^(Booking|Order|Request|Custom request) \S+ (created|raised)\. /, '')}</p>
      <div className="bk-foot booked-go">
        <Link className="cta" to={to}>{kind.track} <Icon name="arrow" size={16} /></Link>
        <div>
          {r.can_change && <Link className="cta ghost" to={`${to}?do=change`}>Change details</Link>}
          <Link className="cta ghost" to={`${to}?do=message`}>Message Assistant</Link>
        </div>
      </div>
    </div>
  );
}
const STATUS_LINE = { assigned: 'Provider assigned', quoted: 'Quote waiting for you', in_progress: 'In progress', completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled', escalated: 'Being looked into' };

const withinText = (mins) => (mins >= 60 ? `${Math.round(mins / 60)} hour${mins >= 120 ? 's' : ''}` : `${mins} minutes`);

/**
 * The booking card, for every category: who it is for on top, its details, the price, and one button. It comes filled in
 * from the chat and cannot be sent while something necessary is empty. Once the chat has moved on it folds into one line,
 * which opens it again; what was filled in stays.
 */
function BookingCard({ m, since, client, onRaised, onDraft, onSend }) {
  const p = m.ai_payload;
  const { fields = [] } = p;
  const custom = m.ai_outcome === 'custom';
  const kind = KINDS[custom ? 'custom_request' : m.mechanism?.behaviour] || KINDS.live_booking;
  const has = (k) => fields.some((f) => f.key === k);
  const [card, setCard] = useState(() => ({ ...p.card, ...(has('what') && p.custom_brief ? { what: p.custom_brief } : {}), ...(has('photos') && p.photos?.length ? { photos: p.photos } : {}) }));
  const [busy, run] = useAction();
  const [openedAt, setOpenedAt] = useState(null); // opened again by hand, until the next message

  const needed = stillNeeded(fields, card, p.photos);
  const change = (c) => { setCard(c); onDraft?.({ category_id: p.category_id, need: p.need?.id, message: m.id, card: c }); };
  const submit = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: custom ? 'custom' : 'booking', categoryId: p.category_id, messageId: m.id, cardData: card, brief: p.custom_brief || undefined, photos: card.photos || p.photos || [], title: p.title || undefined,
    }), kind.done);
    if (r) onRaised(m.id, r);
  };
  const own = p.category_name && !/custom request/i.test(p.category_name) ? plainName(p.category_name) : 'Habrio Assistant';
  const icon = own === 'Habrio Assistant' ? '✨' : m.category_icon;
  if (since > 0 && openedAt !== since) {
    const known = fields.filter((f) => f.required && !isEmpty(card[f.key])).map((f) => plainName(readable(f, card[f.key])));
    return <Folded icon={icon} title={own} tag="Not sent yet" warn={Boolean(needed)} line={needed ? `Still needed: ${needed}` : known.join(' · ')} action="Open" onClick={() => setOpenedAt(since)} />;
  }
  return (
    <div className="bk">
      <CardHead icon={icon} title={own} urgent={p.urgency === 'urgent'} side={since > 0 && <button type="button" className="linkish" onClick={() => setOpenedAt(null)}>Close</button>}
        sub={[kind.sub, p.subcategory && plainName(p.subcategory) !== own && p.subcategory, p.shop && `from ${p.shop.name}`].filter(Boolean).join(' · ')} />
      <CardFields fields={fields} value={card} onChange={change} client={client} />
      <div className="bk-info">
        {custom
          ? <p><b>Service charge{p.price ? ` ${rupees(p.price.amount)}` : ''}</b> {p.price ? p.price.basis : 'The Assistant confirms it with you before starting.'}</p>
          : m.pricing && <p><b>Price</b> {m.pricing}</p>}
        {m.mechanism?.message && <p>{m.mechanism.message}{!custom && m.mechanism.response ? ` ${m.mechanism.response}.` : ''}</p>}
        {custom && <p>Picked up within about {withinText(p.response_minutes || 120)} in working hours.</p>}
      </div>
      <div className="bk-foot">
        {needed && <p className="bk-missing">Still needed: {needed}</p>}
        <button className="cta" disabled={busy || Boolean(needed)} onClick={submit}>{busy ? 'Sending…' : p.confirm_label || kind.button}</button>
        {!custom && <button className="linkish" onClick={() => onSend('Talk to a Habrio Assistant')}>Not right? Talk to a Habrio Assistant</button>}
      </div>
    </div>
  );
}

/** Nearby places: the answer itself. Nothing is booked; if the resident asks Habrio to do it instead, the chat makes it a custom request. */
function SelfService({ m }) {
  const p = m.ai_payload;
  return (
    <div className="bk">
      <CardHead icon={m.category_icon || '📍'} title={p.category_name ? plainName(p.category_name) : 'Nearby places'} sub="Places nearby" />
      <ul className="places">
        {p.places.map((pl) => <Place key={pl.id} pl={pl} />)}
      </ul>
      {p.mechanism?.message && <div className="bk-info"><p>{p.mechanism.message}</p></div>}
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
                <div key={`${i.section}-${i.name}`} className="line"><span>{i.name} <small>{i.unit}</small></span><b>{i.price !== null && i.price !== undefined ? rupees(i.price) : 'Ask there'}</b></div>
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
      <CardHead icon={m.category_icon || '🛒'} title={c.shop.name} sub="Your cart" side={c.shop.distance_m != null && <span className="soft">{c.shop.distance_m} m away</span>} />
      <div className="bk-rows">
        <div className="bk-row">
          {c.lines.map((l) => (
            <div key={l.id} className="line"><span>{l.qty} × {l.name} <small>{l.unit}</small></span><b>{rupees(l.price * l.qty)}</b></div>
          ))}
          <div className="line total"><span>Item total</span><b>{rupees(c.total)}</b></div>
          {c.not_found?.length > 0 && <p className="soft">Not on their menu: {c.not_found.join(', ')}. It goes to the shop as a note.</p>}
        </div>
      </div>
      <div className="bk-foot"><button className="cta" onClick={review}>Review cart and order</button></div>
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

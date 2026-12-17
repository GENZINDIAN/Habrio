// Delivery shops, like a quick-commerce or food app: browse a shop's store (its menu with prices), fill a cart
// and order. The order goes straight to that shop; the Habrio Assistant confirms the items with them and checks
// with the resident before any change. The cart stays on this device until the order is placed.
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, Empty, useAction } from '../shared/ui.jsx';
import { Icon, Fields, Sheet, ShopList, money, readCart, writeCart, clearCart } from './parts.jsx';

export function Shops() {
  const { client } = useSession();
  const [params] = useSearchParams();
  const categoryId = params.get('categoryId') || '';
  const { data, error, loading } = useLoad(() => client.get(`/resident/shops?categoryId=${categoryId}`), [categoryId]);
  return (
    <div className="page">
      <Link to="/resident" className="back"><Icon name="back" size={16} /> Home</Link>
      <h2>Shops that deliver</h2>
      <p className="soft">Pick items from a shop's store; your order goes straight to them.</p>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : data.shops.length
        ? <ShopList shops={data.shops} />
        : <Empty>No shop has a store here yet. Send your list in <Link to="/resident/chat">Chat</Link> instead.</Empty>}
    </div>
  );
}

const sectionId = (s) => `sec-${String(s || 'items').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

export function ShopMenu() {
  const { client, user } = useSession();
  const { id } = useParams();
  const shopId = Number(id);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data, error, loading } = useLoad(() => client.get(`/resident/shops/${id}?categoryId=${params.get('categoryId') || ''}`), [id]);
  const saved = useMemo(() => readCart(user.id, shopId), [user.id, shopId]);
  const [cart, setCartState] = useState(saved.items || {});
  const [note, setNoteState] = useState(saved.note || '');
  const [q, setQ] = useState('');
  const [checkout, setCheckout] = useState(params.get('review') === '1');
  const [card, setCard] = useState({});
  const [busy, run] = useAction();

  // Every change is kept on the device, so going back to the chat and returning keeps the cart
  const setCart = (next) => { setCartState(next); writeCart(user.id, shopId, { items: next, note }); };
  const setNote = (v) => { setNoteState(v); writeCart(user.id, shopId, { items: cart, note: v }); };

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const { shop, items, categoryId, pricing } = data;
  const lines = items.filter((i) => cart[i.id] > 0).map((i) => ({ ...i, qty: cart[i.id] }));
  const count = lines.reduce((t, l) => t + l.qty, 0);
  const total = lines.reduce((t, l) => t + l.price * l.qty, 0);
  const needle = q.trim().toLowerCase();
  const shown = items.filter((i) => !needle || `${i.name} ${i.section} ${i.description || ''}`.toLowerCase().includes(needle));
  const sections = [...new Set(items.map((i) => i.section))];
  const visibleSections = [...new Set(shown.map((i) => i.section))];
  const bump = (itemId, d) => setCart({ ...cart, [itemId]: Math.max(0, Math.min(99, (cart[itemId] || 0) + d)) });
  // The items come from the cart, so only the remaining card fields are asked
  const schema = data.card_schema.filter((f) => f.type !== 'items');
  // Delivery slot and payment start on their first option (as soon as possible, cash on delivery): one tap to change
  const preset = schema.filter((f) => f.required && f.type === 'choice' && ['when', 'card'].includes(f.kind) && f.options?.length);
  const value = { ...Object.fromEntries(preset.map((f) => [f.key, f.options[0]])), ...card };
  const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  const missing = schema.filter((f) => f.required && f.type !== 'photo' && empty(value[f.key]));
  const jump = (s) => document.getElementById(sectionId(s))?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const order = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: 'booking', categoryId, providerId: shop.id, cardData: value, photos: schema.filter((f) => f.type === 'photo').flatMap((f) => value[f.key] || []),
      cart: lines.map((l) => ({ id: l.id, qty: l.qty })), orderNote: note, messageId: Number(params.get('messageId')) || undefined,
    }), 'Order sent to the shop');
    if (r) {
      clearCart(user.id, shopId);
      // Opened from the chat: back to it, where any other cart and the next need wait. Otherwise, track the order.
      const chat = params.get('chat');
      navigate(chat ? `/resident/chat/${chat}` : `/resident/requests/${r.request.id}`, { replace: Boolean(chat) });
    }
  };

  return (
    <div className="page menu">
      <button className="back" onClick={() => navigate(-1)}><Icon name="back" size={16} /> Back</button>
      <div className="store-head">
        <span className="avatar">{shop.name.replace(/^Sample /, '')[0]}</span>
        <div>
          <h2>{shop.name}</h2>
          <p className="soft">
            {Number(shop.rating_count) ? `★ ${Number(shop.rating_avg).toFixed(1)} · ` : ''}{shop.distance_m != null ? `${shop.distance_m} m away` : ''}
            {shop.timings ? ` · ${shop.timings}` : ''}
          </p>
        </div>
      </div>
      {(shop.availability_note || shop.rate_card || pricing) && (
        <div className="store-info">{[shop.availability_note, shop.rate_card || pricing].filter(Boolean).join(' · ')}</div>
      )}
      <input className="search" placeholder={`Search ${shop.name.replace(/^Sample /, '')}`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this shop" />
      {sections.length > 1 && !needle && (
        <div className="chips" role="navigation" aria-label="Sections">
          {sections.map((s) => <button key={s} className="chip" onClick={() => jump(s)}>{s || 'Items'}</button>)}
        </div>
      )}
      {visibleSections.map((s) => (
        <section key={s} id={sectionId(s)}>
          <h4>{s || 'Items'}</h4>
          {shown.filter((i) => i.section === s).map((i) => (
            <div key={i.id} className="item">
              <span className="item-text">
                <b>{i.name}</b>
                {i.description && <small>{i.description}</small>}
                <small>{i.unit ? `${i.unit} · ` : ''}<b className="price">{money(i.price)}</b></small>
              </span>
              {cart[i.id]
                ? <span className="stepper"><button onClick={() => bump(i.id, -1)} aria-label={`Remove one ${i.name}`}>−</button><b>{cart[i.id]}</b><button onClick={() => bump(i.id, 1)} aria-label={`Add one ${i.name}`}>+</button></span>
                : <button className="add" onClick={() => bump(i.id, 1)}>Add</button>}
            </div>
          ))}
        </section>
      ))}
      {!shown.length && <Empty>Nothing matches “{q}”. Ask in the chat and the Habrio Assistant can check with the shop.</Empty>}
      {lines.length > 0 && (
        <button className="cartbar" onClick={() => setCheckout(true)}>
          <span>{count} item{count === 1 ? '' : 's'} · {money(total)}</span><span>View cart <Icon name="arrow" size={16} /></span>
        </button>
      )}
      {checkout && (
        <Sheet title="Your cart" onClose={() => setCheckout(false)}>
          {lines.length === 0 && <p className="soft">Your cart is empty. Add something from the store.</p>}
          {lines.map((l) => (
            <div key={l.id} className="line cart-line">
              <span>{l.name} <small>{l.unit}</small></span>
              <span className="stepper small"><button onClick={() => bump(l.id, -1)} aria-label={`Remove one ${l.name}`}>−</button><b>{l.qty}</b><button onClick={() => bump(l.id, 1)} aria-label={`Add one ${l.name}`}>+</button></span>
              <b className="amount">{money(l.price * l.qty)}</b>
            </div>
          ))}
          {lines.length > 0 && <div className="line total"><span>Item total</span><b>{money(total)}</b></div>}
          <label className="field"><span>Note for the shop (optional)</span>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Amul butter if the other brand is out" />
          </label>
          <div className="deliver-to"><Icon name="home" size={16} /> Deliver to {user.towerName ? `${user.towerName} ` : ''}{user.flat}, {user.societyName}</div>
          <Fields schema={schema} value={value} onChange={setCard} client={client} />
          <button className="cta" disabled={busy || !lines.length || missing.length > 0} onClick={order}>
            {busy ? 'Placing order…' : missing.length ? `Choose: ${missing.map((f) => f.label).join(', ')}` : `Place order · ${money(total)}`}
          </button>
          <p className="soft center">The order goes straight to {shop.name}. Your Habrio Assistant confirms the items with them, and checks with you before any change. You pay on delivery.</p>
        </Sheet>
      )}
    </div>
  );
}

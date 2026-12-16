// Browse delivery shops, pick items from a shop's menu, and order.
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, Empty, useAction } from '../shared/ui.jsx';
import { Icon, Fields, Sheet, ShopList, money } from './parts.jsx';

export function Shops() {
  const { client } = useSession();
  const [params] = useSearchParams();
  const categoryId = params.get('categoryId') || '';
  const { data, error, loading } = useLoad(() => client.get(`/resident/shops?categoryId=${categoryId}`), [categoryId]);
  return (
    <div className="page">
      <Link to="/resident/chat" className="back"><Icon name="back" size={16} /> Chat</Link>
      <h2>Shops near you</h2>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : data.shops.length
        ? <ShopList shops={data.shops} />
        : <Empty>No shop has a menu here yet. Send your list in <Link to="/resident/chat">Chat</Link> instead.</Empty>}
    </div>
  );
}

export function ShopMenu() {
  const { client } = useSession();
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data, error, loading } = useLoad(() => client.get(`/resident/shops/${id}?categoryId=${params.get('categoryId') || ''}`), [id]);
  const [cart, setCart] = useState({});
  const [q, setQ] = useState('');
  const [checkout, setCheckout] = useState(false);
  const [card, setCard] = useState({});
  const [busy, run] = useAction();

  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const { shop, items, categoryId, pricing } = data;
  const lines = items.filter((i) => cart[i.id]).map((i) => ({ ...i, qty: cart[i.id] }));
  const total = lines.reduce((t, l) => t + l.price * l.qty, 0);
  const shown = items.filter((i) => `${i.name} ${i.section}`.toLowerCase().includes(q.toLowerCase()));
  const sections = [...new Set(shown.map((i) => i.section))];
  const bump = (itemId, d) => setCart((c) => ({ ...c, [itemId]: Math.max(0, Math.min(99, (c[itemId] || 0) + d)) }));
  // The items come from the cart, so only the remaining card fields are asked
  const schema = data.card_schema.filter((f) => f.type !== 'items');
  // Delivery slot and payment start on their first option (as soon as possible, cash on delivery): one tap to change
  const preset = schema.filter((f) => f.required && f.type === 'choice' && ['when', 'card'].includes(f.kind) && f.options?.length);
  const value = { ...Object.fromEntries(preset.map((f) => [f.key, f.options[0]])), ...card };
  const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  const missing = schema.filter((f) => f.required && f.type !== 'photo' && empty(value[f.key]));

  const order = async () => {
    const r = await run(() => client.post('/resident/requests', {
      type: 'booking', categoryId, providerId: shop.id, cardData: value, photos: schema.filter((f) => f.type === 'photo').flatMap((f) => value[f.key] || []),
      cart: lines.map((l) => ({ id: l.id, qty: l.qty })), messageId: Number(params.get('messageId')) || undefined,
    }), 'Order placed');
    if (r) navigate(`/resident/requests/${r.request.id}`);
  };

  return (
    <div className="page menu">
      <button className="back" onClick={() => navigate(-1)}><Icon name="back" size={16} /> Back</button>
      <h2>{shop.name}</h2>
      <p className="soft">{shop.distance_m != null ? `${shop.distance_m} m away` : ''}{pricing ? ` · ${pricing}` : ''}</p>
      <input className="search" placeholder="Search this shop" value={q} onChange={(e) => setQ(e.target.value)} />
      {sections.map((s) => (
        <section key={s}>
          <h4>{s || 'Items'}</h4>
          {shown.filter((i) => i.section === s).map((i) => (
            <div key={i.id} className="item">
              <span className="item-text"><b>{i.name}</b><small>{i.unit} · {money(i.price)}</small></span>
              {cart[i.id]
                ? <span className="stepper"><button onClick={() => bump(i.id, -1)} aria-label={`Remove one ${i.name}`}>−</button><b>{cart[i.id]}</b><button onClick={() => bump(i.id, 1)} aria-label={`Add one ${i.name}`}>+</button></span>
                : <button className="add" onClick={() => bump(i.id, 1)}>Add</button>}
            </div>
          ))}
        </section>
      ))}
      {!shown.length && <Empty>Nothing matches “{q}”.</Empty>}
      {lines.length > 0 && (
        <button className="cartbar" onClick={() => setCheckout(true)}>
          <span>{lines.reduce((t, l) => t + l.qty, 0)} items · {money(total)}</span><span>Review order <Icon name="arrow" size={16} /></span>
        </button>
      )}
      {checkout && (
        <Sheet title="Review your order" onClose={() => setCheckout(false)}>
          {lines.map((l) => <div key={l.id} className="line"><span>{l.qty} × {l.name} <small>{l.unit}</small></span><b>{money(l.price * l.qty)}</b></div>)}
          <div className="line total"><span>Item total</span><b>{money(total)}</b></div>
          <Fields schema={schema} value={value} onChange={setCard} client={client} />
          <button className="cta" disabled={busy || !lines.length || missing.length > 0} onClick={order}>
            {busy ? 'Placing order…' : missing.length ? `Choose: ${missing.map((f) => f.label).join(', ')}` : `Place order · ${money(total)}`}
          </button>
          <p className="soft center">You pay on delivery.</p>
        </Sheet>
      )}
    </div>
  );
}

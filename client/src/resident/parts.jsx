// Resident-app building blocks: icons, option list, booking fields, bottom sheet.
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { PhotoPicker } from '../shared/ui.jsx';

const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20c1.3-3.5 4.2-5 7.5-5s6.2 1.5 7.5 5',
  send: 'M12 19V5M6 11l6-6 6 6',
  back: 'M15 5l-7 7 7 7',
  arrow: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
};
export function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/** A list to pick from (the category picker on the home screen). The chat itself has no option lists: residents type. */
export function Options({ title, step, options, onPick, onType, onSkip, children }) {
  return (
    <div className="ask">
      {title && (
        <div className="ask-head">
          <b>{title}</b>
          {step?.total > 1 && <span>{step.number} of {step.total}</span>}
        </div>
      )}
      {options.map((o, i) => (
        <button key={o.label} type="button" className="ask-row" onClick={() => onPick(o.label)}>
          <span className="ask-num">{i + 1}</span>
          <span className="ask-text">{o.label}{o.description && <small>{o.description}</small>}</span>
          <Icon name="arrow" size={16} />
        </button>
      ))}
      {children}
      {(onType || onSkip) && (
        <div className="ask-foot">
          {onType && <button type="button" onClick={onType}>Type something else</button>}
          {onSkip && <button type="button" onClick={onSkip}>Skip</button>}
        </div>
      )}
    </div>
  );
}

const isoDay = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86400000));

/** Booking card fields with tap-to-choose pills instead of dropdowns. */
export function Fields({ schema, value, onChange, client }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  return schema.map((f) => {
    const v = value[f.key];
    let input;
    if (f.type === 'choice') {
      input = (
        <div className="pills">
          {(f.options || []).map((o) => (
            <button key={o} type="button" className={`pill ${v === o ? 'on' : ''}`} aria-pressed={v === o} onClick={() => set(f.key, v === o ? '' : o)}>{o}</button>
          ))}
        </div>
      );
    } else if (f.type === 'date') {
      input = (
        <div className="pills">
          {[['Today', isoDay(0)], ['Tomorrow', isoDay(1)]].map(([label, d]) => (
            <button key={label} type="button" className={`pill ${v === d ? 'on' : ''}`} onClick={() => set(f.key, d)}>{label}</button>
          ))}
          <input type="date" aria-label={f.label} min={isoDay(0)} value={v || ''} onChange={(e) => set(f.key, e.target.value)} />
        </div>
      );
    } else if (f.type === 'textarea') input = <textarea rows={2} aria-label={f.label} value={v || ''} onChange={(e) => set(f.key, e.target.value)} />;
    else if (f.type === 'items') input = <textarea rows={4} aria-label={f.label} placeholder={'2 litres milk\n1 bread'} value={Array.isArray(v) ? v.join('\n') : v || ''} onChange={(e) => set(f.key, e.target.value.split('\n'))} />;
    else if (f.type === 'photo') input = <PhotoPicker client={client} value={v || []} onChange={(urls) => set(f.key, urls)} />;
    else input = <input type={f.type === 'number' ? 'number' : 'text'} aria-label={f.label} value={v ?? ''} onChange={(e) => set(f.key, e.target.value)} />;
    return (
      <div key={f.key} className="bk-field">
        <div className="bk-label">{f.label}{f.required && <b> *</b>}</div>
        {input}
      </div>
    );
  });
}

export function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="sheet-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={title}>
        <div className="sheet-head"><h3>{title}</h3><button className="round" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button></div>
        {children}
      </div>
    </div>
  );
}

export function ShopList({ shops, query = '' }) {
  return (
    <div className="shops">
      {shops.map((s) => (
        <ShopRow key={s.id} s={s} to={`/resident/shops/${s.id}?categoryId=${s.category_id || ''}${query}`} />
      ))}
    </div>
  );
}

function ShopRow({ s, to }) {
  return (
    <Link to={to} className="shop">
      <span className="avatar">{s.name.replace(/^Sample /, '')[0]}</span>
      <span className="shop-text">
        <b>{s.name}</b>
        <small>{Number(s.rating_count) ? `★ ${Number(s.rating_avg).toFixed(1)} · ` : ''}{s.distance_m != null ? `${s.distance_m} m · ` : ''}{s.item_count} items</small>
        {s.availability_note && <small>{s.availability_note}</small>}
      </span>
      <span className="shop-open">Open store <Icon name="arrow" size={14} /></span>
    </Link>
  );
}

// A shop cart is kept on this device until the order is placed, so leaving the store does not lose it.
// The chat can fill it too: "2 milk and bread" becomes a cart the resident reviews in the store.
const cartKey = (userId, shopId) => `habrio-cart-${userId}-${shopId}`;
export function readCart(userId, shopId) {
  try { return JSON.parse(localStorage.getItem(cartKey(userId, shopId))) || { items: {}, note: '' }; } catch { return { items: {}, note: '' }; }
}
export function writeCart(userId, shopId, cart) {
  try { localStorage.setItem(cartKey(userId, shopId), JSON.stringify(cart)); } catch { /* private mode: the cart lives in memory only */ }
}
export function clearCart(userId, shopId) {
  try { localStorage.removeItem(cartKey(userId, shopId)); } catch { /* nothing to clear */ }
}

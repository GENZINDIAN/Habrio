// Small UI building blocks shared by all three apps.
import { useEffect, useRef, useState, useCallback } from 'react';

export const STATUS_LABEL = {
  created: 'New',
  assigned: 'Assigned',
  quoted: 'Quote sent',
  in_progress: 'In progress',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Cancelled',
  escalated: 'Escalated',
};

export function StatusBadge({ status }) {
  return <span className={`badge st-${status}`}>{STATUS_LABEL[status] || status}</span>;
}

export function timeAgo(d) {
  if (!d) return '';
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function fmtDateTime(d) {
  if (!d) return '';
  return new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export const rupees = (n) => (n === null || n === undefined || n === '' ? '' : `₹${Number(n).toLocaleString('en-IN')}`);

/** Countdown to an SLA deadline. Red once overdue. */
export function SlaTimer({ due, status }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, []);
  if (!due || ['completed', 'declined', 'cancelled'].includes(status)) return null;
  const mins = Math.round((new Date(due).getTime() - Date.now()) / 60000);
  const label = Math.abs(mins) >= 60 ? `${Math.floor(Math.abs(mins) / 60)}h ${Math.abs(mins) % 60}m` : `${Math.abs(mins)}m`;
  return <span className={`sla ${mins < 0 ? 'late' : mins < 30 ? 'soon' : ''}`}>{mins < 0 ? `${label} overdue` : `${label} left`}</span>;
}

/** Load data from the API, with loading and error state, and a reload function. */
export function useLoad(fn, deps = [], { poll } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      setData(await fnRef.current());
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    reload();
    if (!poll) return undefined;
    const t = setInterval(() => reload(true), poll);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload, setData };
}

export function Loading({ what = 'Loading' }) {
  return <div className="muted pad">{what}…</div>;
}

export function ErrorNote({ error }) {
  if (!error) return null;
  return <div className="error-note">{error}</div>;
}

// A tiny toast system: toast('Saved') from anywhere.
let pushToast = () => {};
export function toast(msg, kind = 'ok') {
  pushToast({ msg, kind, id: Math.random() });
}
export function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    pushToast = (t) => {
      setItems((x) => [...x, t]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), 3500);
    };
  }, []);
  return (
    <div className="toasts">
      {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}
    </div>
  );
}

/** Run an async action with a busy flag and error toast. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, okMsg) => {
    setBusy(true);
    try {
      const r = await fn();
      if (okMsg) toast(okMsg);
      return r;
    } catch (e) {
      toast(e.message, 'err');
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return [busy, run];
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Photos({ urls, small }) {
  if (!urls?.length) return null;
  return (
    <div className={`photos ${small ? 'small' : ''}`}>
      {urls.map((u) => (
        <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="attachment" /></a>
      ))}
    </div>
  );
}

/** Pick and upload photos; calls onChange with the full list of URLs. */
export function PhotoPicker({ client, value = [], onChange, label = 'Add photo' }) {
  const [busy, run] = useAction();
  const input = useRef(null);
  const pick = async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    const urls = await run(() => client.upload(files));
    if (urls) onChange([...value, ...urls].slice(0, 6));
    e.target.value = '';
  };
  return (
    <div className="photo-picker">
      {value.map((u) => (
        <span key={u} className="thumb">
          <img src={u} alt="" />
          <button type="button" onClick={() => onChange(value.filter((x) => x !== u))} aria-label="Remove">✕</button>
        </span>
      ))}
      <button type="button" className="btn ghost small" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Uploading…' : `📷 ${label}`}
      </button>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={pick} />
    </div>
  );
}

/** Renders a booking card (a category's form fields) for filling in or editing. */
export function CardForm({ schema, value, onChange, client, disabled }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  return (
    <div className="card-form">
      {schema.map((f) => {
        const v = value[f.key];
        const id = `f-${f.key}`;
        let input;
        switch (f.type) {
          case 'textarea':
            input = <textarea id={id} rows={3} value={v || ''} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />;
            break;
          case 'number':
            input = <input id={id} type="number" min="0" value={v ?? ''} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />;
            break;
          case 'date':
            input = <input id={id} type="date" value={v || ''} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />;
            break;
          case 'choice':
            input = (
              <select id={id} value={v || ''} disabled={disabled} onChange={(e) => set(f.key, e.target.value)}>
                <option value="">Choose…</option>
                {(f.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            );
            break;
          case 'items':
            input = (
              <textarea id={id} rows={4} placeholder={'e.g.\n2 litres milk\n1 bread'} disabled={disabled}
                value={Array.isArray(v) ? v.join('\n') : v || ''}
                onChange={(e) => set(f.key, e.target.value.split('\n'))} />
            );
            break;
          case 'photo':
            input = client ? <PhotoPicker client={client} value={v || []} onChange={(urls) => set(f.key, urls)} /> : <Photos urls={v} small />;
            break;
          default:
            input = <input id={id} value={v || ''} disabled={disabled} onChange={(e) => set(f.key, e.target.value)} />;
        }
        return (
          <label key={f.key} className="field" htmlFor={id}>
            <span>{f.label}{f.required && <b className="req"> *</b>}</span>
            {input}
          </label>
        );
      })}
    </div>
  );
}

/** Read-only view of a booking card's answers. */
export function CardValues({ schema = [], data = {} }) {
  const keys = Object.keys(data || {});
  if (!keys.length) return null;
  const label = (k) => schema.find((f) => f.key === k)?.label || k.replace(/_/g, ' ');
  return (
    <dl className="card-values">
      {keys.map((k) => {
        const v = data[k];
        const isPhoto = schema.find((f) => f.key === k)?.type === 'photo';
        return (
          <div key={k}>
            <dt>{label(k)}</dt>
            <dd>{isPhoto ? <Photos urls={v} small /> : Array.isArray(v) ? v.filter(Boolean).join(', ') : String(v)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function Stars({ value, onChange, size = 28 }) {
  return (
    <span className="stars" style={{ fontSize: size }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={n <= value ? 'on' : ''} onClick={() => onChange?.(n)} disabled={!onChange}>★</button>
      ))}
    </span>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

/** Pick several options from a dropdown; chosen ones are listed below and can be removed. */
export function MultiSelect({ options, value, onChange, placeholder = 'Choose…', disabled, label }) {
  const chosen = options.filter((o) => value.includes(o.value));
  return (
    <div className="multi">
      <select aria-label={label || placeholder} value="" disabled={disabled} onChange={(e) => onChange([...value, options.find((o) => String(o.value) === e.target.value).value])}>
        <option value="">{placeholder}</option>
        {options.filter((o) => !value.includes(o.value)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {chosen.length > 0 && (
        <ul>
          {chosen.map((o) => (
            <li key={o.value}>{o.label}<button type="button" disabled={disabled} aria-label={`Remove ${o.label}`} onClick={() => onChange(value.filter((v) => v !== o.value))}>✕</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How Habrio routed a message or request, for staff: area › provider category (mechanism). Old routes also had a query type. */
export function routeLabel(route) {
  if (!route?.pc_code) return '';
  const how = route.mechanism_name || route.mechanism || '';
  const sure = route.confidence ? `, ${Math.round(route.confidence * 100)}% sure` : '';
  return `${[route.qc_name, route.qt_name, `${route.pc_code} ${route.pc_name}`].filter(Boolean).join(' › ')}${how || sure ? ` (${[how, sure.slice(2)].filter(Boolean).join(', ')})` : ''}`;
}

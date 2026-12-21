// The booking card, drawn one way for every category and every screen: the chat, the store's checkout, "Change details",
// and the previews in the admin dashboard. Which details are on it, and which are necessary, comes from the server's one
// definition of the card (server/lib/cards.js); this file only draws it.
import { useRef, useState } from 'react';
import { isEmpty, missingIn, nameOf, readable, settleTime, timesFor, todayIST } from '../../../server/lib/cards.js';
import { Photos, PhotoPicker } from './ui.jsx';
import './card.css';

export const plainName = (name) => String(name || '').replace(/\s*\(.*\)\s*$/, '');

/** The top of every card: who it is for, large, with what kind of request it is under it. */
export function CardHead({ icon, title, sub, side, urgent }) {
  return (
    <div className="bk-head">
      <span className="bk-ico" aria-hidden="true">{icon || '🏠'}</span>
      <div><b>{title}</b>{sub && <small>{sub}</small>}</div>
      {urgent && <span className="urgent">Urgent</span>}
      {side}
    </div>
  );
}

function Pill({ label, on, disabled, onClick }) {
  return <button type="button" className={`pill ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick}>{label}</button>;
}

/** The way one detail is filled in: pills where there are a few usual answers, else a box to type in. */
function FieldInput({ f, values, onChange, client }) {
  const v = values[f.key];
  const list = f.options || [];
  if (f.type === 'date') {
    return (
      <div className="pills">
        {[['Today', todayIST(0)], ['Tomorrow', todayIST(1)]].map(([label, d]) => <Pill key={d} label={label} on={v === d} onClick={() => onChange(d)} />)}
        <input type="date" aria-label={nameOf(f)} min={todayIST(0)} value={v || ''} onChange={(e) => onChange(e.target.value)} />
      </div>
    );
  }
  if (f.key === 'time_window') {
    // The time goes with the day: nothing to pick until there is one, and only what is left of it
    const day = values.preferred_date;
    const left = day ? timesFor(list, day) : list;
    return (
      <>
        <div className="pills">{left.map((o) => <Pill key={o} label={o} on={v === o} disabled={!day} onClick={() => onChange(v === o ? '' : o)} />)}</div>
        {!day && <p className="bk-hint">Pick a day first</p>}
      </>
    );
  }
  if (f.type === 'choice') return <div className="pills">{list.map((o) => <Pill key={o} label={o} on={v === o} onClick={() => onChange(v === o ? '' : o)} />)}</div>;
  if (f.type === 'items' && list.length) return <ListPicker f={f} value={v} onChange={onChange} />;
  if (f.type === 'items') return <textarea rows={3} aria-label={nameOf(f)} placeholder="One per line" value={Array.isArray(v) ? v.join('\n') : v || ''} onChange={(e) => onChange(e.target.value.split('\n'))} />;
  if (f.type === 'textarea') return <textarea rows={f.key === 'what' ? 4 : 2} aria-label={nameOf(f)} value={v || ''} onChange={(e) => onChange(e.target.value)} />;
  if (f.type === 'photo') return client ? <PhotoPicker client={client} value={v || []} onChange={onChange} /> : <span className="bk-hint">Photos are added here</span>;
  const box = <input type={f.type === 'number' ? 'number' : 'text'} aria-label={nameOf(f)} placeholder={list.length ? 'Or type it' : ''} value={list.includes(v) ? '' : v ?? ''} onChange={(e) => onChange(e.target.value)} />;
  return list.length ? <div className="pills">{list.map((o) => <Pill key={o} label={o} on={v === o} onClick={() => onChange(v === o ? '' : o)} />)}{box}</div> : box;
}

/** Several of a few usual things (the tasks, the clothes), and anything the resident adds in their own words. */
function ListPicker({ f, value, onChange }) {
  const [more, setMore] = useState('');
  const list = (Array.isArray(value) ? value : value ? [value] : []).filter((x) => String(x).trim());
  const has = (o) => list.some((x) => x.toLowerCase() === o.toLowerCase());
  const add = () => { const t = more.trim(); if (t && !has(t)) onChange([...list, t]); setMore(''); };
  return (
    <div className="pills">
      {[...list, ...f.options.filter((o) => !has(o))].map((o) => (
        <Pill key={o} label={o} on={has(o)} onClick={() => onChange(has(o) ? list.filter((x) => x.toLowerCase() !== o.toLowerCase()) : [...list, o])} />
      ))}
      <input aria-label={`Something else: ${nameOf(f)}`} placeholder="Something else…" value={more} onChange={(e) => setMore(e.target.value)} onBlur={add}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
    </div>
  );
}

/** One detail. Known ones show their value with a tap to change it; the rest are open to fill in. */
function Row({ f, values, filled, onChange, client }) {
  const [editing, setEditing] = useState(false);
  const v = values[f.key];
  const open = !filled || editing;
  return (
    <div className={`bk-row ${open ? 'open' : ''}`}>
      <div className="bk-label">
        {f.label}
        {filled ? <button type="button" className="bk-edit" aria-label={`${editing ? 'Done with' : 'Change'} ${nameOf(f)}`} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Change'}</button>
          : isEmpty(v) && (f.required ? <em>Needed</em> : <i>Optional</i>)}
      </div>
      {open ? <FieldInput f={f} values={values} onChange={onChange} client={client} /> : <Value f={f} v={v} />}
    </div>
  );
}

function Value({ f, v }) {
  if (f.type === 'photo') return <Photos urls={v} small />;
  if (Array.isArray(v)) return <ul className="bk-tags">{v.filter(Boolean).map((x) => <li key={x}>{x}</li>)}</ul>;
  return <div className="bk-value">{isEmpty(v) ? '—' : readable(f, v)}</div>;
}

/**
 * Every detail of a card in its one fixed order: what is known shows its value, what is needed is open to fill in, and
 * what is optional is folded away. Choosing another day keeps the time only if that day still has it.
 */
export function CardFields({ fields, value, onChange, client }) {
  // Where a detail stands is settled when the card appears, so nothing folds up while it is being filled in
  const first = useRef(null);
  first.current ||= { filled: new Set(fields.filter((f) => !isEmpty(value[f.key])).map((f) => f.key)), folded: new Set(fields.filter((f) => !f.required && isEmpty(value[f.key])).map((f) => f.key)) };
  const { filled, folded } = first.current;
  // The time is chosen right after the day, so it is next to it even when it is optional
  if (fields.some((f) => f.key === 'preferred_date') && !folded.has('preferred_date')) folded.delete('time_window');
  const set = (k, v) => {
    const next = settleTime(fields, { ...value, [k]: v });
    if (k === 'preferred_date' && isEmpty(next.time_window)) filled.delete('time_window');
    onChange(next);
  };
  const row = (f) => <Row key={f.key} f={f} values={value} filled={filled.has(f.key)} onChange={(v) => set(f.key, v)} client={client} />;
  const more = fields.filter((f) => folded.has(f.key));
  return (
    <div className="bk-rows">
      {fields.filter((f) => !folded.has(f.key)).map(row)}
      {more.length > 0 && (
        <details className="bk-more">
          <summary>Add more details <span>optional</span></summary>
          {more.map(row)}
        </details>
      )}
    </div>
  );
}

/** What still has to be filled in, as the card says it: "which day, what time". Empty when it is ready to send. */
export const stillNeeded = (fields, value, photos = []) => missingIn(fields, settleTime(fields, value, { strict: true }), { photos: value.photos?.length ? value.photos : photos })
  .map((f) => nameOf(f).replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())).join(', ');

/** The details of a request, to read. `skip` leaves out what the screen already shows. */
export function CardValues({ fields = [], data, skip = [] }) {
  const known = fields.filter((f) => !isEmpty(data?.[f.key]));
  // A detail the card no longer has (an older request) still shows, under its own name
  const old = Object.keys(data || {}).filter((k) => !isEmpty(data[k]) && !fields.some((f) => f.key === k)).map((k) => ({ key: k, label: k.replace(/_/g, ' '), type: /photo|prescription/.test(k) ? 'photo' : 'text' }));
  const list = [...known, ...old].filter((f) => !skip.includes(f.key));
  if (!list.length) return null;
  return (
    <dl className="card-values">
      {list.map((f) => (
        <div key={f.key}><dt>{nameOf(f)}</dt><dd>{f.type === 'photo' ? <Photos urls={[].concat(data[f.key])} small /> : readable(f, data[f.key])}</dd></div>
      ))}
    </dl>
  );
}

/** The card as the resident will see it, to try out in the admin dashboard. Nothing is sent. */
export function CardPreview({ fields, icon, title, sub, button }) {
  const [value, setValue] = useState({});
  const needed = stillNeeded(fields, value);
  return (
    <div className="bk">
      <CardHead icon={icon} title={plainName(title)} sub={sub} />
      <CardFields key={JSON.stringify(fields)} fields={fields} value={value} onChange={setValue} />
      <div className="bk-foot">
        {needed && <p className="bk-missing">Still needed: {needed}</p>}
        <button type="button" className="cta" disabled>{button || 'Confirm'}</button>
      </div>
    </div>
  );
}

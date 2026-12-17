// Fulfilment mechanisms: HOW a need gets done (shop delivery, live booking, provider found on request, nearby
// places, custom request, emergency). Each is built on one of the app's behaviours, which decides what the
// resident sees; the texts, fee, response time and required fields are yours to define.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, CardForm } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';
import { CardFieldsEditor, fieldsIn, fieldsOut } from './CardFields.jsx';

export default function Mechanisms() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/mechanisms'));
  const [selected, setSelected] = useState(null);
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const current = selected === 'new'
    ? { name: '', behaviour: 'live_booking', description: '', resident_message: '', ai_guidance: '', pricing_guide: '', required_fields: [], fee: '', fee_note: '', response_text: '', active: true, sort_order: data.mechanisms.length + 1, categories: [] }
    : data.mechanisms.find((m) => m.code === selected);
  return (
    <div>
      <div className="page-head">
        <h1>Fulfilment mechanisms</h1>
        <button className="btn primary" onClick={() => setSelected('new')}>+ New mechanism</button>
      </div>
      <p className="muted small">How a need gets done. Every provider category is fulfilled by one mechanism (set it in Provider categories). The AI reads the description and guidance to know what to ask and what to promise; the resident sees the message, fee and response time.</p>
      <table className="table">
        <thead><tr><th>Mechanism</th><th>What the app does</th><th>Fee</th><th>Provider categories</th><th /></tr></thead>
        <tbody>
          {data.mechanisms.map((m) => (
            <tr key={m.code} className={selected === m.code ? 'selected' : ''}>
              <td><b>{m.name}</b>{m.active ? '' : ' (off)'}<div className="muted small">{m.response_text}</div></td>
              <td className="small">{data.behaviours[m.behaviour]?.label}<div className="muted small">{data.behaviours[m.behaviour]?.explain}</div></td>
              <td className="small">{m.fee !== null ? `₹${Number(m.fee)}` : m.pricing_guide ? 'Priced by the AI from the guide' : '–'}{m.fee_note && <div className="muted small">{m.fee_note}</div>}</td>
              <td className="small">{m.category_count}</td>
              <td><button className="btn ghost small" onClick={() => setSelected(m.code)}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {current && <MechanismEditor key={selected} initial={current} behaviours={data.behaviours} onSaved={(code) => { reload(true); setSelected(code); }} />}
    </div>
  );
}

function MechanismEditor({ initial, behaviours, onSaved }) {
  const { client } = useSession();
  const [form, setForm] = useState(() => ({ ...initial, fee: initial.fee ?? '', fields: fieldsIn(initial.required_fields) }));
  const [preview, setPreview] = useState({});
  const [busy, run] = useAction();
  const save = async () => {
    const body = { ...form, required_fields: fieldsOut(form.fields) };
    const r = await run(() => (initial.code ? client.put(`/admin/mechanisms/${initial.code}`, body) : client.post('/admin/mechanisms', body)), 'Mechanism saved');
    if (r) onSaved(r.mechanism.code);
  };
  return (
    <div className="panel pad" style={{ marginTop: 16 }}>
      <h2>{initial.code ? initial.name : 'New mechanism'}</h2>
      <div className="row">
        <Input form={form} setForm={setForm} k="name" label="Name" />
        <label className="field"><span>What the app does (behaviour)</span>
          <select value={form.behaviour} onChange={(e) => setForm({ ...form, behaviour: e.target.value })}>
            {Object.entries(behaviours).map(([k, b]) => <option key={k} value={k}>{b.label}</option>)}
          </select>
        </label>
        <Input form={form} setForm={setForm} k="sort_order" label="Order" type="number" style={{ maxWidth: 90 }} />
      </div>
      <p className="muted small">{behaviours[form.behaviour]?.explain}</p>
      <Input form={form} setForm={setForm} k="description" label="How it works (the AI and the team read this)" type="textarea" rows={4} />
      <Input form={form} setForm={setForm} k="ai_guidance" label="Guidance for the AI: what to ask, what not to promise, when it is not possible" type="textarea" rows={4} />
      <Input form={form} setForm={setForm} k="resident_message" label="Message the resident sees on the card or offer" type="textarea" rows={2} />
      {form.behaviour === 'custom_request' || form.pricing_guide ? (
        <Input form={form} setForm={setForm} k="pricing_guide" type="textarea" rows={6}
          label='Pricing guide: the service charge the AI may set in the chat, one line per case (e.g. "Errand within 2 km, under an hour: ₹50"). Add a line saying when to leave the price to the Assistant. Also used when a resident asks an Assistant to do a self-serve errand.' />
      ) : null}
      {form.behaviour === 'self_serve' && <p className="muted small">Self-serve only shows places. When a resident asks a Habrio Assistant to do it instead, the chat turns it into a custom request, priced from the custom request pricing guide.</p>}
      <div className="row">
        <Input form={form} setForm={setForm} k="fee" label="Fixed Habrio fee (₹, leave empty if none)" type="number" />
        <Input form={form} setForm={setForm} k="fee_note" label="Fee note (e.g. Assistant runs the errand for you)" />
        <Input form={form} setForm={setForm} k="response_text" label="Response time shown (e.g. Options within 1–2 days)" />
      </div>
      <Check form={form} setForm={setForm} k="active" label="Active" />

      <h3>Information every request of this kind needs</h3>
      <p className="muted small">Booking card fields added to every provider category of this mechanism, unless the category's own card already has a field with the same key.</p>
      <div className="two-col">
        <CardFieldsEditor value={form.fields} onChange={(fields) => setForm({ ...form, fields })} />
        <div className="preview">
          <div className="muted small">Preview</div>
          {form.fields.length ? <div className="outcome-card"><CardForm schema={fieldsOut(form.fields)} value={preview} onChange={setPreview} /></div> : <p className="muted small">No extra fields.</p>}
        </div>
      </div>

      {initial.categories?.length > 0 && (
        <>
          <h3>Provider categories fulfilled this way ({initial.categories.length})</h3>
          <p className="small">{initial.categories.map((c, i) => <span key={c.id}>{i ? ' · ' : ''}<Link to={`/admin/categories?id=${c.id}`}>{c.icon} {c.name}</Link>{c.active ? '' : ' (off)'}</span>)}</p>
        </>
      )}
      <button className="btn primary" disabled={busy} onClick={save}>Save mechanism</button>
    </div>
  );
}

// Fulfilment mechanisms: HOW a need gets done (shop delivery, live booking, provider found on request, nearby
// places, custom request, emergency). Each is built on one of the app's behaviours, which decides what the
// resident sees; the standard booking card, texts, fee and response time are yours to define.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction } from '../shared/ui.jsx';
import { Input, Check } from './common.jsx';
import { CardFieldsEditor, fieldsIn, fieldsOut } from './CardFields.jsx';
import { CardPreview } from '../shared/card.jsx';
import { STANDARD_CARDS, cardFor, hasCard, policyFor, standardCard } from '../../../server/lib/cards.js';

const SUPPLY = { none: 'No check', providers: 'A verified provider is listed', shops: 'A partner shop is listed', places: 'A nearby place is listed' };

export default function Mechanisms() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/mechanisms'));
  const [selected, setSelected] = useState(null);
  if (loading) return <Loading />;
  if (error) return <ErrorNote error={error} />;
  const current = selected === 'new'
    ? { name: '', behaviour: 'live_booking', description: '', resident_message: '', ai_guidance: '', pricing_guide: '', card: null, fee: '', fee_note: '', response_text: '', active: true, sort_order: data.mechanisms.length + 1, categories: [] }
    : data.mechanisms.find((m) => m.code === selected);
  return (
    <div>
      <div className="page-head">
        <h1>Fulfilment mechanisms</h1>
        <button className="btn primary" onClick={() => setSelected('new')}>+ New mechanism</button>
      </div>
      <p className="muted small">How a need gets done. Every provider category is fulfilled by one mechanism (set it in Provider categories). The AI reads the description and guidance to know what to ask and what to promise; the resident sees the message, fee and response time.</p>
      <table className="table">
        <thead><tr><th>Mechanism</th><th>What the app does</th><th>Booking card</th><th>In the chat</th><th>Fee</th><th>Provider categories</th><th /></tr></thead>
        <tbody>
          {data.mechanisms.map((m) => (
            <tr key={m.code} className={selected === m.code ? 'selected' : ''}>
              <td><b>{m.name}</b>{m.active ? '' : ' (off)'}<div className="muted small">{m.response_text}</div></td>
              <td className="small">{data.behaviours[m.behaviour]?.label}<div className="muted small">{data.behaviours[m.behaviour]?.explain}</div></td>
              <td className="small">{cardInWords(m)}</td>
              <td className="small">{inChat(m)}</td>
              <td className="small">{m.fee !== null ? `₹${Number(m.fee)}` : m.pricing_guide ? 'Priced by the AI from the guide' : '–'}{m.fee_note && <div className="muted small">{m.fee_note}</div>}</td>
              <td className="small">{m.category_count}</td>
              <td><button className="btn ghost small" onClick={() => setSelected(m.code)}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {current && <MechanismEditor key={selected} initial={current} all={data.mechanisms} behaviours={data.behaviours} onSaved={(code) => { reload(true); setSelected(code); }} />}
    </div>
  );
}

/** What its standard card asks for: "Which day, What time". */
const cardInWords = (m) => {
  if (!hasCard(m.behaviour)) return <span className="muted">No card</span>;
  const needed = cardFor(null, m).filter((f) => f.required).map((f) => f.label.replace(/\?$/, ''));
  return <>{needed.join(', ') || 'Nothing needed'}{m.card && <div className="muted">changed by you</div>}</>;
};

/** In a line: how much the chat asks before the card, places or banner appears. */
function inChat(m) {
  const p = policyFor(m);
  if (m.behaviour === 'emergency') return 'Numbers at once, no questions';
  if (m.behaviour === 'self_serve') return 'Places at once, no questions';
  return `${p.max_questions ? `Asks for what is necessary, ${p.max_questions === 1 ? 'once' : `at most ${p.max_questions} times`}` : 'Asks nothing'}; the card on “${p.now_label}”`;
}

/** The booking rules as the editor holds them: the default of the behaviour wherever nothing of its own is set. */
const rulesIn = (m) => {
  const p = policyFor(m);
  return { ...p, fallback_mechanism: p.fallback_mechanism || '' };
};

function MechanismEditor({ initial, all, behaviours, onSaved }) {
  const { client } = useSession();
  const [form, setForm] = useState(() => ({ ...initial, fee: initial.fee ?? '', fields: fieldsIn(standardCard(initial)), ...rulesIn(initial) }));
  const [busy, run] = useAction();
  const save = async () => {
    const { fields, ...rest } = form;
    const body = { ...rest, card: fieldsOut(fields) };
    const r = await run(() => (initial.code ? client.put(`/admin/mechanisms/${initial.code}`, body) : client.post('/admin/mechanisms', body)), 'Mechanism saved');
    if (r) onSaved(r.mechanism.code);
  };
  return (
    <div className="panel pad" style={{ marginTop: 16 }}>
      <h2>{initial.code ? initial.name : 'New mechanism'}</h2>
      <div className="row">
        <Input form={form} setForm={setForm} k="name" label="Name" />
        <label className="field"><span>What the app does (behaviour)</span>
          <select value={form.behaviour} onChange={(e) => setForm({ ...form, behaviour: e.target.value, fields: fieldsIn(STANDARD_CARDS[e.target.value]), ...rulesIn({ behaviour: e.target.value }) })}>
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

      {form.behaviour !== 'emergency' && <BookingRules form={form} setForm={setForm} all={all.filter((m) => m.code !== initial.code)} />}

      <StandardCard form={form} setForm={setForm} icon={initial.categories?.[0]?.icon} />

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

/** The booking card every provider category of this kind starts from. */
function StandardCard({ form, setForm, icon }) {
  if (!hasCard(form.behaviour)) {
    return (
      <>
        <h3>Booking card</h3>
        <p className="muted small">{form.behaviour === 'self_serve'
          ? 'No booking card: the resident sees the list of nearby places at once, with distance, timings and prices. If they ask a Habrio Assistant to do it instead, the card of the custom request is used.'
          : 'No booking card: the resident sees the numbers to call at once.'}</p>
      </>
    );
  }
  const card = fieldsOut(form.fields);
  const fixed = STANDARD_CARDS[form.behaviour].map((f) => f.key);
  const changed = JSON.stringify(card) !== JSON.stringify(fieldsOut(fieldsIn(STANDARD_CARDS[form.behaviour])));
  return (
    <>
      <div className="row between">
        <h3>Standard booking card</h3>
        {changed && <button type="button" className="btn link small" onClick={() => setForm({ ...form, fields: fieldsIn(STANDARD_CARDS[form.behaviour]) })}>Back to the default card</button>}
      </div>
      <p className="muted small">Every provider category fulfilled this way gets this card. Each adds the details of its own job, and can change the wording or the level of these ones in Provider categories.
        {form.behaviour === 'shop_delivery' && ' A store with a menu shows its items to pick into a cart instead of the list. The order goes out at once, so there is no day or time.'}
        {form.fields.some((f) => f.key === 'time_window') && form.behaviour !== 'shop_delivery' && ' The time is chosen after the day, from what is left of that day.'}</p>
      <div className="two-col">
        <CardFieldsEditor value={form.fields} onChange={(fields) => setForm({ ...form, fields })} fixed={fixed} />
        <div className="preview">
          <div className="muted small">What the resident sees, before a category adds its own details</div>
          <CardPreview fields={cardFor(null, { behaviour: form.behaviour, card })} icon={icon} title="Provider category" sub={form.name} button={form.confirm_label} />
        </div>
      </div>
    </>
  );
}

/** How the chat gets from "I need this" to the card. Left as it is, each text follows the default of the behaviour. */
function BookingRules({ form, setForm, all }) {
  const base = rulesIn({ behaviour: form.behaviour });
  const keys = ['conversation_rules', 'max_questions', 'card_lead_in', 'confirm_label', 'now_label', 'soft_offer', 'supply_check'];
  const changed = keys.filter((k) => JSON.stringify(form[k]) !== JSON.stringify(base[k]) && !(k === 'max_questions' && Number(form[k]) === Number(base[k])));
  const places = form.behaviour === 'self_serve';
  return (
    <section className="rules">
      <div className="row between">
        <h3>In the chat: booking rules</h3>
        {changed.length > 0 && <button type="button" className="btn link small" onClick={() => setForm({ ...form, ...Object.fromEntries(keys.map((k) => [k, base[k]])) })}>Back to the defaults</button>}
      </div>
      <p className="muted small">The same for every provider category fulfilled this way. The booking card opens only when the resident asks for it: the button below, or words like “book me a plumber”. Until then Habrio helps, and asks for the necessary details in one message. The card cannot be confirmed while one is empty. {changed.length ? `Changed from the default: ${changed.map((k) => k.replace(/_/g, ' ')).join(', ')}.` : 'All on the defaults.'} A text left empty goes back to its default.</p>
      <Input form={form} setForm={setForm} k="conversation_rules" label="How the AI talks about it" type="textarea" rows={3} />
      {!places && (
        <>
          <Input form={form} setForm={setForm} k="max_questions" label="How often Habrio may ask for the necessary details before it only offers to book (0–4)" type="number" min="0" max="4" />
          <h4>Wording</h4>
          <Input form={form} setForm={setForm} k="card_lead_in" label="With the card" />
          <div className="row">
            <Input form={form} setForm={setForm} k="confirm_label" label="Button on the card" />
            <Input form={form} setForm={setForm} k="now_label" label="Button that opens the card (Book now)" />
            <Input form={form} setForm={setForm} k="soft_offer" label="Offer after answering a question" />
          </div>
        </>
      )}
      <h4>Supply and handover</h4>
      <div className="row">
        <label className="field"><span>Check before the card opens</span>
          <select value={form.supply_check} onChange={(e) => setForm({ ...form, supply_check: e.target.value })}>{Object.entries(SUPPLY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        <label className="field"><span>If there is none, switch to</span>
          <select value={form.fallback_mechanism} disabled={form.supply_check === 'none'} onChange={(e) => setForm({ ...form, fallback_mechanism: e.target.value })}>
            <option value="">Carry on (the Assistant finds one)</option>
            {all.filter((m) => m.active && !['emergency', 'self_serve'].includes(m.behaviour)).map((m) => <option key={m.code} value={m.code}>{m.name}</option>)}
          </select>
        </label>
      </div>
      {!places && <Input form={form} setForm={setForm} k="handover_template" label="First steps for the Assistant, one per line ({provider} = the provider category)" type="textarea" rows={3} />}
    </section>
  );
}

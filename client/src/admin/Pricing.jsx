import { useEffect, useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, rupees } from '../shared/ui.jsx';
import { useCategories } from './common.jsx';

export default function Pricing() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/pricing'));
  const { categories } = useCategories();
  const [busy, run] = useAction();
  const [settings, setSettings] = useState(null);
  useEffect(() => { if (data) setSettings({ ...data.settings, masked_number_pool: (data.settings.masked_number_pool || []).join('\n') }); }, [data]);
  if (loading || !settings) return <Loading />;
  if (error) return <ErrorNote error={error} />;

  const saveRule = async (r) => { if (await run(() => client.post('/admin/pricing/rules', r), 'Rule saved')) reload(true); };
  const savePlan = async (p) => { if (await run(() => client.post('/admin/pricing/plans', p), 'Plan saved')) reload(true); };
  const saveSettings = () => run(() => client.put('/admin/settings', {
    subscription_enabled: Boolean(settings.subscription_enabled),
    custom_response_minutes: Number(settings.custom_response_minutes) || 120,
    assistant_incentive_per_request: Number(settings.assistant_incentive_per_request) || 0,
    masked_number_pool: String(settings.masked_number_pool).split('\n').map((s) => s.trim()).filter(Boolean),
  }), 'Settings saved');

  return (
    <div>
      <h1>Pricing & plans</h1>
      <h2>Custom request premium rules</h2>
      <p className="muted small">The Assistant app suggests a premium from the first active rule (a category rule wins over a general one). Percent rules apply to the expected cost, within the min and max.</p>
      <table className="table">
        <thead><tr><th>Name</th><th>Kind</th><th>Value</th><th>Min ₹</th><th>Max ₹</th><th>Category</th><th>Active</th><th /></tr></thead>
        <tbody>
          {[...data.rules, { kind: 'percent', value: 10, name: '', active: true, _new: true }].map((r) => <RuleRow key={r.id || 'new'} rule={r} categories={categories} onSave={saveRule} busy={busy} />)}
        </tbody>
      </table>

      <h2>Subscription plans</h2>
      <label className="check"><input type="checkbox" checked={Boolean(settings.subscription_enabled)} onChange={(e) => setSettings({ ...settings, subscription_enabled: e.target.checked })} /> Subscriptions switched on (off at launch: residents only see a teaser)</label>
      <table className="table">
        <thead><tr><th>Name</th><th>₹ / month</th><th>Benefits</th><th>Order</th><th>Active</th><th /></tr></thead>
        <tbody>
          {[...data.plans, { name: '', price_monthly: 0, benefits: '', active: true, sort_order: data.plans.length, _new: true }].map((p) => <PlanRow key={p.id || 'new'} plan={p} onSave={savePlan} busy={busy} />)}
        </tbody>
      </table>

      <h2>Operations settings</h2>
      <div className="row">
        <label className="field"><span>Custom request response time promise (minutes)</span><input type="number" value={settings.custom_response_minutes} onChange={(e) => setSettings({ ...settings, custom_response_minutes: e.target.value })} /></label>
        <label className="field"><span>Assistant incentive per completed request (₹)</span><input type="number" value={settings.assistant_incentive_per_request} onChange={(e) => setSettings({ ...settings, assistant_incentive_per_request: e.target.value })} /></label>
      </div>
      <label className="field"><span>Masked numbers to show (placeholder until telephony is connected), one per line</span><textarea rows={3} value={settings.masked_number_pool} onChange={(e) => setSettings({ ...settings, masked_number_pool: e.target.value })} /></label>
      <button className="btn primary" disabled={busy} onClick={saveSettings}>Save settings</button>
    </div>
  );
}

function RuleRow({ rule, categories, onSave, busy }) {
  const [r, setR] = useState(rule);
  const set = (k) => (e) => setR({ ...r, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <tr>
      <td><input value={r.name} onChange={set('name')} placeholder={r._new ? 'New rule' : ''} /></td>
      <td><select value={r.kind} onChange={set('kind')}><option value="percent">% of cost</option><option value="fixed">Fixed ₹</option></select></td>
      <td><input type="number" value={r.value} onChange={set('value')} style={{ width: 80 }} /></td>
      <td><input type="number" value={r.min_amount ?? ''} onChange={set('min_amount')} style={{ width: 80 }} /></td>
      <td><input type="number" value={r.max_amount ?? ''} onChange={set('max_amount')} style={{ width: 80 }} /></td>
      <td><select value={r.category_id ?? ''} onChange={set('category_id')}><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td>
      <td><input type="checkbox" checked={Boolean(r.active)} onChange={set('active')} /></td>
      <td><button className="btn ghost small" disabled={busy || !r.name} onClick={() => onSave(r)}>{r._new ? 'Add' : 'Save'}</button></td>
    </tr>
  );
}

function PlanRow({ plan, onSave, busy }) {
  const [p, setP] = useState(plan);
  const set = (k) => (e) => setP({ ...p, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <tr>
      <td><input value={p.name} onChange={set('name')} placeholder={p._new ? 'New plan' : ''} /></td>
      <td><input type="number" value={p.price_monthly} onChange={set('price_monthly')} style={{ width: 90 }} /> <span className="muted tiny">{rupees(p.price_monthly)}</span></td>
      <td><textarea rows={2} value={p.benefits} onChange={set('benefits')} /></td>
      <td><input type="number" value={p.sort_order} onChange={set('sort_order')} style={{ width: 60 }} /></td>
      <td><input type="checkbox" checked={Boolean(p.active)} onChange={set('active')} /></td>
      <td><button className="btn ghost small" disabled={busy || !p.name} onClick={() => onSave(p)}>{p._new ? 'Add' : 'Save'}</button></td>
    </tr>
  );
}

import { Fragment, useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, Modal, fmtDateTime, routeLabel } from '../shared/ui.jsx';
import { Decision, PATHS, INTENTS, STEPS, REASONS, LADDER } from './decisions.jsx';

/** The steps the AI took, e.g. "router → concierge" or "router → exception:custom". */
const flow = (trace = []) => trace.filter((t) => !t.stage.endsWith('-call')).map((t) => `${t.stage}${t.action ? `:${t.action}` : t.reason ? `:${t.reason}` : t.ok === false ? ' ✗' : ''}`).join(' → ');

const OUTCOMES = ['service', 'cart', 'self_service', 'custom', 'emergency', 'out_of_scope', 'follow_up', 'chat'];
const NONE = { outcome: '', path: '', intent: '', qc: '', pc: '', step: '', reason: '', ladder: '', tests: '' };

export default function AiLogs() {
  const { client } = useSession();
  const [f, setF] = useState(NONE);
  const areas = useLoad(() => client.get('/admin/query-categories'));
  const { data, error, loading } = useLoad(() => client.get(`/admin/ai-logs?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`), [JSON.stringify(f)]);
  const [open, setOpen] = useState(null);
  const [need, setNeed] = useState(null);
  const pcs = (areas.data?.pcs || []).filter((p) => p.active && (!f.qc || p.qc_code === f.qc));
  const pick = (k, label, options) => (
    <select aria-label={label} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value, ...(k === 'qc' ? { pc: '' } : {}) })}>
      <option value="">{label}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div>
      <div className="page-head"><h1>AI decisions log</h1></div>
      <p className="muted small">Every AI decision and the reason for it, newest first (200 at most). Click a row for the full output, or “Timeline” to follow one need from the first message to the booking. “Gaps” lists what residents asked for that Habrio does not cover yet.</p>
      <div className="filters">
        {pick('tests', 'Residents', [['1', 'Tests (test chat and evals)']])}
        {pick('outcome', 'All outcomes', [...OUTCOMES.map((o) => [o, o.replace(/_/g, ' ')]), ['gap', 'gaps: needs Habrio does not cover']])}
        {pick('path', 'Any path', Object.entries(PATHS))}
        {pick('intent', 'Any intent', Object.entries(INTENTS))}
        {pick('step', 'Any step', Object.entries(STEPS))}
        {pick('reason', 'Any reason', (data?.reasons || []).map((r) => [r, REASONS[r] || r.replace(/_/g, ' ')]))}
        {pick('ladder', 'Any fallback step', Object.entries(LADDER).map(([k, v]) => [k, `${k}: ${v}`]))}
        {pick('qc', 'Any area', (areas.data?.qcs || []).map((q) => [q.code, `${q.icon} ${q.name}`]))}
        {pick('pc', 'Any provider', pcs.map((p) => [p.code, `${p.icon} ${p.name}`]))}
        {Object.values(f).some(Boolean) && <button className="btn link small" onClick={() => setF(NONE)}>Clear</button>}
      </div>
      {loading && !data ? <Loading /> : error ? <ErrorNote error={error} /> : !data.logs.length ? <p className="muted">Nothing matches these filters.</p> : (
        <table className="table clickable">
          <thead><tr><th>When</th><th>Who</th><th>Message</th><th>Decision</th><th>Routed to</th><th>Engine</th><th>ms</th></tr></thead>
          <tbody>{data.logs.map((l) => (
            <Fragment key={l.id}>
              <tr onClick={() => setOpen(open === l.id ? null : l.id)} className={l.error ? 'warn-row' : ''}>
                <td className="nowrap small">{fmtDateTime(l.created_at)}</td>
                <td className="small">{l.user_name}{l.is_test ? ' (test)' : ''}</td>
                <td>{l.input_text}{l.photo_count ? ` 📷×${l.photo_count}` : ''}</td>
                <td className="small">
                  {l.turns?.length ? l.turns.map((t) => (
                    <div key={t.id}><Decision t={t} />
                      {t.need_id && !l.is_test && <button className="btn link small" onClick={(e) => { e.stopPropagation(); setNeed(t.need_id); }}>Timeline</button>}
                    </div>
                  )) : <>{l.output?.outcome}<div className="muted">{flow(l.output?.trace)}</div></>}
                </td>
                <td className="small">{l.output?.route ? routeLabel(l.output.route) : l.output?.gap ? `Gap (${l.output.gap.handling.replace('_', ' ')}): ${l.output.gap.need}${l.output.gap.qc_name ? ` · ${l.output.gap.qc_name}` : ''}` : ''}</td>
                <td className="small">{l.engine}{l.context_version ? ` · v${l.context_version}` : ''}</td>
                <td className="small">{l.latency_ms}</td>
              </tr>
              {open === l.id && (
                <tr><td colSpan={7}>
                  {l.error && <div className="error-note">{l.error}</div>}
                  {l.turns?.length > 0 && <div className="muted small">{flow(l.output?.trace)}{l.turns[0].classify_ms ? ` · reading ${l.turns[0].classify_ms} ms` : ''}{l.turns[0].respond_ms ? ` · answering ${l.turns[0].respond_ms} ms` : ''}</div>}
                  <pre className="pre">{JSON.stringify(l.output, null, 2)}</pre>
                </td></tr>
              )}
            </Fragment>
          ))}</tbody>
        </table>
      )}
      {need && <NeedTimeline id={need} onClose={() => setNeed(null)} />}
    </div>
  );
}

/** One need, from the first message to the booking: what the resident wrote, what the chat decided and why, what it said. */
function NeedTimeline({ id, onClose }) {
  const { client } = useSession();
  const { data, error, loading } = useLoad(() => client.get(`/admin/ai-logs/need/${id}`), [id]);
  const n = data?.need;
  return (
    <Modal title={n?.summary || 'Timeline'} onClose={onClose} wide>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <>
          {n && <p className="small">{n.category_name ? `${n.pc_code} ${n.category_name}` : 'No provider yet'} · {n.stage.replace(/_/g, ' ')}{n.request_id ? ` · request ${n.request_id}` : ''}</p>}
          {n && Object.keys(n.slots || {}).length > 0 && <p className="muted small">Known: {Object.entries(n.slots).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')}</p>}
          {data.turns.map((t) => (
            <div key={t.id} className="turn">
              <div><b>Resident:</b> {t.input_text}</div>
              <div className="small"><Decision t={t} /></div>
              {t.reply && <div className="muted">{t.reply}</div>}
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}

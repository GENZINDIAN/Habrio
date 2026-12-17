import { Fragment, useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, fmtDateTime, routeLabel } from '../shared/ui.jsx';

/** The steps the AI took, e.g. "router → concierge" or "router → exception:custom". */
const flow = (trace = []) => trace.filter((t) => !t.stage.endsWith('-call')).map((t) => `${t.stage}${t.action ? `:${t.action}` : t.reason ? `:${t.reason}` : t.ok === false ? ' ✗' : ''}`).join(' → ');

export default function AiLogs() {
  const { client } = useSession();
  const [outcome, setOutcome] = useState('');
  const { data, error, loading } = useLoad(() => client.get(`/admin/ai-logs?outcome=${outcome}`), [outcome]);
  const [open, setOpen] = useState(null);
  return (
    <div>
      <div className="page-head">
        <h1>AI decisions log</h1>
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="">All outcomes</option>
          {['service', 'cart', 'self_service', 'custom', 'emergency', 'out_of_scope', 'follow_up', 'chat'].map((o) => <option key={o} value={o}>{o}</option>)}
          <option value="gap">gaps: needs Habrio does not cover</option>
        </select>
      </div>
      <p className="muted small">Every AI decision, for the weekly review of misrouted chats. "Gaps" lists what residents asked for that Habrio does not cover yet: a guide to what to add next. Click a row to see the full output.</p>
      {loading ? <Loading /> : error ? <ErrorNote error={error} /> : (
        <table className="table clickable">
          <thead><tr><th>When</th><th>Who</th><th>Message</th><th>Outcome</th><th>Routed to</th><th>Flow</th><th>Engine</th><th>ms</th></tr></thead>
          <tbody>{data.logs.map((l) => (
            <Fragment key={l.id}>
              <tr onClick={() => setOpen(open === l.id ? null : l.id)} className={l.error ? 'warn-row' : ''}>
                <td className="nowrap small">{fmtDateTime(l.created_at)}</td>
                <td className="small">{l.user_name}{l.is_test ? ' (test)' : ''}</td>
                <td>{l.input_text}{l.photo_count ? ` 📷×${l.photo_count}` : ''}</td>
                <td>{l.output?.outcome}</td>
                <td className="small">{l.output?.route ? routeLabel(l.output.route) : l.output?.gap ? `Gap (${l.output.gap.handling.replace('_', ' ')}): ${l.output.gap.need}${l.output.gap.qc_name ? ` · ${l.output.gap.qc_name}` : ''}` : ''}</td>
                <td className="small">{flow(l.output?.trace)}</td>
                <td className="small">{l.engine}{l.context_version ? ` · v${l.context_version}` : ''}</td>
                <td className="small">{l.latency_ms}</td>
              </tr>
              {open === l.id && (
                <tr><td colSpan={8}>
                  {l.error && <div className="error-note">{l.error}</div>}
                  <pre className="pre">{JSON.stringify(l.output, null, 2)}</pre>
                </td></tr>
              )}
            </Fragment>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}

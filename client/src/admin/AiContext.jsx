import { useEffect, useState } from 'react';
import { useSession } from '../shared/Login.jsx';
import { useLoad, Loading, ErrorNote, useAction, fmtDateTime, Modal, routeLabel } from '../shared/ui.jsx';
import { useSocieties } from './common.jsx';

const FIELDS = [
  ['about_habrio', 'About Habrio: what Habrio is, how it works, prices and fees (general questions are answered from this)', 14],
  ['persona', 'Persona and tone', 4],
  ['in_scope', 'What Habrio does (in scope)', 3],
  ['out_of_scope', 'Out of scope', 3],
  ['out_of_scope_text', 'Redirect text for out-of-scope questions', 2],
  ['self_service_rules', 'Self-service rules (nearby places)', 3],
  ['custom_request_rules', 'Custom request rules', 4],
  ['extra_rules', 'Other rules and guardrails', 4],
  ['conversation_rules', 'How the conversation should flow (added to every chat; e.g. "for maids always ask about pets")', 4],
];

export default function AiContext() {
  const { client } = useSession();
  const { data, error, loading, reload } = useLoad(() => client.get('/admin/ai-context'));
  const [content, setContent] = useState(null);
  const [notes, setNotes] = useState('');
  const [busy, run] = useAction();
  const [viewing, setViewing] = useState(null);

  useEffect(() => {
    if (!data) return;
    const base = data.draft || data.published;
    setContent(base?.content || {});
    setNotes(data.draft?.test_notes || '');
  }, [data]);

  if (loading || !content) return <Loading />;
  if (error) return <ErrorNote error={error} />;

  const saveDraft = () => run(() => client.put('/admin/ai-context/draft', { content, testNotes: notes }), 'Draft saved').then((r) => r && reload(true));
  const publish = async () => {
    if (!(await run(() => client.put('/admin/ai-context/draft', { content, testNotes: notes })))) return;
    if (await run(() => client.post('/admin/ai-context/publish'), 'Published: residents now get this version')) reload(true);
  };
  const discard = () => run(() => client.del('/admin/ai-context/draft'), 'Draft discarded').then((r) => r && reload(true));

  return (
    <div>
      <div className="page-head">
        <h1>AI context</h1>
        <div className="muted small">
          Live: version {data.published?.version ?? '–'}{data.published?.published_at ? ` (published ${fmtDateTime(data.published.published_at)})` : ''}
          {data.draft && <> · <b>Draft v{data.draft.version} not published</b></>}
        </div>
      </div>
      <p className="muted small">This is what Habrio's AI knows about how to behave. Categories, booking cards and nearby places are added automatically from their own pages. Per-society notes live in Societies. Try changes in the test chat before publishing.</p>
      <Limits limits={data.limits} />
      <div className="two-col">
        <div>
          {FIELDS.map(([k, label, rows]) => (
            <label key={k} className="field"><span>{label}</span>
              <textarea rows={rows} value={content[k] || ''} onChange={(e) => setContent({ ...content, [k]: e.target.value })} />
            </label>
          ))}
          <label className="field"><span>Test notes (what you changed and why)</span><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <div className="row wrap">
            <button className="btn ghost" disabled={busy} onClick={saveDraft}>Save draft</button>
            <button className="btn primary" disabled={busy} onClick={publish}>Publish</button>
            {data.draft && <button className="btn ghost danger" disabled={busy} onClick={discard}>Discard draft</button>}
          </div>
          <h3>Versions</h3>
          <table className="table clickable">
            <thead><tr><th>Version</th><th>Status</th><th>By</th><th>Published</th><th>Notes</th></tr></thead>
            <tbody>{data.versions.map((v) => (
              <tr key={v.id} onClick={() => client.get(`/admin/ai-context/${v.id}`).then((r) => setViewing(r.version))}>
                <td>v{v.version}</td><td>{v.status}</td><td>{v.author}</td><td>{fmtDateTime(v.published_at)}</td><td className="small">{v.test_notes}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <TestChat content={content} />
      </div>
      {viewing && (
        <Modal title={`Version ${viewing.version} (${viewing.status})`} onClose={() => setViewing(null)} wide>
          {FIELDS.map(([k, label]) => <div key={k}><b>{label}</b><p className="pre">{viewing.content[k]}</p></div>)}
          <button className="btn ghost" onClick={() => { setContent(viewing.content); setViewing(null); }}>Copy into the editor</button>
        </Modal>
      )}
    </div>
  );
}

/** How long Habrio may keep asking before it shows what it has. Saved straight away, no publish needed. */
function Limits({ limits = {} }) {
  const { client } = useSession();
  const [v, setV] = useState({ ai_max_questions: limits.ai_max_questions ?? 4, ai_soft_questions: limits.ai_soft_questions ?? 1, ai_confidence: limits.ai_confidence ?? 0.6 });
  const [busy, run] = useAction();
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <div className="panel pad" style={{ marginBottom: 14 }}>
      <b>Conversation limits</b>
      <p className="muted small">The AI proposes; these rules decide. Fewer questions means a faster booking card, more means a more exact one.</p>
      <div className="row">
        <label className="field"><span>Never ask more than (questions per need)</span><input type="number" min="1" max="8" value={v.ai_max_questions} onChange={set('ai_max_questions')} /></label>
        <label className="field"><span>Optional details only within the first N questions (0 = never)</span><input type="number" min="0" max="6" value={v.ai_soft_questions} onChange={set('ai_soft_questions')} /></label>
        <label className="field"><span>Sure enough to skip "which one?" (0.3–0.95)</span><input type="number" step="0.05" min="0.3" max="0.95" value={v.ai_confidence} onChange={set('ai_confidence')} /></label>
        <button className="btn ghost" disabled={busy} onClick={() => run(() => client.put('/admin/settings', {
          ai_max_questions: Number(v.ai_max_questions) || 4, ai_soft_questions: v.ai_soft_questions !== '' && Number.isFinite(Number(v.ai_soft_questions)) ? Number(v.ai_soft_questions) : 1, ai_confidence: Number(v.ai_confidence) || 0.6,
        }), 'Limits saved')}>Save limits</button>
      </div>
    </div>
  );
}

function TestChat({ content }) {
  const { client } = useSession();
  const societies = useSocieties();
  const [societyId, setSocietyId] = useState('');
  const [history, setHistory] = useState([]);
  const [text, setText] = useState('');
  const [busy, run] = useAction();
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    const msg = text;
    setText('');
    const r = await run(() => client.post('/admin/ai-context/test', { text: msg, content, societyId: societyId || undefined, history }));
    if (r) setHistory([...history, { sender: 'resident', body: msg }, { sender: 'ai', body: r.result.reply, result: r.result }]);
  };
  return (
    <div className="test-chat">
      <div className="row between">
        <b>Test chat (uses the text in the editor, not saved)</b>
        <button className="btn link small" onClick={() => setHistory([])}>Clear</button>
      </div>
      <select value={societyId} onChange={(e) => setSocietyId(e.target.value)}>
        <option value="">First society</option>
        {societies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <div className="test-scroll">
        {history.length === 0 && <p className="muted small">Try: "what can you do?", "I want to plan a birthday party", "I need a maid", "shower mixer is broken", "who won the match?".</p>}
        {history.map((m, i) => (
          <div key={i} className={`bubble ${m.sender === 'resident' ? 'mine' : 'ai'}`}>
            {m.body}
            {m.result && (
              <div className="ai-meta">
                <b>{m.result.outcome}</b>
                {m.result.route && <> · {routeLabel(m.result.route)}</>}
                {m.result.urgency === 'urgent' && ' · urgent'} · {m.result.engine}
                {m.result.ai_error && <div className="error-note small">{m.result.ai_error}</div>}
                {Object.keys(m.result.card || {}).length > 0 && <pre>{JSON.stringify(m.result.card, null, 1)}</pre>}
                {m.result.places?.length > 0 && <div>Places: {m.result.places.map((p) => p.name).join(', ')}</div>}
                {m.result.custom_brief && <div>Brief: {m.result.custom_brief}</div>}
                {m.result.pending && <div>Waiting for: {m.result.pending.kind === 'route' ? 'which provider' : m.result.pending.kind === 'explore' ? 'more about the need' : (m.result.pending.fields || []).join(', ') || 'free question'}</div>}
                {m.result.not_feasible && <div>Not feasible: {m.result.not_feasible.reason}</div>}
                {m.result.missing?.length > 0 && <div>Missing on the card: {m.result.missing.join(', ')}</div>}
                {m.result.trace?.length > 0 && <div>Flow: {m.result.trace.filter((t) => !t.stage.endsWith('-call')).map((t) => `${t.stage}${t.action ? `:${t.action}` : t.reason ? `:${t.reason}` : ''}`).join(' → ')}</div>}
                {m.result.quick_replies?.length > 0 && <div>Chips: {m.result.quick_replies.join(' | ')}</div>}
              </div>
            )}
          </div>
        ))}
      </div>
      <form className="chat-input" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type as a resident…" />
        <button className="btn primary" disabled={busy}>{busy ? '…' : 'Send'}</button>
      </form>
    </div>
  );
}

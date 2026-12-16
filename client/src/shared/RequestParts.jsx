// Pieces of a request screen shared by the resident and Assistant apps.
import { useState } from 'react';
import { STATUS_LABEL, fmtDateTime, Photos, PhotoPicker, useAction, toast } from './ui.jsx';

const EVENT_ICON = { status: '●', assign: '👷', note: '📝', modified: '✏️', quote: '💬', call: '📞', rating: '⭐', escalation: '⚠️' };

export function Timeline({ events, showInternal }) {
  const list = showInternal ? events : events.filter((e) => !String(e.note).startsWith('[internal]'));
  return (
    <ol className="timeline">
      {list.map((e) => (
        <li key={e.id} className={`ev ev-${e.event}`}>
          <span className="ev-icon">{EVENT_ICON[e.event] || '•'}</span>
          <div>
            <div>
              {e.event === 'status' && e.to_status ? <b>{STATUS_LABEL[e.to_status] || e.to_status}</b> : null}
              {e.note && <span> {e.event === 'status' && e.to_status ? '· ' : ''}{e.note}</span>}
            </div>
            <Photos urls={e.photos} small />
            <div className="muted small">{fmtDateTime(e.created_at)}{e.actor_name ? ` · ${e.actor_name}` : ''}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** In-app chat inside a request, between the resident and the Assistant. */
export function RequestChat({ client, request, me, onSent }) {
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, run] = useAction();
  const send = async (e) => {
    e.preventDefault();
    if (!text.trim() && !photos.length) return;
    const ok = await run(() => client.post(`/requests/${request.id}/messages`, { body: text, attachments: photos }));
    if (ok) {
      setText('');
      setPhotos([]);
      onSent?.();
    }
  };
  return (
    <div className="req-chat">
      {request.messages.length === 0 && <p className="muted small">No messages yet.</p>}
      {request.messages.map((m) => (
        <div key={m.id} className={`bubble ${m.sender_id === me.id ? 'mine' : 'theirs'}`}>
          <div className="who">{m.sender_role === 'resident' ? m.sender_name : `${m.sender_name} (Habrio)`}</div>
          {m.body}
          <Photos urls={m.attachments} small />
          <div className="time">{fmtDateTime(m.created_at)}</div>
        </div>
      ))}
      <form className="chat-input" onSubmit={send}>
        <PhotoPicker client={client} value={photos} onChange={setPhotos} label="" />
        <input value={text} placeholder="Write a message…" onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" disabled={busy}>Send</button>
      </form>
    </div>
  );
}

export function CallButton({ client, request, to, label, onDone }) {
  const [busy, run] = useAction();
  const call = async () => {
    const r = await run(() => client.post(`/requests/${request.id}/call`, { to }));
    if (r) {
      toast(r.message);
      onDone?.();
    }
  };
  return <button className="btn ghost" disabled={busy} onClick={call}>📞 {label}</button>;
}

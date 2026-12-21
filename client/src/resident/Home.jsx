// The resident's home screen, top to bottom: a greeting, the chat box, the requests that are active or scheduled, and
// recent chats. Typing here opens a new chat.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { PhotoPicker, StatusBadge, useLoad, timeAgo, toast } from '../shared/ui.jsx';
import { readable } from '../../../server/lib/cards.js';
import { Icon } from './parts.jsx';

const ACTIVE = ['created', 'assigned', 'quoted', 'in_progress', 'escalated'];

export default function Home() {
  const { user, client } = useSession();
  const navigate = useNavigate();
  const chats = useLoad(() => client.get('/resident/conversations?limit=3'));
  const reqs = useLoad(() => client.get('/resident/requests'), [], { poll: 15000 });
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [starting, setStarting] = useState(false);

  // A fresh chat, with the first message sent as soon as it opens
  const start = async (msgText, msgPhotos = []) => {
    if (starting || (!msgText.trim() && !msgPhotos.length)) return;
    setStarting(true);
    try {
      const { conversation } = await client.post('/resident/conversation/new');
      navigate(`/resident/chat/${conversation.id}`, { state: { first: { text: msgText, photos: msgPhotos } } });
    } catch (e) {
      toast(e.message, 'err');
      setStarting(false);
    }
  };

  const active = (reqs.data?.requests || []).filter((r) => ACTIVE.includes(r.status));

  return (
    <div className="home">
      <h1>Hi {user.name.split(' ')[0]},<br />what do you need today?</h1>
      <p className="home-lead">Type it in your own words, or send a photo.</p>

      <form className="home-ask" onSubmit={(e) => { e.preventDefault(); start(text, photos); }}>
        <PhotoPicker client={client} value={photos} onChange={setPhotos} label="" />
        <input value={text} placeholder="Tell Habrio what you need…" onChange={(e) => setText(e.target.value)} aria-label="Message Habrio" />
        <button className="send" aria-label="Send" disabled={starting || (!text.trim() && !photos.length)}><Icon name="send" /></button>
      </form>

      <section>
        <div className="home-h"><h4>Active &amp; scheduled</h4>{active.length > 0 && <Link to="/resident/requests" className="small">All requests</Link>}</div>
        {active.length === 0
          ? <p className="soft">Nothing active right now. Anything you book shows up here.</p>
          : (
            <div className="home-list">
              {active.slice(0, 4).map((r) => (
                <Link key={r.id} to={`/resident/requests/${r.id}`} className="home-row">
                  <span className="home-ico">{r.type === 'custom' ? '✨' : r.category_icon}</span>
                  <span className="home-text">
                    <b>{r.title}</b>
                    <small>{when(r) || `${r.code} · ${r.type === 'custom' ? 'Custom request' : r.category_name}`}</small>
                    {r.quote_status === 'sent' && <small className="attention">Quote waiting for you</small>}
                  </span>
                  <StatusBadge status={r.status} />
                </Link>
              ))}
            </div>
          )}
      </section>

      {chats.data?.conversations?.length > 0 && (
        <section>
          <div className="home-h"><h4>Recent chats</h4><Link to="/resident/chat" className="small">Open chat</Link></div>
          <div className="home-list">
            {chats.data.conversations.map((c) => (
              <Link key={c.id} to={`/resident/chat/${c.id}`} className="home-row">
                <span className="home-ico">💬</span>
                <span className="home-text">
                  <b>{c.first_text || 'Photo'}</b>
                  <small>{c.last_reply ? c.last_reply.split('\n')[0] : 'No reply yet'}</small>
                </span>
                <span className="home-meta">{timeAgo(c.updated_at)}{c.raised > 0 && <em>Request raised</em>}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** When a booking is scheduled, as a person would say it: "Today · As soon as possible", "Thu, 18 Dec · Evening (4–8 pm)". */
const when = (r) => [r.preferred_date && readable({ type: 'date' }, r.preferred_date), r.time_window].filter(Boolean).join(' · ');

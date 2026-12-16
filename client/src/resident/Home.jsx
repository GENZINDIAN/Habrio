// The resident's home screen, top to bottom: a greeting, the chat box, recent chats, categories to start from,
// and the requests that are active or scheduled. Typing here (or picking a category) opens a new chat.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '../shared/Login.jsx';
import { PhotoPicker, StatusBadge, useLoad, timeAgo, toast } from '../shared/ui.jsx';
import { Icon, Options, Sheet } from './parts.jsx';

const ACTIVE = ['created', 'assigned', 'quoted', 'in_progress', 'escalated'];

export default function Home() {
  const { user, client } = useSession();
  const navigate = useNavigate();
  const home = useLoad(() => client.get('/resident/home'));
  const chats = useLoad(() => client.get('/resident/conversations?limit=3'));
  const reqs = useLoad(() => client.get('/resident/requests'), [], { poll: 15000 });
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState([]);
  const [starting, setStarting] = useState(false);
  const [picking, setPicking] = useState(null);

  // A fresh chat, with the first message sent as soon as it opens
  const start = async (msgText, msgPhotos = [], hint) => {
    if (starting || (!msgText.trim() && !msgPhotos.length)) return;
    setStarting(true);
    try {
      const { conversation } = await client.post('/resident/conversation/new');
      navigate(`/resident/chat/${conversation.id}`, { state: { first: { text: msgText, photos: msgPhotos, hint } } });
    } catch (e) {
      toast(e.message, 'err');
      setStarting(false);
    }
  };

  const active = (reqs.data?.requests || []).filter((r) => ACTIVE.includes(r.status));
  const areas = home.data?.areas || [];

  return (
    <div className="home">
      <h1>Hi {user.name.split(' ')[0]},<br />can I do something for you?</h1>

      <form className="home-ask" onSubmit={(e) => { e.preventDefault(); start(text, photos); }}>
        <PhotoPicker client={client} value={photos} onChange={setPhotos} label="" />
        <input value={text} placeholder="Tell Habrio what you need…" onChange={(e) => setText(e.target.value)} aria-label="Message Habrio" />
        <button className="send" aria-label="Send" disabled={starting || (!text.trim() && !photos.length)}><Icon name="send" /></button>
      </form>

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

      {areas.length > 0 && <Categories areas={areas} onPick={setPicking} />}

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

      {picking && (
        <Sheet title={`${picking.icon} ${picking.name}`} onClose={() => setPicking(null)}>
          <Options options={picking.types.map((t) => ({ label: t.name, code: t.code }))}
            onPick={(label) => { const pc = picking.types.find((t) => t.name === label)?.code; setPicking(null); start(label, [], pc ? { pc } : undefined); }}
            onType={() => setPicking(null)} />
        </Sheet>
      )}
    </div>
  );
}

/** The categories Habrio can book or point to nearby, as tiles. Also used in an empty chat. */
export function Categories({ areas, onPick }) {
  const groups = [['Order for delivery', areas.filter((a) => a.shop)], ['Book a service', areas.filter((a) => !a.shop)]];
  return groups.map(([title, list]) => list.length > 0 && (
    <section key={title}>
      <h4>{title}</h4>
      <div className="tiles">
        {list.map((a) => <button key={a.code} className="tile" onClick={() => onPick(a)}><span>{a.icon}</span>{a.name.replace(/^Home Deliver(y|ies) - /, '')}</button>)}
      </div>
    </section>
  ));
}

const isoDay = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + offset * 86400000));

/** When a booking is scheduled, as a person would say it: "Today · As soon as possible", "Thu 18 Dec · 4-6 pm". */
function when(r) {
  let day = '';
  if (r.preferred_date) {
    day = r.preferred_date === isoDay(0) ? 'Today' : r.preferred_date === isoDay(1) ? 'Tomorrow'
      : new Date(`${r.preferred_date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  const slot = r.time_window || r.delivery_slot || '';
  return [day, slot].filter(Boolean).join(' · ');
}

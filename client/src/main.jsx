import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import './styles.css';
import { Toasts } from './shared/ui.jsx';
import ResidentApp from './resident/ResidentApp.jsx';
import AssistantApp from './assistant/AssistantApp.jsx';
import AdminApp from './admin/AdminApp.jsx';

function Landing() {
  const apps = [
    { to: '/resident', icon: '🏠', title: 'Resident app', text: 'Chat with Habrio, book services, raise custom requests, track and rate.' },
    { to: '/assistant', icon: '🧑‍💼', title: 'Habrio Assistant app', text: 'Request queue, assign providers, quotes for custom requests, escalations.' },
    { to: '/admin', icon: '⚙️', title: 'Admin dashboard', text: 'Categories, booking cards, AI context with test chat, providers, plans, reports.' },
  ];
  return (
    <div className="landing">
      <h1>🏠 Habrio</h1>
      <p className="muted">Version 1 for testing. Open each app in its own browser tab to try a request end to end.</p>
      <div className="landing-grid">
        {apps.map((a) => (
          <Link key={a.to} to={a.to} className="landing-card">
            <div className="big-icon">{a.icon}</div>
            <h2>{a.title}</h2>
            <p>{a.text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * The hosted test version asks for an access code first (SITE_PASSWORD on the server). On this computer there is
 * no code, so the apps open straight away. If the code is needed again later, any API call brings this screen back.
 */
function SiteGate({ children }) {
  const [state, setState] = useState('checking'); // checking | open | locked
  useEffect(() => {
    fetch('/api/site').then((r) => r.json()).then((d) => setState(d.locked ? 'locked' : 'open')).catch(() => setState('open'));
    const lock = () => setState('locked');
    window.addEventListener('habrio:site-locked', lock);
    return () => window.removeEventListener('habrio:site-locked', lock);
  }, []);
  if (state === 'checking') return null;
  if (state === 'locked') return <AccessCode onOpen={() => setState('open')} />;
  return children;
}

function AccessCode({ onOpen }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/site/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok) onOpen();
      else setError(data.error || 'That access code is not right.');
    } catch {
      setError('Cannot reach Habrio. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="access" onSubmit={submit}>
      <h1>🏠 Habrio</h1>
      <p className="muted">This is a test version. Enter the access code you were given.</p>
      <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Access code" aria-label="Access code" autoFocus autoComplete="off" />
      {error && <p className="access-error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Open Habrio'}</button>
    </form>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <SiteGate>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/resident/*" element={<ResidentApp />} />
          <Route path="/assistant/*" element={<AssistantApp />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="*" element={<Landing />} />
        </Routes>
      </SiteGate>
      <Toasts />
    </BrowserRouter>
  </StrictMode>,
);

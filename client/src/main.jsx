import { StrictMode } from 'react';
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

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/resident/*" element={<ResidentApp />} />
        <Route path="/assistant/*" element={<AssistantApp />} />
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<Landing />} />
      </Routes>
      <Toasts />
    </BrowserRouter>
  </StrictMode>,
);

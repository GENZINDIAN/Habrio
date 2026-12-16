// Admin dashboard for founders and ops.
import { Routes, Route, NavLink } from 'react-router-dom';
import { AuthGate, useSession } from '../shared/Login.jsx';
import Reports from './Reports.jsx';
import Requests from './Requests.jsx';
import Providers from './Providers.jsx';
import Places from './Places.jsx';
import Categories from './Categories.jsx';
import AiContext from './AiContext.jsx';
import Societies from './Societies.jsx';
import Users from './Users.jsx';
import Pricing from './Pricing.jsx';
import AiLogs from './AiLogs.jsx';
import QueryCategories from './QueryCategories.jsx';
import Mechanisms from './Mechanisms.jsx';

const NAV = [
  ['', '📊', 'Reports'],
  ['requests', '📋', 'Requests'],
  ['providers', '👷', 'Providers & shops'],
  ['places', '📍', 'Nearby places'],
  ['query-categories', '🧭', 'Query categories'],
  ['categories', '🗂️', 'Provider categories & cards'],
  ['mechanisms', '⚙️', 'Fulfilment mechanisms'],
  ['ai', '🤖', 'AI context'],
  ['societies', '🏢', 'Societies'],
  ['users', '👥', 'Users'],
  ['pricing', '💰', 'Pricing & plans'],
  ['ai-logs', '🧾', 'AI decisions log'],
];

export default function AdminApp() {
  return (
    <AuthGate app="admin">
      <Shell />
    </AuthGate>
  );
}

function Shell() {
  const { user, logout } = useSession();
  return (
    <div className="admin">
      <aside className="sidebar">
        <div className="side-brand">🏠 Habrio Admin</div>
        <nav>
          {NAV.map(([to, icon, label]) => (
            <NavLink key={to} end={to === ''} to={`/admin${to ? `/${to}` : ''}`}>{icon} {label}</NavLink>
          ))}
        </nav>
        <div className="side-foot small">
          {user.name}<br />
          <a href="/assistant" target="_blank" rel="noreferrer">Open Assistant app ↗</a><br />
          <button className="btn link small" onClick={logout}>Log out</button>
        </div>
      </aside>
      <main className="admin-main">
        <Routes>
          <Route index element={<Reports />} />
          <Route path="requests" element={<Requests />} />
          <Route path="providers" element={<Providers />} />
          <Route path="places" element={<Places />} />
          <Route path="query-categories" element={<QueryCategories />} />
          <Route path="routing" element={<QueryCategories />} />
          <Route path="mechanisms" element={<Mechanisms />} />
          <Route path="categories" element={<Categories />} />
          <Route path="ai" element={<AiContext />} />
          <Route path="societies" element={<Societies />} />
          <Route path="users" element={<Users />} />
          <Route path="pricing" element={<Pricing />} />
          <Route path="ai-logs" element={<AiLogs />} />
        </Routes>
      </main>
    </div>
  );
}

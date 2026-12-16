// Phone + OTP login used by all three apps. Residents with a new number continue to sign-up.
import { useEffect, useState, createContext, useContext, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api, getToken, setToken, clearToken } from '../api.js';
import { Loading } from './ui.jsx';

const APP_TITLES = {
  resident: { title: 'Habrio', sub: 'Your society\'s trusted help, in one chat' },
  assistant: { title: 'Habrio Assistant', sub: 'Request queue and provider assignment' },
  admin: { title: 'Habrio Admin', sub: 'Categories, AI, providers and reports' },
};

const ALLOWED = { resident: ['resident'], assistant: ['assistant', 'admin'], admin: ['admin'] };

const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

/** Shows the login screen until the user is logged in with a role that may use this app. */
export function AuthGate({ app, children }) {
  const [state, setState] = useState({ loading: true, user: null, error: null });
  const client = api(app);

  const load = useCallback(async () => {
    if (!getToken(app)) return setState({ loading: false, user: null });
    try {
      const { user } = await client.get('/auth/me');
      if (!ALLOWED[app].includes(user.role)) {
        clearToken(app);
        return setState({ loading: false, user: null, error: `The number ${user.phone} is a ${user.role} account and cannot use this app.` });
      }
      setState({ loading: false, user });
    } catch (e) {
      setState({ loading: false, user: null, error: e.status === 401 ? null : e.message });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app]);

  useEffect(() => { load(); }, [load]);

  const logout = () => {
    clearToken(app);
    setState({ loading: false, user: null });
  };

  if (state.loading) return <Loading />;
  if (!state.user) return <Login app={app} onDone={load} error={state.error} />;
  return (
    <SessionContext.Provider value={{ user: state.user, client, logout, reload: load, app }}>
      {children}
    </SessionContext.Provider>
  );
}

function Login({ app, onDone, error: initialError }) {
  const client = api(null);
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState(null);
  const [signupToken, setSignupToken] = useState(null);
  const [error, setError] = useState(initialError || null);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(null);

  useEffect(() => { client.get('/auth/config').then(setCfg).catch(() => {}); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const requestOtp = (p = phone) => go(async () => {
    const r = await client.post('/auth/request-otp', { phone: p });
    setDevCode(r.devCode || null);
    if (r.devCode) setCode(r.devCode);
    setStep('otp');
  });

  const verify = () => go(async () => {
    const r = await client.post('/auth/verify-otp', { phone, code });
    if (r.needsSignup) {
      if (app !== 'resident') throw new Error('This number is not registered as Habrio staff. Ask an admin to add you.');
      setSignupToken(r.signupToken);
      setStep('signup');
      return;
    }
    if (!ALLOWED[app].includes(r.role)) throw new Error(`This is a ${r.role} account. Open the ${r.role} app instead.`);
    setToken(app, r.token);
    onDone();
  });

  const t = APP_TITLES[app];
  const demo = (cfg?.demoUsers || []).filter((u) => ALLOWED[app].includes(u.role));

  return (
    <div className={`login-wrap app-${app}`}>
      <div className="login-card">
        <div className="brand-mark">🏠</div>
        <h1>{t.title}</h1>
        <p className="muted">{t.sub}</p>
        {error && <div className="error-note">{error}</div>}

        {step === 'phone' && (
          <form onSubmit={(e) => { e.preventDefault(); requestOtp(); }}>
            <label className="field">
              <span>Mobile number</span>
              <div className="phone-input">
                <span>+91</span>
                <input inputMode="numeric" autoFocus placeholder="98xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
            </label>
            <button className="btn primary block" disabled={busy}>{busy ? 'Sending…' : 'Get OTP'}</button>
          </form>
        )}

        {step === 'otp' && (
          <form onSubmit={(e) => { e.preventDefault(); verify(); }}>
            <p>Enter the 6-digit code sent to +91 {phone}</p>
            {devCode && <p className="dev-note">Test mode: no SMS is sent. The code is <b>{devCode}</b>.</p>}
            <label className="field">
              <span>OTP</span>
              <input inputMode="numeric" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
            <button className="btn primary block" disabled={busy}>{busy ? 'Checking…' : 'Verify'}</button>
            <button type="button" className="btn link" onClick={() => setStep('phone')}>Change number</button>
          </form>
        )}

        {step === 'signup' && <Signup signupToken={signupToken} onDone={(token) => { setToken('resident', token); onDone(); }} />}

        {step === 'phone' && demo.length > 0 && (
          <div className="demo-users">
            <p className="muted small">Test accounts (OTP 123456):</p>
            {demo.map((u) => (
              <button key={u.phone} className="chip" onClick={() => { setPhone(u.phone); requestOtp(u.phone); }}>
                {u.name} · {u.phone}
              </button>
            ))}
            {app === 'resident' && <p className="muted small">Or enter any other number to sign up as a new resident (invite code <b>LEVEL2026</b>).</p>}
          </div>
        )}
        <p className="small"><Link to="/">← All Habrio apps</Link></p>
      </div>
    </div>
  );
}

function Signup({ signupToken, onDone }) {
  const client = api(null);
  const [form, setForm] = useState({ inviteCode: '', name: '', towerId: '', flat: '', householdName: '' });
  const [society, setSociety] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const findSociety = async () => {
    setError(null);
    try { setSociety(await client.get(`/auth/society/${encodeURIComponent(form.inviteCode.trim())}`)); } catch (e) { setError(e.message); }
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await client.post('/auth/signup', { ...form, signupToken });
      onDone(r.token);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit}>
      <p><b>Welcome! Let's set up your home.</b></p>
      {error && <div className="error-note">{error}</div>}
      <label className="field">
        <span>Society invite code</span>
        <div className="row">
          <input value={form.inviteCode} onChange={set('inviteCode')} placeholder="From your society notice" />
          <button type="button" className="btn ghost" onClick={findSociety}>Check</button>
        </div>
      </label>
      {society && (
        <>
          <p className="ok-note">✓ {society.society.name}, {society.society.area}</p>
          <label className="field"><span>Your name</span><input value={form.name} onChange={set('name')} required /></label>
          <div className="row">
            <label className="field"><span>Tower</span>
              <select value={form.towerId} onChange={set('towerId')}>
                <option value="">Choose…</option>
                {society.towers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Flat</span><input value={form.flat} onChange={set('flat')} required /></label>
          </div>
          <label className="field"><span>Household name (optional)</span><input value={form.householdName} onChange={set('householdName')} placeholder="e.g. The Mehtas" /></label>
          <button className="btn primary block" disabled={busy}>{busy ? 'Creating…' : 'Create my account'}</button>
        </>
      )}
    </form>
  );
}

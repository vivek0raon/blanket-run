import React, { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const STORAGE_KEY = 'blanket_run_token';

const api = (path, body, token) =>
  fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body || {}),
  }).then(async r => {
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Request failed');
    return d;
  });

const formatCountdown = (expiresAt, now) => {
  if (!expiresAt) return '';
  const sec = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  if (sec >= 60) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${sec}s`;
};

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [user, setUser] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [authTab, setAuthTab] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', role: 'volunteer', orgName: '', location: 'Ranchi' });
  const [matchMap, setMatchMap] = useState({});
  const [state, setState] = useState({ needs: [], stock: [], runs: [], weather: { tempC: 12, city: 'Ranchi', coldWaveThresholdC: 8 }, claimTtlMs: 900000, metrics: { claimsBlocked: 0, claimsAutoReleased: 0 }, events: [] });
  const [msg, setMsg] = useState('');
  const [otpInputs, setOtpInputs] = useState({});
  const [claimQtys, setClaimQtys] = useState({});
  const [now, setNow] = useState(Date.now());
  const [needForm, setNeedForm] = useState({ shelter: '', item: 'blankets', qtyNeeded: 20, urgency: 'high', location: '' });
  const [stockForm, setStockForm] = useState({ point: '', item: 'blankets', qtyAvailable: 20, location: '' });
  const socketRef = useRef(null);

  useEffect(() => {
    fetch('/api/auth/personas').then(r => r.json()).then(setPersonas).catch(() => {});
  }, []);

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => setUser(d.user))
      .catch(() => {
        localStorage.removeItem(STORAGE_KEY);
        setToken('');
        setUser(null);
      });
  }, [token]);

  useEffect(() => {
    const s = io({ auth: { token } });
    socketRef.current = s;
    s.on('state', st => {
      setState(st);
      fetch('/api/matches')
        .then(r => r.json())
        .then(m => setMatchMap(Object.fromEntries(m.map(x => [x.needId, x]))))
        .catch(() => {});
    });
    return () => s.close();
  }, [token]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const saveSession = ({ token: nextToken, user: nextUser }) => {
    localStorage.setItem(STORAGE_KEY, nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setMsg('');
  };

  const logout = () => {
    localStorage.removeItem(STORAGE_KEY);
    setToken('');
    setUser(null);
    setMsg('');
  };

  const act = async fn => {
    try {
      await fn();
      setMsg('');
    } catch (e) {
      setMsg(e.message);
    }
  };

  const loginDemo = personaId => act(async () => saveSession(await api('/api/auth/demo', { personaId })));
  const submitAuth = e => {
    e.preventDefault();
    act(async () => {
      const path = authTab === 'register' ? '/api/auth/register' : '/api/auth/login';
      saveSession(await api(path, authForm));
    });
  };

  const uploadProof = (run, file) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => act(() => api(`/api/runs/${run.id}/proof`, { image: r.result }, token));
    r.readAsDataURL(file);
  };

  const claim = (need, maxClaimable) => {
    const stock = matchMap[need.id]?.match?.stock || state.stock.find(s => s.item === need.item && s.qtyAvailable > 0);
    if (!stock) return setMsg(`No ${need.item} in stock`);
    const qty = Number(claimQtys[need.id] ?? maxClaimable);
    if (!Number.isFinite(qty) || qty <= 0) return setMsg('Enter a valid quantity');
    act(() => api('/api/runs/claim', { needId: need.id, stockId: stock.id, qty }, token));
  };

  const deliverWithOtp = run => {
    const otp = (otpInputs[run.id] || '').trim();
    act(async () => {
      await api(`/api/runs/${run.id}/advance`, { to: 'delivered', otp }, token);
      setOtpInputs(prev => ({ ...prev, [run.id]: '' }));
    });
  };

  const tempC = state.weather?.tempC ?? 12;
  const coldWave = tempC <= (state.weather?.coldWaveThresholdC ?? 8);
  const ttlMs = state.claimTtlMs ?? 900000;

  if (!user) {
    return (
      <main className="auth-shell">
        <header>
          <h1>🧣 Blanket Run</h1>
          <p>Winter clothing relief with atomic claim-lock, shelter arrival OTPs, and cold-wave priority.</p>
        </header>
        {msg && <p className="error">{msg}</p>}

        <section className="auth-grid">
          <article>
            <h2>⚡ 1-Click Demo Personas</h2>
            <p className="muted">Jump straight into any role — no password typing required.</p>
            <div className="persona-list">
              {personas.map(p => (
                <button key={p.id} className="persona-btn" onClick={() => loginDemo(p.id)}>
                  <strong>{p.name}</strong>
                  <span className="muted">{p.role}{p.orgName ? ` · ${p.orgName}` : ''}</span>
                </button>
              ))}
            </div>
          </article>

          <article>
            <div className="row">
              <h2>{authTab === 'login' ? 'Sign In' : 'Create Account'}</h2>
              <div className="role-switch">
                <button type="button" className={authTab === 'login' ? 'active' : 'ghost'} onClick={() => setAuthTab('login')}>Sign In</button>
                <button type="button" className={authTab === 'register' ? 'active' : 'ghost'} onClick={() => setAuthTab('register')}>Register</button>
              </div>
            </div>
            <form className="stack-form" onSubmit={submitAuth}>
              {authTab === 'register' && (
                <>
                  <input placeholder="Your name" required value={authForm.name} onChange={e => setAuthForm({ ...authForm, name: e.target.value })} />
                  <select value={authForm.role} onChange={e => setAuthForm({ ...authForm, role: e.target.value })}>
                    <option value="volunteer">Volunteer (deliver runs)</option>
                    <option value="shelter">Shelter (post needs & issue OTP)</option>
                    <option value="hub">Collection Hub (add donated stock)</option>
                  </select>
                  {(authForm.role === 'shelter' || authForm.role === 'hub') && (
                    <input
                      placeholder={authForm.role === 'shelter' ? 'Shelter name (e.g. Night Shelter, Ranchi Station)' : 'Collection hub name'}
                      required
                      value={authForm.orgName}
                      onChange={e => setAuthForm({ ...authForm, orgName: e.target.value })}
                    />
                  )}
                  <input placeholder="City / area" value={authForm.location} onChange={e => setAuthForm({ ...authForm, location: e.target.value })} />
                </>
              )}
              <input type="email" placeholder="Email" required value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} />
              <input type="password" placeholder="Password" required value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} />
              <button type="submit">{authTab === 'login' ? 'Sign In' : 'Create Account'}</button>
            </form>
          </article>
        </section>
      </main>
    );
  }

  return (
    <main>
      <header>
        <div className="row">
          <div>
            <h1>🧣 Blanket Run</h1>
            <p>Donated winter clothing, delivered where it's needed — with claim-lock, shelter OTP, cold-wave priority & auto-expiry.</p>
          </div>
          <div className="user-pill">
            <span><b>{user.name}</b> · {user.role}{user.orgName ? ` (${user.orgName})` : ''}</span>
            <button className="ghost" onClick={logout}>Switch / Sign out</button>
          </div>
        </div>
        <div className="row controls-inline">
          <button onClick={() => act(() => api('/api/reset', {}, token))}>Reset demo</button>
        </div>
      </header>

      <section className={`panel ${coldWave ? 'cold-alert' : ''}`}>
        <div className="control-block">
          <strong>🌡️ {state.weather?.city || 'Ranchi'} Temp: {tempC}°C</strong>
          {coldWave
            ? <span className="badge cold">🥶 Cold-wave active (≤{state.weather?.coldWaveThresholdC ?? 8}°C) — urgent needs boosted</span>
            : <span className="muted">Normal winter temp (≤8°C triggers cold-wave boost)</span>}
          <div className="row">
            <input type="range" min="-2" max="20" step="1" value={tempC} onChange={e => act(() => api('/api/weather', { tempC: Number(e.target.value) }, token))} />
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 20 }, token))}>20°C Mild</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 4 }, token))}>4°C Cold Wave</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 0 }, token))}>0°C Freeze</button>
          </div>
        </div>
        <div className="control-block">
          <strong>⏱️ Claim pickup window: {ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)} min` : `${Math.round(ttlMs / 1000)}s (demo)`}</strong>
          <span className="muted">Unpicked claims auto-release stock back to pool</span>
          <div className="row">
            <button className={ttlMs === 900000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }, token))}>15 min</button>
            <button className={ttlMs === 30000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }, token))}>30s (demo)</button>
            <button className={ttlMs === 10000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }, token))}>10s (fast)</button>
          </div>
        </div>
      </section>

      {msg && <p className="error">{msg}</p>}

      <section className="stats">
        <article><h3>{state.needs.reduce((a, n) => a + n.qtyDelivered, 0)}</h3><p>items delivered</p></article>
        <article><h3>{state.stock.reduce((a, s) => a + s.qtyAvailable, 0)}</h3><p>items in stock</p></article>
        <article><h3>{state.runs.filter(r => r.status === 'claimed' || r.status === 'picked_up').length}</h3><p>active runs</p></article>
        <article><h3>{state.metrics?.claimsBlocked ?? 0} / {state.metrics?.claimsAutoReleased ?? 0}</h3><p>blocked / auto-released</p></article>
      </section>

      {user.role === 'shelter' && (
        <section><h2>Add shelter need</h2><form onSubmit={e => { e.preventDefault(); act(() => api('/api/needs', needForm, token)); }}>
          <input placeholder="Shelter name" value={needForm.shelter || user.orgName} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
          <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
          <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}><option value="high">high urgency</option><option value="medium">medium urgency</option><option value="low">low urgency</option></select>
          <input type="number" min="1" value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
          <input placeholder="Location" value={needForm.location || user.location} onChange={e => setNeedForm({ ...needForm, location: e.target.value })} />
          <button>Add need</button></form></section>
      )}

      {user.role === 'hub' && (
        <section><h2>Add donated stock</h2><form onSubmit={e => { e.preventDefault(); act(() => api('/api/stock', stockForm, token)); }}>
          <input placeholder="Collection point" value={stockForm.point || user.orgName} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
          <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
          <input type="number" min="1" value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
          <input placeholder="Location" value={stockForm.location || user.location} onChange={e => setStockForm({ ...stockForm, location: e.target.value })} />
          <button>Add stock</button></form></section>
      )}

      <section><h2>Shelter needs {user.role === 'shelter' && <span className="badge otp">Shelter OTP Desk</span>}</h2><div className="grid">
        {[...state.needs].sort((a, b) => (matchMap[b.id]?.priority || 0) - (matchMap[a.id]?.priority || 0)).map(n => {
          const incomingRuns = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up') && r.otp);
          const inFlight = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up')).reduce((a, r) => a + r.qty, 0);
          const remaining = Math.max(0, n.qtyNeeded - n.qtyDelivered - inFlight);
          const matchedStock = matchMap[n.id]?.match?.stock || state.stock.find(s => s.item === n.item && s.qtyAvailable > 0);
          const maxClaimable = Math.min(remaining, matchedStock?.qtyAvailable || 0);
          return <article key={n.id}><h3>{n.shelter}</h3>
            <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} delivered · {inFlight > 0 ? `${inFlight} in transit · ` : ''}{n.urgency} urgency · {n.location}</p>
            <progress value={n.qtyDelivered} max={n.qtyNeeded} />
            <p>
              Status: <b>{n.status}</b>{' '}
              {matchMap[n.id] && <span className="badge">Priority {matchMap[n.id].priority}</span>}{' '}
              {matchMap[n.id]?.coldBoost > 0 && <span className="badge cold">❄️ +{matchMap[n.id].coldBoost}</span>}
            </p>
            {matchMap[n.id]?.match && <p>Best match: <b>{matchMap[n.id].match.stock.point}</b> ({matchMap[n.id].match.stock.qtyAvailable} available)</p>}
            {n.status === 'open' && <p>{state.stock.filter(s => s.item === n.item).reduce((a, s) => a + s.qtyAvailable, 0)} {n.item} available nearby</p>}
            {user.role === 'shelter' && incomingRuns.length > 0 && (
              <div className="otp-box">
                <strong>🔐 Incoming delivery OTPs (share on arrival):</strong>
                {incomingRuns.map(r => <p key={r.id}>{r.volunteer} ({r.qty} {n.item}, {r.status}): <code className="otp-code">{r.otp}</code></p>)}
              </div>
            )}
            {user.role === 'volunteer' && n.status === 'open' && maxClaimable > 0 && (
              <div className="claim-row">
                <input
                  type="number"
                  className="qty-input"
                  min={1}
                  max={maxClaimable}
                  value={claimQtys[n.id] ?? maxClaimable}
                  onChange={e => setClaimQtys(prev => ({ ...prev, [n.id]: e.target.value }))}
                />
                <button onClick={() => claim(n, maxClaimable)}>Claim ({claimQtys[n.id] ?? maxClaimable}/{remaining})</button>
              </div>
            )}
            {user.role === 'volunteer' && n.status === 'open' && remaining === 0 && (
              <p className="muted">All {n.qtyNeeded} items claimed in flight — awaiting delivery.</p>
            )}
          </article>;
        })}
      </div></section>

      <section><h2>Collection point stock (live)</h2><div className="grid">
        {state.stock.map(s => <article key={s.id}><h3>{s.point}</h3>
          <p>{s.qtyAvailable} {s.item} available · {s.qtyReserved} reserved · {s.location}</p></article>)}
      </div></section>

      <section><h2>Runs</h2>
        {state.runs.length === 0 && <p>No runs yet — claim one above.</p>}
        {state.runs.map(r => {
          const need = state.needs.find(n => n.id === r.needId);
          const isOwner = user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id);
          return <article key={r.id} className={`run ${r.status === 'expired' ? 'expired' : ''}`}>
            <div>
              <span><b>{r.volunteer}</b>: {r.qty} {need?.item || 'items'} → {need?.shelter || r.needId} · <b className={`status-${r.status}`}>{r.status}</b></span>
              {r.status === 'claimed' && r.expiresAt && <div className="muted">⏳ Auto-releases in {formatCountdown(r.expiresAt, now)} if not picked up</div>}
              {r.status === 'expired' && <div className="muted">No-show timeout — {r.qty} items released back to stock</div>}
              {r.status === 'picked_up' && user.role === 'volunteer' && <div className="muted">Ask shelter for their 4-digit arrival OTP on arrival</div>}
              {r.status === 'picked_up' && r.otp && <div className="muted">Give volunteer arrival OTP: <code className="otp-code">{r.otp}</code></div>}
            </div>
            <div className="run-actions">
              {r.status === 'claimed' && isOwner && <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }, token))}>Picked up</button>}
              {(r.status === 'picked_up' || r.status === 'delivered') && (isOwner || user.role === 'shelter') && (
                <label className="proof">📷 Delivery photo <input type="file" accept="image/*" onChange={e => uploadProof(r, e.target.files[0])} /></label>
              )}
              {r.proofUrl && (
                <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
                  <img src={r.proofUrl} alt="Delivery proof" />
                  <span>{r.proofStorage}</span>
                </a>
              )}
              {r.status === 'picked_up' && isOwner && (
                <span className="otp-confirm">
                  <input
                    className="otp-input"
                    placeholder="4-digit OTP"
                    maxLength={4}
                    inputMode="numeric"
                    value={otpInputs[r.id] || ''}
                    onChange={e => setOtpInputs(prev => ({ ...prev, [r.id]: e.target.value.replace(/\D/g, '') }))}
                  />
                  <button onClick={() => deliverWithOtp(r)}>Verify & Deliver</button>
                </span>
              )}
            </div>
          </article>;
        })}
      </section>

      <section><h2>Live activity feed</h2>
        {(!state.events || state.events.length === 0) && <p className="muted">Live actions (claims, blocked conflicts, OTP deliveries, auto-expiries) appear here in real time.</p>}
        {(state.events || []).map(ev => (
          <article key={ev.id} className="run feed-item">
            <span><span className={`evt-tag evt-${ev.type}`}>{ev.type}</span> {ev.text}</span>
            <span className="muted">{new Date(ev.at).toLocaleTimeString()}</span>
          </article>
        ))}
      </section>

      <section><h2>Volunteer leaderboard</h2>
        {Object.entries(state.runs.filter(r => r.status === 'delivered').reduce((a, r) => { a[r.volunteer] = (a[r.volunteer] || 0) + r.qty; return a; }, {})).sort((a, b) => b[1] - a[1]).map(([name, qty]) => <article key={name} className="run"><span>{name}</span><b>{qty} items delivered</b></article>)}
        {state.runs.every(r => r.status !== 'delivered') && <p>Deliver a run to appear here.</p>}
      </section>
      <footer>Built for Winter Hacks · React + Node/Express + Socket.io · DynamoDB + S3 on AWS EC2</footer>
    </main>
  );
}

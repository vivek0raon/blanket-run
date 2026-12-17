import React, { useEffect, useState } from 'react';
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

const ROLE_LABEL = { volunteer: 'Volunteer', shelter: 'Shelter Desk', hub: 'Collection Hub' };

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [user, setUser] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [health, setHealth] = useState({ db: 'memory' });
  const [tab, setTab] = useState('workspace');
  const [authTab, setAuthTab] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', role: 'volunteer', orgName: '', location: 'Ranchi' });
  const [matchMap, setMatchMap] = useState({});
  const [state, setState] = useState({
    needs: [],
    stock: [],
    runs: [],
    weather: { tempC: 12, city: 'Ranchi', coldWaveThresholdC: 8 },
    claimTtlMs: 900000,
    metrics: { claimsBlocked: 0, claimsAutoReleased: 0 },
    events: [],
  });
  const [msg, setMsg] = useState('');
  const [otpInputs, setOtpInputs] = useState({});
  const [claimQtys, setClaimQtys] = useState({});
  const [now, setNow] = useState(Date.now());
  const [needForm, setNeedForm] = useState({ shelter: '', item: 'blankets', qtyNeeded: 20, urgency: 'high', location: '' });
  const [stockForm, setStockForm] = useState({ point: '', item: 'blankets', qtyAvailable: 20, location: '' });

  useEffect(() => {
    fetch('/api/auth/personas').then(r => r.json()).then(setPersonas).catch(() => {});
    fetch('/api/health').then(r => r.json()).then(setHealth).catch(() => {});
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
    if (user?.role === 'shelter') setNeedForm(f => ({ ...f, shelter: user.orgName || f.shelter, location: user.location || f.location }));
    if (user?.role === 'hub') setStockForm(f => ({ ...f, point: user.orgName || f.point, location: user.location || f.location }));
  }, [user]);

  useEffect(() => {
    const s = io({ auth: { token } });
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
    setTab('workspace');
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
        <header className="hero-header">
          <div className="stack-pills">
            <span className="pill live">🟢 Live Sync</span>
            <span className="pill">{health.db === 'dynamodb' ? 'AWS DynamoDB' : 'In-Memory'}</span>
            <span className="pill">AWS S3 Proof</span>
          </div>
          <h1>🧣 Blanket Run</h1>
          <p>Winter clothing relief with atomic claim-lock, shelter arrival OTPs, cold-wave auto-priority, and claim expiry protection.</p>
        </header>

        <section className="flow-strip">
          <span><b>1.</b> Volunteer claims stock (atomic lock)</span>
          <span><b>2.</b> Pick up before timer expires</span>
          <span><b>3.</b> Shelter gives 4-digit arrival OTP + S3 photo</span>
        </section>

        {msg && <p className="error">{msg}</p>}

        <section className="auth-grid">
          <article>
            <h2>⚡ 1-Click Demo Personas</h2>
            <p className="muted">Pick any role to start immediately — zero password typing.</p>
            <div className="persona-list">
              {personas.map(p => (
                <button key={p.id} className="persona-btn" onClick={() => loginDemo(p.id)}>
                  <div className="row" style={{ width: '100%' }}>
                    <strong>{p.name}</strong>
                    <span className={`role-tag role-${p.role}`}>{ROLE_LABEL[p.role] || p.role}</span>
                  </div>
                  <span className="muted">{p.orgName || `${p.location || 'Ranchi'} · Pick up & deliver runs`}</span>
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

  const totalDelivered = state.needs.reduce((a, n) => a + n.qtyDelivered, 0);
  const totalAvailable = state.stock.reduce((a, s) => a + s.qtyAvailable, 0);
  const totalReserved = state.stock.reduce((a, s) => a + s.qtyReserved, 0);
  const activeRuns = state.runs.filter(r => r.status === 'claimed' || r.status === 'picked_up');
  const myActiveRuns = activeRuns.filter(r => user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id));
  const sortedNeeds = [...state.needs].sort((a, b) => (matchMap[b.id]?.priority || 0) - (matchMap[a.id]?.priority || 0));
  const myShelterNeeds = sortedNeeds.filter(n => !user.orgName || n.shelter === user.orgName);
  const myHubStock = state.stock.filter(s => !user.orgName || s.point === user.orgName);

  const renderRunCard = r => {
    const need = state.needs.find(n => n.id === r.needId);
    const stock = state.stock.find(s => s.id === r.stockId);
    const isOwner = user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id);
    return (
      <article key={r.id} className={`run-card ${r.status === 'expired' ? 'expired' : ''}`}>
        <div className="run-main">
          <div className="row">
            <strong>{r.volunteer} · {r.qty} {need?.item || 'items'}</strong>
            <span className={`status-pill status-${r.status}`}>{r.status.replace('_', ' ')}</span>
          </div>
          <p className="muted">From <b>{stock?.point || r.stockId}</b> → <b>{need?.shelter || r.needId}</b></p>
          {r.status === 'claimed' && r.expiresAt && (
            <p className="countdown">⏳ Pick up within {formatCountdown(r.expiresAt, now)} (auto-releases if unpicked)</p>
          )}
          {r.status === 'expired' && <p className="muted">No-show timeout — {r.qty} items returned to stock</p>}
          {r.status === 'picked_up' && user.role === 'volunteer' && (
            <p className="muted">On arrival at shelter, ask for their 4-digit OTP to complete delivery.</p>
          )}
          {r.otp && (r.status === 'claimed' || r.status === 'picked_up') && (
            <p className="otp-inline">🔐 Arrival OTP: <code className="otp-code">{r.otp}</code></p>
          )}
        </div>
        <div className="run-actions">
          {r.status === 'claimed' && isOwner && (
            <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }, token))}>Mark Picked Up</button>
          )}
          {(r.status === 'picked_up' || r.status === 'delivered') && (isOwner || user.role === 'shelter') && (
            <label className="proof">📷 {r.proofUrl ? 'Update photo' : 'Delivery photo'} <input type="file" accept="image/*" onChange={e => uploadProof(r, e.target.files[0])} /></label>
          )}
          {r.proofUrl && (
            <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
              <img src={r.proofUrl} alt="Delivery proof" />
              <span>{r.proofStorage}</span>
            </a>
          )}
          {r.status === 'picked_up' && isOwner && (
            <div className="otp-confirm">
              <input
                className="otp-input"
                placeholder="4-digit OTP"
                maxLength={4}
                inputMode="numeric"
                value={otpInputs[r.id] || ''}
                onChange={e => setOtpInputs(prev => ({ ...prev, [r.id]: e.target.value.replace(/\D/g, '') }))}
              />
              <button onClick={() => deliverWithOtp(r)}>Verify & Deliver</button>
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <main>
      <header className="top-bar">
        <div>
          <div className="stack-pills">
            <span className="pill live">🟢 Live</span>
            <span className="pill">{health.db === 'dynamodb' ? 'DynamoDB' : 'Memory'}</span>
            <span className={`pill ${coldWave ? 'cold-pill' : ''}`}>{coldWave ? `🥶 ${tempC}°C Cold Wave` : `🌡️ ${tempC}°C`}</span>
          </div>
          <h1>🧣 Blanket Run</h1>
        </div>
        <div className="user-pill">
          <span className={`role-tag role-${user.role}`}>{ROLE_LABEL[user.role] || user.role}</span>
          <span><b>{user.name}</b>{user.orgName ? ` · ${user.orgName}` : ''}</span>
          <button className="ghost" onClick={logout}>Switch Role</button>
          <button className="ghost" onClick={() => act(() => api('/api/reset', {}, token))}>Reset Demo</button>
        </div>
      </header>

      <section className="flow-strip">
        <span><b>1.</b> Claim stock (atomic lock)</span>
        <span><b>2.</b> Pick up before timer expires</span>
        <span><b>3.</b> Enter shelter 4-digit OTP + S3 photo</span>
      </section>

      <section className={`panel ${coldWave ? 'cold-alert' : ''}`}>
        <div className="control-block">
          <strong>🌡️ {state.weather?.city || 'Ranchi'} Temp: {tempC}°C</strong>
          {coldWave
            ? <span className="badge cold">Cold-wave boost active (≤{state.weather?.coldWaveThresholdC ?? 8}°C)</span>
            : <span className="muted">≤15°C mild boost · ≤10°C high · ≤5°C severe freeze</span>}
          <div className="row">
            <input type="range" min="-2" max="20" step="1" value={tempC} onChange={e => act(() => api('/api/weather', { tempC: Number(e.target.value) }, token))} />
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 20 }, token))}>20°C</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 4 }, token))}>4°C</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 0 }, token))}>0°C</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather/live', {}, token))}>🌐 Live</button>
          </div>
        </div>
        <div className="control-block">
          <strong>⏱️ Pickup expiry: {ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)} min` : `${Math.round(ttlMs / 1000)}s (demo)`}</strong>
          <span className="muted">No-show claims auto-release stock back</span>
          <div className="row">
            <button className={ttlMs === 900000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }, token))}>15 min</button>
            <button className={ttlMs === 30000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }, token))}>30s demo</button>
            <button className={ttlMs === 10000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }, token))}>10s fast</button>
          </div>
        </div>
      </section>

      {msg && <p className="error">{msg}</p>}

      <section className="stats">
        <article><h3>{totalDelivered}</h3><p>items delivered ({totalDelivered} warmed)</p></article>
        <article><h3>{totalAvailable}</h3><p>in stock ({totalReserved} reserved)</p></article>
        <article><h3>{activeRuns.length}</h3><p>active runs</p></article>
        <article><h3>{state.metrics?.claimsBlocked ?? 0} / {state.metrics?.claimsAutoReleased ?? 0}</h3><p>blocked / auto-released</p></article>
      </section>

      <nav className="tabs">
        <button className={tab === 'workspace' ? 'active' : 'ghost'} onClick={() => setTab('workspace')}>{ROLE_LABEL[user.role]} Workspace</button>
        <button className={tab === 'feed' ? 'active' : 'ghost'} onClick={() => setTab('feed')}>Live Feed & Leaderboard ({state.events?.length || 0})</button>
        <button className={tab === 'all' ? 'active' : 'ghost'} onClick={() => setTab('all')}>All Network</button>
      </nav>

      {tab === 'workspace' && user.role === 'volunteer' && (
        <>
          {myActiveRuns.length > 0 && (
            <section>
              <h2>🚚 My Active Run</h2>
              <div className="stack-cards">{myActiveRuns.map(renderRunCard)}</div>
            </section>
          )}
          <section>
            <h2>🔥 Prioritized Shelter Needs</h2>
            <div className="grid">
              {sortedNeeds.map(n => {
                const inFlight = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up')).reduce((a, r) => a + r.qty, 0);
                const remaining = Math.max(0, n.qtyNeeded - n.qtyDelivered - inFlight);
                const matchedStock = matchMap[n.id]?.match?.stock || state.stock.find(s => s.item === n.item && s.qtyAvailable > 0);
                const maxClaimable = Math.min(remaining, matchedStock?.qtyAvailable || 0);
                return (
                  <article key={n.id}>
                    <h3>{n.shelter}</h3>
                    <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} delivered · {inFlight > 0 ? `${inFlight} in transit · ` : ''}{n.urgency} urgency · {n.location}</p>
                    <progress value={n.qtyDelivered} max={n.qtyNeeded} />
                    <p>
                      <b>{n.status}</b>{' '}
                      {matchMap[n.id] && <span className="badge">Priority {matchMap[n.id].priority}</span>}{' '}
                      {matchMap[n.id]?.coldBoost > 0 && <span className="badge cold">❄️ +{matchMap[n.id].coldBoost}</span>}
                    </p>
                    {matchMap[n.id]?.match && <p className="muted">Best pickup: <b>{matchMap[n.id].match.stock.point}</b> ({matchMap[n.id].match.stock.qtyAvailable} avail)</p>}
                    {n.status === 'open' && maxClaimable > 0 && (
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
                    {n.status === 'open' && remaining === 0 && <p className="muted">All {n.qtyNeeded} items claimed — awaiting delivery.</p>}
                    {n.status === 'open' && remaining > 0 && maxClaimable === 0 && <p className="muted">Waiting for hub stock of {n.item}.</p>}
                  </article>
                );
              })}
            </div>
          </section>
          {state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').length > 0 && (
            <section>
              <h2>Recent Completed / Expired Runs</h2>
              <div className="stack-cards">{state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').map(renderRunCard)}</div>
            </section>
          )}
        </>
      )}

      {tab === 'workspace' && user.role === 'shelter' && (
        <>
          <section>
            <h2>🔐 Arrival OTP Desk — {user.orgName}</h2>
            {myShelterNeeds.map(n => {
              const incoming = state.runs.filter(r => r.needId === n.id);
              return (
                <article key={n.id} style={{ marginBottom: 12 }}>
                  <div className="row">
                    <h3>{n.shelter}</h3>
                    <span className="badge">{n.qtyDelivered}/{n.qtyNeeded} {n.item}</span>
                  </div>
                  <progress value={n.qtyDelivered} max={n.qtyNeeded} />
                  {incoming.length === 0 && <p className="muted">No volunteer runs yet for this need.</p>}
                  {incoming.map(r => (
                    <div key={r.id} className="otp-desk-row">
                      <div>
                        <b>{r.volunteer}</b> · {r.qty} {n.item} · <span className={`status-pill status-${r.status}`}>{r.status.replace('_', ' ')}</span>
                        {r.status === 'claimed' && r.expiresAt && <div className="muted">⏳ Pickup expires in {formatCountdown(r.expiresAt, now)}</div>}
                      </div>
                      {(r.status === 'claimed' || r.status === 'picked_up') && r.otp && (
                        <div className="big-otp">
                          <span className="muted">Arrival OTP</span>
                          <code>{r.otp.split('').join(' ')}</code>
                        </div>
                      )}
                      {r.proofUrl && (
                        <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
                          <img src={r.proofUrl} alt="Delivery proof" />
                          <span>{r.proofStorage}</span>
                        </a>
                      )}
                    </div>
                  ))}
                </article>
              );
            })}
          </section>
          <section>
            <h2>Post Urgent Need</h2>
            <form onSubmit={e => { e.preventDefault(); act(() => api('/api/needs', needForm, token)); }}>
              <input placeholder={user.orgName || 'Shelter name'} value={needForm.shelter} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
              <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
              <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}><option value="high">high urgency</option><option value="medium">medium urgency</option><option value="low">low urgency</option></select>
              <input type="number" min="1" value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
              <input placeholder="Location" value={needForm.location} onChange={e => setNeedForm({ ...needForm, location: e.target.value })} />
              <button>Add need</button>
            </form>
          </section>
        </>
      )}

      {tab === 'workspace' && user.role === 'hub' && (
        <>
          <section>
            <h2>📦 Hub Inventory — {user.orgName}</h2>
            <div className="grid">
              {myHubStock.map(s => (
                <article key={s.id}>
                  <h3>{s.point}</h3>
                  <p><b>{s.qtyAvailable}</b> {s.item} available · <b>{s.qtyReserved}</b> reserved · {s.location}</p>
                  <progress value={s.qtyReserved} max={Math.max(1, s.qtyAvailable + s.qtyReserved)} />
                </article>
              ))}
            </div>
          </section>
          <section>
            <h2>🚚 Incoming Volunteer Pickups</h2>
            {state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).length === 0
              ? <p className="muted">No pickups scheduled yet from this hub.</p>
              : <div className="stack-cards">{state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).map(renderRunCard)}</div>}
          </section>
          <section>
            <h2>Add Donated Stock</h2>
            <form onSubmit={e => { e.preventDefault(); act(() => api('/api/stock', stockForm, token)); }}>
              <input placeholder={user.orgName || 'Collection point'} value={stockForm.point} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
              <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
              <input type="number" min="1" value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
              <input placeholder="Location" value={stockForm.location} onChange={e => setStockForm({ ...stockForm, location: e.target.value })} />
              <button>Add stock</button>
            </form>
          </section>
        </>
      )}

      {tab === 'feed' && (
        <>
          <section>
            <h2>⚡ Live Activity Feed</h2>
            {(!state.events || state.events.length === 0) && <p className="muted">Real-time claims, blocked double-claims, OTP deliveries, and auto-expiries appear here.</p>}
            {(state.events || []).map(ev => (
              <article key={ev.id} className="run feed-item">
                <span><span className={`evt-tag evt-${ev.type}`}>{ev.type}</span> {ev.text}</span>
                <span className="muted">{new Date(ev.at).toLocaleTimeString()}</span>
              </article>
            ))}
          </section>
          <section>
            <h2>🏆 Volunteer Leaderboard</h2>
            {Object.entries(state.runs.filter(r => r.status === 'delivered').reduce((a, r) => { a[r.volunteer] = (a[r.volunteer] || 0) + r.qty; return a; }, {})).sort((a, b) => b[1] - a[1]).map(([name, qty]) => (
              <article key={name} className="run"><span>{name}</span><b>{qty} items delivered</b></article>
            ))}
            {state.runs.every(r => r.status !== 'delivered') && <p className="muted">Deliver a run to appear here.</p>}
          </section>
        </>
      )}

      {tab === 'all' && (
        <>
          <section><h2>All Shelter Needs</h2><div className="grid">
            {sortedNeeds.map(n => (
              <article key={n.id}>
                <h3>{n.shelter}</h3>
                <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} · {n.urgency} · {n.location}</p>
                <progress value={n.qtyDelivered} max={n.qtyNeeded} />
                <p><b>{n.status}</b> {matchMap[n.id] && <span className="badge">Priority {matchMap[n.id].priority}</span>}</p>
              </article>
            ))}
          </div></section>
          <section><h2>All Collection Hubs</h2><div className="grid">
            {state.stock.map(s => (
              <article key={s.id}><h3>{s.point}</h3><p>{s.qtyAvailable} {s.item} available · {s.qtyReserved} reserved · {s.location}</p></article>
            ))}
          </div></section>
          <section><h2>All Runs</h2>
            {state.runs.length === 0 ? <p className="muted">No runs yet.</p> : <div className="stack-cards">{state.runs.map(renderRunCard)}</div>}
          </section>
        </>
      )}

      <footer>Built for Winter Hacks · React + Node/Express + Socket.io · AWS EC2 + DynamoDB + S3</footer>
    </main>
  );
}

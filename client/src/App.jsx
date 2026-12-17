import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const STORAGE_KEY = 'blanket_run_token';
const ROLE_LABEL = { volunteer: 'Volunteer', shelter: 'Shelter', hub: 'Collection Hub' };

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

const pct = (val, max) => `${Math.min(100, Math.round((val / Math.max(1, max)) * 100))}%`;

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [user, setUser] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [health, setHealth] = useState({ db: 'memory' });
  const [tab, setTab] = useState('workspace');
  const [showControls, setShowControls] = useState(false);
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
    if (!stock) return setMsg(`No ${need.item} available in stock`);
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
      <main className="auth-wrap">
        <div className="auth-intro">
          <div className="brand-wrap" style={{ marginBottom: 10 }}>
            <div className="brand-mark">BR</div>
            <h1>Blanket Run</h1>
          </div>
          <p>Coordinate winter relief from collection hubs to night shelters — with atomic claim locks, pickup timers, and shelter arrival OTP verification.</p>
        </div>

        {msg && <p className="notice">{msg}</p>}

        <div className="auth-cols">
          <section className="card">
            <h3>Quick demo access</h3>
            <p className="muted" style={{ marginBottom: 12 }}>Choose a role to try the live flow without typing a password.</p>
            <div className="stack">
              {personas.map(p => (
                <button key={p.id} className="persona-btn" onClick={() => loginDemo(p.id)}>
                  <div>
                    <strong>{p.name}</strong>
                    <span className="persona-sub">{p.orgName || `${p.location || 'Ranchi'} · Pick up & deliver supplies`}</span>
                  </div>
                  <span className="tag">{ROLE_LABEL[p.role] || p.role}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="row" style={{ marginBottom: 12 }}>
              <h3>{authTab === 'login' ? 'Sign in' : 'Create account'}</h3>
              <button
                type="button"
                className="subtle"
                onClick={() => setAuthTab(authTab === 'login' ? 'register' : 'login')}
              >
                {authTab === 'login' ? 'Need an account?' : 'Have an account?'}
              </button>
            </div>
            <form className="form-stack" onSubmit={submitAuth}>
              {authTab === 'register' && (
                <>
                  <input placeholder="Full name" required value={authForm.name} onChange={e => setAuthForm({ ...authForm, name: e.target.value })} />
                  <select value={authForm.role} onChange={e => setAuthForm({ ...authForm, role: e.target.value })}>
                    <option value="volunteer">Volunteer — pick up & deliver runs</option>
                    <option value="shelter">Shelter — post needs & issue arrival OTP</option>
                    <option value="hub">Collection Hub — manage donated stock</option>
                  </select>
                  {(authForm.role === 'shelter' || authForm.role === 'hub') && (
                    <input
                      placeholder={authForm.role === 'shelter' ? 'Shelter name' : 'Collection hub name'}
                      required
                      value={authForm.orgName}
                      onChange={e => setAuthForm({ ...authForm, orgName: e.target.value })}
                    />
                  )}
                  <input placeholder="City or area" value={authForm.location} onChange={e => setAuthForm({ ...authForm, location: e.target.value })} />
                </>
              )}
              <input type="email" placeholder="Email address" required value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} />
              <input type="password" placeholder="Password" required value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} />
              <button type="submit">{authTab === 'login' ? 'Sign in' : 'Create account'}</button>
            </form>
          </section>
        </div>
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

  const renderRunCard = (r, featured = false) => {
    const need = state.needs.find(n => n.id === r.needId);
    const stock = state.stock.find(s => s.id === r.stockId);
    const isOwner = user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id);
    const isClaimed = r.status === 'claimed';
    const isPicked = r.status === 'picked_up';
    const isDelivered = r.status === 'delivered';
    const isExpired = r.status === 'expired';

    return (
      <article key={r.id} className={`card ${featured ? 'highlight' : ''} ${isExpired ? 'expired' : ''}`}>
        <div className="row">
          <div>
            <strong>{r.volunteer} · {r.qty} {need?.item || 'items'}</strong>
            <p className="muted">Pick up at <b>{stock?.point || r.stockId}</b> → Deliver to <b>{need?.shelter || r.needId}</b></p>
          </div>
          <span className={`tag ${r.status}`}>{r.status.replace('_', ' ')}</span>
        </div>

        {(isClaimed || isPicked || isDelivered) && (
          <div className="steps-inline">
            <div className={`step-dot ${isClaimed ? 'current' : 'done'}`}>1. Claimed</div>
            <div className={`step-dot ${isPicked ? 'current' : isDelivered ? 'done' : ''}`}>2. Picked up</div>
            <div className={`step-dot ${isDelivered ? 'done' : ''}`}>3. OTP verified</div>
          </div>
        )}

        {isClaimed && r.expiresAt && (
          <p className="muted" style={{ color: 'var(--warn)', fontWeight: 600 }}>
            Pickup window: {formatCountdown(r.expiresAt, now)} remaining before stock auto-releases
          </p>
        )}
        {isExpired && (
          <p className="muted">Pickup window expired — {r.qty} items returned to stock.</p>
        )}
        {isPicked && user.role === 'volunteer' && (
          <p className="muted">Ask the shelter staff for their 4-digit arrival code when you hand over the items.</p>
        )}
        {r.otp && (isClaimed || isPicked) && (
          <p className="muted">Arrival OTP: <code className="mono" style={{ fontWeight: 700, color: 'var(--ok)' }}>{r.otp}</code></p>
        )}

        {(isClaimed || isPicked || r.proofUrl) && (
          <div className="run-actions">
            {isClaimed && isOwner && (
              <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }, token))}>
                Confirm pickup
              </button>
            )}
            {(isPicked || isDelivered) && (isOwner || user.role === 'shelter') && (
              <label className="upload-link">
                {r.proofUrl ? 'Replace photo' : 'Upload proof photo'}
                <input type="file" accept="image/*" onChange={e => uploadProof(r, e.target.files[0])} />
              </label>
            )}
            {r.proofUrl && (
              <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
                <img src={r.proofUrl} alt="Delivery proof" />
                <span>{r.proofStorage}</span>
              </a>
            )}
            {isPicked && isOwner && (
              <div className="otp-form">
                <input
                  className="otp-field"
                  placeholder="4-digit code"
                  maxLength={4}
                  inputMode="numeric"
                  value={otpInputs[r.id] || ''}
                  onChange={e => setOtpInputs(prev => ({ ...prev, [r.id]: e.target.value.replace(/\D/g, '') }))}
                />
                <button onClick={() => deliverWithOtp(r)}>Complete delivery</button>
              </div>
            )}
          </div>
        )}
      </article>
    );
  };

  return (
    <main>
      <header className="topbar">
        <div className="brand-wrap">
          <div className="brand-mark">BR</div>
          <div>
            <h1>Blanket Run</h1>
          </div>
        </div>
        <div className="account-bar">
          <span className="user-chip"><b>{user.name}</b> · {ROLE_LABEL[user.role] || user.role}</span>
          <button className="secondary" onClick={logout}>Switch role</button>
        </div>
      </header>

      <div className="subbar">
        <nav className="tabs">
          <button className={tab === 'workspace' ? 'tab-active' : 'secondary'} onClick={() => setTab('workspace')}>
            {ROLE_LABEL[user.role]} Desk
          </button>
          <button className={tab === 'feed' ? 'tab-active' : 'secondary'} onClick={() => setTab('feed')}>
            Activity & Leaderboard
          </button>
          <button className={tab === 'all' ? 'tab-active' : 'secondary'} onClick={() => setTab('all')}>
            All Network
          </button>
        </nav>

        <div className="btn-group">
          <span className={`weather-chip ${coldWave ? 'cold' : ''}`}>
            {state.weather?.city || 'Ranchi'} · {tempC}°C{coldWave ? ' (Cold-wave priority)' : ''}
          </span>
          <button className="secondary" onClick={() => setShowControls(s => !s)}>
            {showControls ? 'Hide demo controls' : 'Demo controls'}
          </button>
        </div>
      </div>

      {showControls && (
        <section className="demo-drawer">
          <div className="control-group">
            <label>Weather & cold-wave simulation ({tempC}°C)</label>
            <input type="range" min="-2" max="20" step="1" value={tempC} onChange={e => act(() => api('/api/weather', { tempC: Number(e.target.value) }, token))} />
            <div className="btn-group">
              <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 20 }, token))}>20°C Mild</button>
              <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 4 }, token))}>4°C Cold wave</button>
              <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 0 }, token))}>0°C Freeze</button>
              <button className="secondary" onClick={() => act(() => api('/api/weather/live', {}, token))}>Live Ranchi</button>
            </div>
          </div>
          <div className="control-group">
            <label>Pickup expiry window ({ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)} min` : `${Math.round(ttlMs / 1000)}s`})</label>
            <div className="btn-group">
              <button className={ttlMs === 900000 ? 'tab-active' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }, token))}>15 min</button>
              <button className={ttlMs === 30000 ? 'tab-active' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }, token))}>30s demo</button>
              <button className={ttlMs === 10000 ? 'tab-active' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }, token))}>10s fast</button>
              <button className="subtle" onClick={() => act(() => api('/api/reset', {}, token))}>Reset demo data</button>
            </div>
          </div>
        </section>
      )}

      {msg && <p className="notice">{msg}</p>}

      <section className="kpi-strip">
        <div className="kpi-cell">
          <div className="kpi-val">{totalDelivered}</div>
          <div className="kpi-lbl">Items delivered</div>
        </div>
        <div className="kpi-cell">
          <div className="kpi-val">{totalAvailable}</div>
          <div className="kpi-lbl">In stock ({totalReserved} reserved)</div>
        </div>
        <div className="kpi-cell">
          <div className="kpi-val">{activeRuns.length}</div>
          <div className="kpi-lbl">Active runs</div>
        </div>
        <div className="kpi-cell">
          <div className="kpi-val">{state.metrics?.claimsBlocked ?? 0} / {state.metrics?.claimsAutoReleased ?? 0}</div>
          <div className="kpi-lbl">Blocked / auto-released</div>
        </div>
      </section>

      {tab === 'workspace' && user.role === 'volunteer' && (
        <>
          {myActiveRuns.length > 0 && (
            <section>
              <h2>Your active delivery</h2>
              <div className="stack">{myActiveRuns.map(r => renderRunCard(r, true))}</div>
            </section>
          )}

          <section>
            <h2>Open shelter requests</h2>
            <div className="grid">
              {sortedNeeds.map(n => {
                const inFlight = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up')).reduce((a, r) => a + r.qty, 0);
                const remaining = Math.max(0, n.qtyNeeded - n.qtyDelivered - inFlight);
                const matchedStock = matchMap[n.id]?.match?.stock || state.stock.find(s => s.item === n.item && s.qtyAvailable > 0);
                const maxClaimable = Math.min(remaining, matchedStock?.qtyAvailable || 0);
                const m = matchMap[n.id];

                return (
                  <article key={n.id} className="card">
                    <div className="row">
                      <h3>{n.shelter}</h3>
                      <span className={`tag ${n.urgency === 'high' ? 'high' : ''}`}>{n.urgency}</span>
                    </div>
                    <p className="muted">
                      {n.qtyDelivered} of {n.qtyNeeded} {n.item} delivered · {n.location}
                      {inFlight > 0 ? ` · ${inFlight} in transit` : ''}
                    </p>
                    <div className={`meter ${n.status === 'fulfilled' ? 'done' : ''}`}>
                      <div style={{ width: pct(n.qtyDelivered, n.qtyNeeded) }} />
                    </div>
                    <div className="row">
                      <span className="muted">Priority score: <b>{m?.priority ?? '—'}</b></span>
                      {m?.coldBoost > 0 && <span className="tag cold">Cold-wave +{m.coldBoost}</span>}
                    </div>
                    {m?.match && (
                      <p className="muted" style={{ marginTop: 8 }}>
                        Pickup hub: <b>{m.match.stock.point}</b> ({m.match.stock.qtyAvailable} available)
                      </p>
                    )}
                    {n.status === 'open' && maxClaimable > 0 && (
                      <div className="claim-bar">
                        <input
                          type="number"
                          className="qty-box"
                          min={1}
                          max={maxClaimable}
                          value={claimQtys[n.id] ?? maxClaimable}
                          onChange={e => setClaimQtys(prev => ({ ...prev, [n.id]: e.target.value }))}
                        />
                        <button onClick={() => claim(n, maxClaimable)}>
                          Claim {claimQtys[n.id] ?? maxClaimable} of {remaining}
                        </button>
                      </div>
                    )}
                    {n.status === 'open' && remaining === 0 && (
                      <p className="muted" style={{ marginTop: 10 }}>All items claimed and en route.</p>
                    )}
                    {n.status === 'open' && remaining > 0 && maxClaimable === 0 && (
                      <p className="muted" style={{ marginTop: 10 }}>Waiting for collection hub stock of {n.item}.</p>
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          {state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').length > 0 && (
            <section>
              <h2>Completed & expired runs</h2>
              <div className="stack">{state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').map(r => renderRunCard(r))}</div>
            </section>
          )}
        </>
      )}

      {tab === 'workspace' && user.role === 'shelter' && (
        <>
          <section>
            <h2>Incoming deliveries & arrival codes — {user.orgName}</h2>
            <div className="stack">
              {myShelterNeeds.map(n => {
                const incoming = state.runs.filter(r => r.needId === n.id);
                return (
                  <article key={n.id} className="card">
                    <div className="row">
                      <h3>{n.shelter}</h3>
                      <span className="tag">{n.qtyDelivered} / {n.qtyNeeded} {n.item}</span>
                    </div>
                    <div className={`meter ${n.status === 'fulfilled' ? 'done' : ''}`}>
                      <div style={{ width: pct(n.qtyDelivered, n.qtyNeeded) }} />
                    </div>
                    {incoming.length === 0 && <p className="muted">No volunteer has claimed this request yet.</p>}
                    {incoming.map(r => (
                      <div key={r.id} className="otp-desk-item">
                        <div>
                          <b>{r.volunteer}</b> · {r.qty} {n.item} <span className={`tag ${r.status}`}>{r.status.replace('_', ' ')}</span>
                          {r.status === 'claimed' && r.expiresAt && (
                            <p className="muted">Pickup expires in {formatCountdown(r.expiresAt, now)}</p>
                          )}
                        </div>
                        {(r.status === 'claimed' || r.status === 'picked_up') && r.otp && (
                          <div className="otp-pin">
                            <span>Give volunteer on arrival</span>
                            <code>{r.otp}</code>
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
            </div>
          </section>

          <section className="card" style={{ marginTop: 20 }}>
            <h3 style={{ marginBottom: 10 }}>Post new supply request</h3>
            <form className="inline-form" onSubmit={e => { e.preventDefault(); act(() => api('/api/needs', needForm, token)); }}>
              <input placeholder={user.orgName || 'Shelter name'} value={needForm.shelter} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
              <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
              <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}><option value="high">High urgency</option><option value="medium">Medium urgency</option><option value="low">Low urgency</option></select>
              <input type="number" min="1" value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
              <input placeholder="Location" value={needForm.location} onChange={e => setNeedForm({ ...needForm, location: e.target.value })} />
              <button>Post request</button>
            </form>
          </section>
        </>
      )}

      {tab === 'workspace' && user.role === 'hub' && (
        <>
          <section>
            <h2>Hub inventory — {user.orgName}</h2>
            <div className="grid">
              {myHubStock.map(s => (
                <article key={s.id} className="card">
                  <h3>{s.point}</h3>
                  <p className="muted"><b>{s.qtyAvailable}</b> {s.item} available · <b>{s.qtyReserved}</b> reserved · {s.location}</p>
                  <div className="meter">
                    <div style={{ width: pct(s.qtyReserved, s.qtyAvailable + s.qtyReserved) }} />
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section>
            <h2>Scheduled pickups</h2>
            {state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).length === 0
              ? <p className="muted">No pickups scheduled from this hub yet.</p>
              : <div className="stack">{state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).map(r => renderRunCard(r))}</div>}
          </section>

          <section className="card" style={{ marginTop: 20 }}>
            <h3 style={{ marginBottom: 10 }}>Add donated stock</h3>
            <form className="inline-form" onSubmit={e => { e.preventDefault(); act(() => api('/api/stock', stockForm, token)); }}>
              <input placeholder={user.orgName || 'Collection hub'} value={stockForm.point} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
              <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
              <input type="number" min="1" value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
              <input placeholder="Location" value={stockForm.location} onChange={e => setStockForm({ ...stockForm, location: e.target.value })} />
              <button>Add stock</button>
            </form>
          </section>
        </>
      )}

      {tab === 'feed' && (
        <div className="grid" style={{ marginTop: 12 }}>
          <section className="card">
            <h3 style={{ marginBottom: 10 }}>Live activity</h3>
            {(!state.events || state.events.length === 0) && (
              <p className="muted">Claims, blocked conflicts, OTP deliveries, and auto-releases appear here live.</p>
            )}
            {(state.events || []).map(ev => (
              <div key={ev.id} className="feed-row">
                <span><span className={`tag ${ev.type}`}>{ev.type}</span> {ev.text}</span>
                <span className="muted mono">{new Date(ev.at).toLocaleTimeString()}</span>
              </div>
            ))}
          </section>
          <section className="card">
            <h3 style={{ marginBottom: 10 }}>Volunteer leaderboard</h3>
            {Object.entries(state.runs.filter(r => r.status === 'delivered').reduce((a, r) => { a[r.volunteer] = (a[r.volunteer] || 0) + r.qty; return a; }, {}))
              .sort((a, b) => b[1] - a[1])
              .map(([name, qty]) => (
                <div key={name} className="feed-row">
                  <span>{name}</span>
                  <b>{qty} delivered</b>
                </div>
              ))}
            {state.runs.every(r => r.status !== 'delivered') && (
              <p className="muted">Complete a delivery to appear here.</p>
            )}
          </section>
        </div>
      )}

      {tab === 'all' && (
        <>
          <section><h2>All shelter requests</h2><div className="grid">
            {sortedNeeds.map(n => (
              <article key={n.id} className="card">
                <div className="row"><h3>{n.shelter}</h3><span className="tag">{n.status}</span></div>
                <p className="muted">{n.qtyDelivered} / {n.qtyNeeded} {n.item} · {n.urgency} · {n.location}</p>
                <div className={`meter ${n.status === 'fulfilled' ? 'done' : ''}`}><div style={{ width: pct(n.qtyDelivered, n.qtyNeeded) }} /></div>
              </article>
            ))}
          </div></section>
          <section><h2>All collection hubs</h2><div className="grid">
            {state.stock.map(s => (
              <article key={s.id} className="card">
                <h3>{s.point}</h3>
                <p className="muted">{s.qtyAvailable} {s.item} available · {s.qtyReserved} reserved · {s.location}</p>
              </article>
            ))}
          </div></section>
          <section><h2>All runs</h2>
            {state.runs.length === 0 ? <p className="muted">No runs yet.</p> : <div className="stack">{state.runs.map(r => renderRunCard(r))}</div>}
          </section>
        </>
      )}

      <footer className="footer">
        <span>Blanket Run · Winter Relief Dispatch</span>
        <span>Live sync · {health.db === 'dynamodb' ? 'AWS DynamoDB' : 'Memory'} · S3 Proof</span>
      </footer>
    </main>
  );
}

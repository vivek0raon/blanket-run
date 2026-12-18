import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import RouteMap from './RouteMap.jsx';
import MapLocationPicker from './MapLocationPicker.jsx';
import CameraButton from './CameraButton.jsx';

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
    const text = await r.text();
    let d = {};
    try {
      d = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Server error (${r.status})`);
    }
    if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`);
    return d;
  });

const formatCountdown = (expiresAt, now) => {
  if (!expiresAt) return '0:00';
  const sec = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

const pct = (val, max) => Math.min(100, Math.round((val / Math.max(1, max)) * 100));

const VERIFIED_LABELS = new Set(['Blanket', 'Clothing', 'Apparel', 'Person', 'People', 'Bedding', 'Textile']);

const renderProofBlock = r => {
  if (!r?.proofUrl) return null;
  const labels = r.proofLabels || [];
  const topMatch = labels.find(l => VERIFIED_LABELS.has(l.name) && l.confidence >= 70) || labels[0];
  let badgeClass = 'ai-unavail';
  let badgeText = 'Verification unavailable';
  if (r.proofVerified === true) {
    badgeClass = 'ai-verified';
    badgeText = topMatch ? `AI verified · ${topMatch.name} ${topMatch.confidence}%` : 'AI verified';
  } else if (r.proofVerified === false) {
    badgeClass = 'ai-warn';
    badgeText = 'AI could not verify — shelter OTP still required';
  }
  return (
    <div className="proof-block">
      <div className="proof-row">
        <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
          <img src={r.proofUrl} alt="Delivery proof" />
          <span>{r.proofStorage}</span>
        </a>
        <span className={`tag ${badgeClass}`}>{badgeText}</span>
      </div>
      {labels.length > 0 && (
        <div className="proof-labels">
          {labels.slice(0, 3).map(l => `${l.name} ${l.confidence}%`).join(' · ')}
        </div>
      )}
    </div>
  );
};

const Icon = ({ name, size = 18 }) => {
  const props = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (name === 'desk') return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>;
  if (name === 'feed') return <svg {...props}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>;
  if (name === 'network') return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>;
  if (name === 'sliders') return <svg {...props}><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg>;
  if (name === 'camera') return <svg {...props}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>;
  return <svg {...props}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>;
};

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
  const [toast, setToast] = useState('');
  const [formState, setFormState] = useState({ stock: 'idle', need: 'idle', stockNote: '', needNote: '' });
  const [otpInputs, setOtpInputs] = useState({});
  const [claimQtys, setClaimQtys] = useState({});
  const [selectedHubs, setSelectedHubs] = useState({});
  const [vehicleCap, setVehicleCap] = useState(null);
  const [aiScan, setAiScan] = useState({ loading: false, suggestion: null, labels: [], error: '' });
  const [now, setNow] = useState(Date.now());
  const [needForm, setNeedForm] = useState({
    shelter: '',
    item: 'blankets',
    qtyNeeded: 20,
    urgency: 'high',
    minWarmth: 'heavy',
    size: 'single',
    location: 'Ranchi Station',
    lat: 23.3556,
    lng: 85.3340,
  });
  const [stockForm, setStockForm] = useState({
    point: '',
    item: 'blankets',
    qtyAvailable: 20,
    warmth: 'heavy',
    size: 'single',
    spec: '',
    location: 'BIT Mesra',
    lat: 23.4123,
    lng: 85.4399,
  });

  useEffect(() => {
    fetch('/api/auth/personas').then(r => r.json()).then(setPersonas).catch(() => {});
    fetch('/api/health').then(r => r.json()).then(setHealth).catch(() => {});
  }, []);

  useEffect(() => {
    if (!token) { setUser(null); return; }
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => setUser(d.user))
      .catch(() => { localStorage.removeItem(STORAGE_KEY); setToken(''); setUser(null); });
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

  const flashToast = text => {
    if (!text) return;
    setToast(text);
    setTimeout(() => setToast(cur => (cur === text ? '' : cur)), 4000);
  };

  const act = async (fn, okMsg) => {
    try {
      await fn();
      setMsg('');
      if (okMsg) flashToast(okMsg);
    } catch (e) {
      setMsg(e.message);
    }
  };

  const submitNeed = async e => {
    e.preventDefault();
    if (!needForm.qtyNeeded || Number(needForm.qtyNeeded) <= 0) {
      return setMsg('Enter a quantity of at least 1');
    }
    setFormState(s => ({ ...s, need: 'saving', needNote: '' }));
    try {
      const created = await api('/api/needs', needForm, token);
      setMsg('');
      const note = `Posted request for ${created.qtyNeeded} ${created.item}`;
      setFormState(s => ({ ...s, need: 'saved', needNote: note }));
      flashToast(note);
      setNeedForm(f => ({ ...f, item: 'blankets', qtyNeeded: '', urgency: 'high', minWarmth: 'heavy', size: 'single' }));
      setTimeout(() => setFormState(s => (s.need === 'saved' ? { ...s, need: 'idle' } : s)), 2500);
    } catch (err) {
      setMsg(err.message);
      setFormState(s => ({ ...s, need: 'idle' }));
    }
  };

  const submitStock = async e => {
    e.preventDefault();
    if (!stockForm.qtyAvailable || Number(stockForm.qtyAvailable) <= 0) {
      return setMsg('Enter a quantity of at least 1');
    }
    setFormState(s => ({ ...s, stock: 'saving', stockNote: '' }));
    try {
      const created = await api('/api/stock', stockForm, token);
      setMsg('');
      const note = `Added ${created.qtyAvailable} ${created.warmth || ''} ${created.item} to ${created.point}`.replace(/\s+/g, ' ');
      setFormState(s => ({ ...s, stock: 'saved', stockNote: note }));
      flashToast(note);
      setAiScan({ loading: false, suggestion: null, labels: [], error: '' });
      setStockForm(f => ({ ...f, item: 'blankets', qtyAvailable: '', warmth: 'heavy', size: 'single', spec: '' }));
      setTimeout(() => setFormState(s => (s.stock === 'saved' ? { ...s, stock: 'idle' } : s)), 2500);
    } catch (err) {
      setMsg(err.message);
      setFormState(s => ({ ...s, stock: 'idle' }));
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

  const uploadProof = (run, dataUrl) => {
    if (!dataUrl) return;
    act(() => api(`/api/runs/${run.id}/proof`, { image: dataUrl }, token), 'Delivery proof uploaded');
  };

  const scanDonationPhoto = async dataUrl => {
    if (!dataUrl) return;
    setAiScan({ loading: true, suggestion: null, labels: [], error: '' });
    try {
      const res = await api('/api/stock/analyze', { image: dataUrl }, token);
      if (res.suggestion) {
        setStockForm(f => ({
          ...f,
          item: res.suggestion.item,
          warmth: res.suggestion.warmth,
          size: res.suggestion.size,
        }));
      }
      setAiScan({
        loading: false,
        suggestion: res.suggestion,
        labels: res.labels || [],
        error: res.suggestion ? '' : 'Could not auto-classify photo — please select fields manually.',
      });
    } catch (e) {
      setAiScan({ loading: false, suggestion: null, labels: [], error: e.message });
    }
  };

  const claim = (need, stock, defaultQty) => {
    if (!stock) return setMsg(`No compatible ${need.item} available in stock`);
    const qty = Number(claimQtys[need.id] ?? defaultQty);
    if (!Number.isFinite(qty) || qty <= 0) return setMsg('Enter a valid quantity');
    act(() => api('/api/runs/claim', { needId: need.id, stockId: stock.id, qty }, token), `Claimed ${qty} ${need.item}`);
  };

  const deliverWithOtp = run => {
    const otp = (otpInputs[run.id] || '').trim();
    act(async () => {
      await api(`/api/runs/${run.id}/advance`, { to: 'delivered', otp }, token);
      setOtpInputs(prev => ({ ...prev, [run.id]: '' }));
    }, 'Delivery verified and completed');
  };

  const tempC = state.weather?.tempC ?? 12;
  const coldWave = tempC <= (state.weather?.coldWaveThresholdC ?? 8);
  const ttlMs = state.claimTtlMs ?? 900000;

  if (!user) {
    return (
      <div className="auth-wrap">
        <div className="hero-card">
          <div className="hero-art">
            <div className="hero-top-pills">
              <span className={`glass-pill ${coldWave ? 'cold' : ''}`}>{state.weather?.city || 'Ranchi'} · {tempC}°C</span>
              <span className="glass-pill"><span className="dot-live" /> {health.db === 'dynamodb' ? 'AWS DynamoDB' : 'Live Sync'}</span>
            </div>
            <div className="route-pin start"><span className="pin-dot orange" /> BIT Mesra Hub</div>
            <div className="route-pin end"><span className="pin-dot pine" /> Ranchi Night Shelter</div>
          </div>
          <div className="hero-body">
            <h1 className="hero-title">Blanket Run</h1>
            <p className="muted" style={{ marginTop: 6, maxWidth: 580 }}>
              Real-time winter relief dispatch connecting donation hubs to night shelters — with atomic claim locks, pickup timers, cold-wave priority, and shelter arrival OTPs.
            </p>
          </div>
        </div>

        {msg && <p className="notice">{msg}</p>}
        {toast && <p className="notice success">✓ {toast}</p>}

        <div className="auth-cols">
          <section className="card">
            <h3>Quick demo access</h3>
            <p className="muted" style={{ marginBottom: 12 }}>Jump straight into any role — no password typing.</p>
            <div className="stack">
              {personas.map(p => (
                <button key={p.id} className="persona-btn" onClick={() => loginDemo(p.id)}>
                  <div className="persona-left">
                    <span className="avatar">{p.name.slice(0, 1).toUpperCase()}</span>
                    <div>
                      <strong>{p.name}</strong>
                      <span className="persona-sub">{p.orgName || `${p.location || 'Ranchi'} · Deliver winter supplies`}</span>
                    </div>
                  </div>
                  <span className="tag">{ROLE_LABEL[p.role] || p.role}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="row" style={{ marginBottom: 12 }}>
              <h3>{authTab === 'login' ? 'Sign in' : 'Create account'}</h3>
              <button type="button" className="ghost" onClick={() => setAuthTab(authTab === 'login' ? 'register' : 'login')}>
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
      </div>
    );
  }

  const totalDelivered = state.needs.reduce((a, n) => a + n.qtyDelivered, 0);
  const totalAvailable = state.stock.reduce((a, s) => a + s.qtyAvailable, 0);
  const totalReserved = state.stock.reduce((a, s) => a + s.qtyReserved, 0);
  const activeRuns = state.runs.filter(r => r.status === 'claimed' || r.status === 'picked_up');
  const myActiveRuns = activeRuns.filter(r => user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id));
  const sortedNeeds = [...state.needs].sort((a, b) => (matchMap[b.id]?.priority || 0) - (matchMap[a.id]?.priority || 0));
  const topMatch = matchMap[sortedNeeds[0]?.id]?.match?.stock;
  const myShelterNeeds = sortedNeeds.filter(n => !user.orgName || n.shelter === user.orgName);
  const myHubStock = state.stock.filter(s => !user.orgName || s.point === user.orgName);

  const renderLiveRun = r => {
    const need = state.needs.find(n => n.id === r.needId);
    const stock = state.stock.find(s => s.id === r.stockId);
    const isOwner = user.role === 'volunteer' && (!r.volunteerId || r.volunteerId === user.id);
    const isClaimed = r.status === 'claimed';
    const isPicked = r.status === 'picked_up';
    const isDelivered = r.status === 'delivered';
    const isExpired = r.status === 'expired';

    // Gauge arc progress
    const totalWindow = Math.max(1000, ttlMs);
    const remainMs = r.expiresAt ? Math.max(0, new Date(r.expiresAt).getTime() - now) : totalWindow;
    const ratio = isClaimed ? remainMs / totalWindow : isPicked ? 0.72 : isDelivered ? 1 : 0;
    const rCirc = 46;
    const circ = 2 * Math.PI * rCirc;
    const dashOffset = circ * (1 - Math.max(0.06, Math.min(1, ratio)));

    return (
      <article key={r.id} className={`card ${isExpired ? 'expired' : ''}`}>
        <div className="live-run-grid">
          <div className="gauge-box">
            <div className="gauge-wrap">
              <svg width="112" height="112" viewBox="0 0 112 112">
                <circle cx="56" cy="56" r={rCirc} fill="none" stroke="#e2e8f0" strokeWidth="8" />
                <circle
                  cx="56"
                  cy="56"
                  r={rCirc}
                  fill="none"
                  stroke={isDelivered ? '#059669' : isExpired ? '#94a3b8' : 'url(#coralGrad)'}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 56 56)"
                />
                <defs>
                  <linearGradient id="coralGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#ff7e29" />
                    <stop offset="100%" stopColor="#ef4444" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="gauge-center">
                <span className="gauge-tag">{isClaimed ? 'LIVE' : isPicked ? 'EN ROUTE' : r.status}</span>
                <span className="gauge-time mono">
                  {isClaimed && r.expiresAt ? formatCountdown(r.expiresAt, now) : `${r.qty}`}
                </span>
                <span className="muted" style={{ fontSize: 11 }}>{isClaimed ? 'left' : need?.item || 'items'}</span>
              </div>
            </div>
          </div>

          <div>
            <div className="row">
              <div>
                <h3>{r.volunteer} · {r.qty} {need?.item || 'items'}</h3>
                <p className="muted">{stock?.point || r.stockId} → {need?.shelter || r.needId}</p>
              </div>
              <span className={`tag ${r.status}`}>{r.status.replace('_', ' ')}</span>
            </div>

            <div className="timeline-track">
              <div className={`t-step ${isClaimed ? 'current' : isPicked || isDelivered ? 'done' : ''}`}>
                <span className="t-node">1</span>
                <span>Claimed</span>
              </div>
              <div className={`t-line ${isPicked || isDelivered ? 'done' : ''}`} />
              <div className={`t-step ${isPicked ? 'current' : isDelivered ? 'done' : ''}`}>
                <span className="t-node">2</span>
                <span>Picked up</span>
              </div>
              <div className={`t-line ${isDelivered ? 'done' : ''}`} />
              <div className={`t-step ${isDelivered ? 'done' : ''}`}>
                <span className="t-node">3</span>
                <span>OTP verified</span>
              </div>
            </div>

            {(isClaimed || isPicked) && need && (
              <RouteMap
                shelterName={need.shelter}
                shelterLocation={need.location}
                shelterLat={need.lat}
                shelterLng={need.lng}
                pickupName={stock?.point}
                pickupLocation={stock?.location}
                pickupLat={stock?.lat}
                pickupLng={stock?.lng}
              />
            )}

            {isPicked && user.role === 'volunteer' && (
              <p className="muted">Ask shelter staff for their 4-digit arrival OTP when handing over supplies.</p>
            )}
            {isExpired && <p className="muted">Pickup timer expired — {r.qty} items returned to stock.</p>}
            {r.otp && (isClaimed || isPicked) && (
              <div className="pine-ticket">
                <div>
                  <div className="sub">Shelter arrival code</div>
                  <strong>{r.volunteer} · {r.qty} {need?.item}</strong>
                </div>
                <div className="ticket-otp"><span>OTP</span><code>{r.otp}</code></div>
              </div>
            )}

            {(isClaimed || isPicked || r.proofUrl) && (
              <div className="run-actions">
                {isClaimed && isOwner && (
                  <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }, token), 'Pickup confirmed')}>
                    Confirm pickup
                  </button>
                )}
                {(isPicked || isDelivered) && (isOwner || user.role === 'shelter') && (
                  <CameraButton
                    cameraLabel="Camera proof"
                    uploadLabel={r.proofUrl ? 'Replace file' : 'Upload photo'}
                    onCapture={dataUrl => uploadProof(r, dataUrl)}
                  />
                )}
                {renderProofBlock(r)}
                {isPicked && isOwner && (
                  <div className="otp-form">
                    <input
                      className="otp-field"
                      placeholder="4-digit OTP"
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
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="app-shell">
      <aside className="left-rail" aria-label="Sidebar navigation">
        <div className="rail-logo">BR</div>
        <button className={`rail-btn ${tab === 'workspace' ? 'active' : ''}`} title={`${ROLE_LABEL[user.role]} Desk`} onClick={() => setTab('workspace')}>
          <Icon name="desk" />
        </button>
        <button className={`rail-btn ${tab === 'feed' ? 'active' : ''}`} title="Activity & Leaderboard" onClick={() => setTab('feed')}>
          <Icon name="feed" />
        </button>
        <button className={`rail-btn ${tab === 'all' ? 'active' : ''}`} title="All Network" onClick={() => setTab('all')}>
          <Icon name="network" />
        </button>
        <button className={`rail-btn ${showControls ? 'active' : ''}`} title="Demo Controls" onClick={() => setShowControls(s => !s)}>
          <Icon name="sliders" />
        </button>
        <div className="rail-spacer" />
        <button className="rail-btn" title="Switch role / Sign out" onClick={logout}>
          <Icon name="logout" />
        </button>
      </aside>

      <main className="main-wrap">
        <div className="topbar">
          <div className="mobile-brand">
            <div className="rail-logo" style={{ width: 32, height: 32, margin: 0, fontSize: 13 }}>BR</div>
            <span>Blanket Run</span>
          </div>
          <span className={`location-pill ${coldWave ? 'cold' : ''}`}>
            <span className="dot-live" />
            {state.weather?.city || 'Ranchi'} · {tempC}°C{coldWave ? ' · Cold-wave priority' : ''}
          </span>
          <div className="user-pill">
            <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
            <span style={{ fontSize: 13 }}><b>{user.name}</b> <span className="muted">({ROLE_LABEL[user.role]})</span></span>
            <button className="ghost" onClick={logout}>Switch role</button>
          </div>
        </div>

        <section className="hero-card">
          <div className="hero-art">
            <div className="hero-top-pills">
              <span className={`glass-pill ${coldWave ? 'cold' : ''}`}>
                {coldWave ? `Cold-wave active · ${tempC}°C` : `Winter temp · ${tempC}°C`}
              </span>
              <span className="glass-pill">
                <span className="dot-live" /> {health.db === 'dynamodb' ? 'DynamoDB · S3' : 'Live Sync'}
              </span>
            </div>
            {topMatch && <div className="route-pin start"><span className="pin-dot orange" /> {topMatch.point}</div>}
            {sortedNeeds[0] && <div className="route-pin end"><span className="pin-dot pine" /> {sortedNeeds[0].shelter}</div>}
          </div>
          <div className="hero-body">
            <div className="hero-title-row">
              <div>
                <h1 className="hero-title">{ROLE_LABEL[user.role]} Desk</h1>
                <p className="muted">{user.orgName || 'Claim priority winter runs, verify pickup timers, and confirm shelter OTPs.'}</p>
              </div>
              <button className="secondary" onClick={() => setShowControls(s => !s)}>
                <Icon name="sliders" size={15} /> {showControls ? 'Hide controls' : 'Demo controls'}
              </button>
            </div>
            <div className="hero-metrics">
              <div>
                <div className="metric-val">{totalDelivered}<span>items</span></div>
                <div className="metric-lbl">Delivered</div>
              </div>
              <div>
                <div className="metric-val">{totalAvailable}<span>avail</span></div>
                <div className="metric-lbl">{totalReserved} reserved</div>
              </div>
              <div>
                <div className="metric-val">{activeRuns.length}<span>live</span></div>
                <div className="metric-lbl">Active runs</div>
              </div>
              <div>
                <div className="metric-val">{state.metrics?.claimsBlocked ?? 0} / {state.metrics?.claimsAutoReleased ?? 0}</div>
                <div className="metric-lbl">Blocked / released</div>
              </div>
            </div>
          </div>
        </section>

        {showControls && (
          <section className="card demo-drawer">
            <div className="control-group">
              <label>Temperature & cold-wave simulation ({tempC}°C)</label>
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
                <button className={ttlMs === 900000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }, token))}>15 min</button>
                <button className={ttlMs === 30000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }, token))}>30s demo</button>
                <button className={ttlMs === 10000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }, token))}>10s fast</button>
                <button className="ghost" onClick={() => act(() => api('/api/reset', {}, token))}>Reset demo</button>
              </div>
            </div>
          </section>
        )}

        {msg && <p className="notice">{msg}</p>}
        {toast && <p className="notice success">✓ {toast}</p>}

        {tab === 'workspace' && user.role === 'volunteer' && (
          <>
            {myActiveRuns.length > 0 && (
              <section>
                <h2>Your active delivery</h2>
                <div className="stack">{myActiveRuns.map(renderLiveRun)}</div>
              </section>
            )}

            <section>
              <div className="row" style={{ marginBottom: 12 }}>
                <h2 style={{ margin: 0 }}>Open shelter requests</h2>
                <div className="btn-group">
                  <span className="muted">Capacity:</span>
                  {[
                    { label: 'Any', cap: null },
                    { label: 'Scooter (10)', cap: 10 },
                    { label: 'Car (35)', cap: 35 },
                    { label: 'Van (100)', cap: 100 },
                  ].map(v => (
                    <button
                      key={v.label}
                      type="button"
                      className={vehicleCap === v.cap ? 'chip-btn active' : 'chip-btn'}
                      onClick={() => setVehicleCap(v.cap)}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid">
                {sortedNeeds.map(n => {
                  const inFlight = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up')).reduce((a, r) => a + r.qty, 0);
                  const remaining = Math.max(0, n.qtyNeeded - n.qtyDelivered - inFlight);
                  const m = matchMap[n.id];
                  const candidates = m?.candidates || [];
                  const chosenId = selectedHubs[n.id];
                  const chosenCandidate = candidates.find(c => c.stock.id === chosenId) || m?.match || null;
                  const matchedStock = chosenCandidate?.stock || state.stock.find(s => s.item === n.item && s.qtyAvailable > 0);
                  const maxClaimable = Math.min(remaining, matchedStock?.qtyAvailable || 0);
                  const defaultQty = vehicleCap ? Math.min(maxClaimable, vehicleCap) : maxClaimable;
                  const currentQty = claimQtys[n.id] ?? defaultQty;
                  const delivPct = pct(n.qtyDelivered, n.qtyNeeded);
                  const transitPct = Math.min(100 - delivPct, pct(inFlight, n.qtyNeeded));

                  return (
                    <article key={n.id} className="card">
                      <div className="row">
                        <h3>{n.shelter}</h3>
                        <span className={`tag ${n.urgency === 'high' ? 'high' : ''}`}>{n.urgency}</span>
                      </div>
                      <p className="muted" style={{ marginTop: 4 }}>
                        {n.qtyDelivered} of {n.qtyNeeded} {n.item} delivered · {n.location}
                        {inFlight > 0 ? ` · ${inFlight} in transit` : ''}
                      </p>
                      <div className="dual-meter" title={`${delivPct}% delivered, ${transitPct}% in transit`}>
                        <div className="m-deliv" style={{ width: `${delivPct}%` }} />
                        <div className="m-transit" style={{ width: `${transitPct}%` }} />
                      </div>
                      <div className="row" style={{ gap: 6 }}>
                        <span className="muted">Priority <b>{m?.priority ?? '—'}</b></span>
                        <div className="btn-group">
                          <span className="tag">{n.minWarmth || m?.requiredWarmth || 'medium'} · {n.size || 'any'}</span>
                          {m?.coldBoost > 0 && <span className="tag cold">Cold-wave +{m.coldBoost}</span>}
                        </div>
                      </div>
                      {n.forecast && (
                        <p className="muted" style={{ marginTop: 6 }}>
                          Forecast: <b>24h low {n.forecast.minTemp24hC}°C</b> · Wind {n.forecast.windKmh} km/h
                        </p>
                      )}
                      {candidates.length > 1 ? (
                        <div style={{ marginTop: 8 }}>
                          <select
                            className="hub-select"
                            value={matchedStock?.id || ''}
                            onChange={e => setSelectedHubs(prev => ({ ...prev, [n.id]: e.target.value }))}
                          >
                            {candidates.map(c => (
                              <option key={c.stock.id} value={c.stock.id}>
                                {c.stock.point} ({c.stock.warmth || 'med'} · {c.stock.size || 'std'} · {c.stock.qtyAvailable} avail{c.distanceKm != null ? ` · ${c.distanceKm} km` : ''})
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : matchedStock && (
                        <p className="muted" style={{ marginTop: 8 }}>
                          Pickup: <b>{matchedStock.point}</b> · {matchedStock.warmth || 'medium'} · {matchedStock.size || 'std'} ({matchedStock.qtyAvailable} avail)
                          {chosenCandidate?.warmthFit === 'underweight' && <span className="tag ai-warn" style={{ marginLeft: 6 }}>Under-insulated</span>}
                        </p>
                      )}
                      <RouteMap
                        shelterName={n.shelter}
                        shelterLocation={n.location}
                        shelterLat={n.lat}
                        shelterLng={n.lng}
                        pickupName={matchedStock?.point}
                        pickupLocation={matchedStock?.location}
                        pickupLat={matchedStock?.lat}
                        pickupLng={matchedStock?.lng}
                      />
                      {n.status === 'open' && maxClaimable > 0 && (
                        <>
                          <div className="claim-bar">
                            <input
                              type="number"
                              className="qty-box"
                              min={1}
                              max={maxClaimable}
                              value={currentQty}
                              onChange={e => setClaimQtys(prev => ({ ...prev, [n.id]: e.target.value }))}
                            />
                            <button onClick={() => claim(n, matchedStock, defaultQty)}>
                              Start run · {currentQty}/{remaining}
                            </button>
                          </div>
                          {vehicleCap && Number(currentQty) > vehicleCap && (
                            <p className="muted" style={{ color: 'var(--coral)', marginTop: 4 }}>
                              Exceeds selected vehicle capacity ({vehicleCap})
                            </p>
                          )}
                        </>
                      )}
                      {n.status === 'open' && remaining === 0 && <p className="muted" style={{ marginTop: 10 }}>All items claimed and en route.</p>}
                      {n.status === 'open' && remaining > 0 && maxClaimable === 0 && <p className="muted" style={{ marginTop: 10 }}>Waiting for compatible ({n.minWarmth || 'medium'} / {n.size || 'any'}) stock of {n.item}.</p>}
                    </article>
                  );
                })}
              </div>
            </section>

            {state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').length > 0 && (
              <section>
                <h2>Completed & expired runs</h2>
                <div className="stack">{state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').map(renderLiveRun)}</div>
              </section>
            )}
          </>
        )}

        {tab === 'workspace' && user.role === 'shelter' && (
          <>
            <section>
              <h2>Incoming deliveries & arrival codes</h2>
              <div className="stack">
                {myShelterNeeds.map(n => {
                  const incoming = state.runs.filter(r => r.needId === n.id);
                  return (
                    <article key={n.id} className="card">
                      <div className="row">
                        <h3>{n.shelter}</h3>
                        <span className="tag">{n.qtyDelivered} / {n.qtyNeeded} {n.item}</span>
                      </div>
                      <div className={`seg-meter ${n.status === 'fulfilled' ? 'done' : ''}`}>
                        <div style={{ width: `${pct(n.qtyDelivered, n.qtyNeeded)}%` }} />
                      </div>
                      {incoming.length === 0 && <p className="muted">No volunteer has claimed this request yet.</p>}
                      {incoming.map(r => (
                        <div key={r.id}>
                          {(r.status === 'claimed' || r.status === 'picked_up') && r.otp ? (
                            <>
                              <div className="pine-ticket">
                                <div>
                                  <div className="sub">{r.status.replace('_', ' ')} {r.status === 'claimed' && r.expiresAt ? `· expires in ${formatCountdown(r.expiresAt, now)}` : ''}</div>
                                  <strong>{r.volunteer} · {r.qty} {n.item}</strong>
                                </div>
                                <div className="ticket-otp">
                                  <span>Give volunteer on arrival</span>
                                  <code>{r.otp}</code>
                                </div>
                              </div>
                              {renderProofBlock(r)}
                            </>
                          ) : (
                            <div className="feed-row">
                              <span><b>{r.volunteer}</b> · {r.qty} {n.item} <span className={`tag ${r.status}`}>{r.status}</span></span>
                              {renderProofBlock(r)}
                            </div>
                          )}
                        </div>
                      ))}
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="card" style={{ marginTop: 18 }}>
              <h3 style={{ marginBottom: 10 }}>Post new supply request</h3>
              <form className="form-stack" onSubmit={submitNeed}>
                <div className="inline-form">
                  <input placeholder={user.orgName || 'Shelter name'} value={needForm.shelter} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
                  <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value, size: e.target.value === 'blankets' ? 'single' : 'adult' })}>
                    <option value="blankets">Blankets</option>
                    <option value="jackets">Jackets</option>
                    <option value="sweaters">Sweaters</option>
                  </select>
                  <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}>
                    <option value="high">High urgency</option>
                    <option value="medium">Medium urgency</option>
                    <option value="low">Low urgency</option>
                  </select>
                  <select value={needForm.minWarmth} onChange={e => setNeedForm({ ...needForm, minWarmth: e.target.value })}>
                    <option value="heavy">Heavy / Thermal warmth</option>
                    <option value="medium">Medium warmth</option>
                    <option value="light">Light / Thin</option>
                  </select>
                  <select value={needForm.size} onChange={e => setNeedForm({ ...needForm, size: e.target.value })}>
                    <option value="any">Any size</option>
                    {needForm.item === 'blankets' ? (
                      <>
                        <option value="single">Single blanket</option>
                        <option value="double">Double / Family</option>
                        <option value="kids">Kids blanket</option>
                      </>
                    ) : (
                      <>
                        <option value="adult">Adult</option>
                        <option value="kids">Kids</option>
                      </>
                    )}
                  </select>
                  <input type="number" min="1" required placeholder="Qty" value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
                </div>
                <MapLocationPicker
                  location={needForm.location}
                  lat={needForm.lat}
                  lng={needForm.lng}
                  onChange={loc => setNeedForm(f => ({ ...f, ...loc }))}
                />
                <div className="row">
                  <button
                    type="submit"
                    disabled={formState.need === 'saving'}
                    className={formState.need === 'saved' ? 'btn-saved' : ''}
                  >
                    {formState.need === 'saving' ? 'Posting...' : formState.need === 'saved' ? '✓ Request posted' : 'Post request'}
                  </button>
                  {formState.needNote && <span className="saved-inline">✓ {formState.needNote}</span>}
                </div>
              </form>
            </section>
          </>
        )}

        {tab === 'workspace' && user.role === 'hub' && (
          <>
            <section>
              <h2>Hub inventory</h2>
              <div className="grid">
                {myHubStock.map(s => (
                  <article key={s.id} className="card">
                    <div className="row">
                      <h3>{s.point}</h3>
                      <span className="tag">{s.warmth || 'medium'} · {s.size || 'std'}</span>
                    </div>
                    <p className="muted"><b>{s.qtyAvailable}</b> {s.item} available · <b>{s.qtyReserved}</b> reserved · {s.location}</p>
                    {s.spec && <p className="muted">{s.spec}</p>}
                    <div className="seg-meter">
                      <div style={{ width: `${pct(s.qtyReserved, s.qtyAvailable + s.qtyReserved)}%` }} />
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section>
              <h2>Scheduled pickups</h2>
              {state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).length === 0
                ? <p className="muted">No pickups scheduled from this hub yet.</p>
                : <div className="stack">{state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).map(renderLiveRun)}</div>}
            </section>

            <section className="card" style={{ marginTop: 18 }}>
              <div className="row" style={{ marginBottom: 10 }}>
                <div>
                  <h3>Add donated stock</h3>
                  <p className="muted">Optional: scan a donated blanket/jacket with AI to pre-fill type, warmth & size — you review before adding.</p>
                </div>
                <CameraButton
                  cameraLabel={aiScan.loading ? 'Scanning...' : 'Camera scan'}
                  uploadLabel={aiScan.loading ? 'Scanning...' : 'Upload image'}
                  disabled={aiScan.loading}
                  onCapture={scanDonationPhoto}
                />
              </div>

              {aiScan.suggestion && (
                <div className="ai-suggest-box">
                  <div>
                    <b>AI suggestion applied (review & edit below):</b> {aiScan.suggestion.item} · {aiScan.suggestion.warmth} warmth · {aiScan.suggestion.size}
                    <div className="muted">{aiScan.suggestion.reason}</div>
                  </div>
                  <button type="button" className="ghost" onClick={() => setAiScan({ loading: false, suggestion: null, labels: [], error: '' })}>Dismiss</button>
                </div>
              )}
              {aiScan.error && <p className="muted" style={{ color: 'var(--warn)', marginBottom: 8 }}>{aiScan.error}</p>}

              <form className="form-stack" onSubmit={submitStock}>
                <div className="inline-form">
                  <input placeholder={user.orgName || 'Collection hub'} value={stockForm.point} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
                  <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value, size: e.target.value === 'blankets' ? 'single' : 'adult' })}>
                    <option value="blankets">Blankets</option>
                    <option value="jackets">Jackets</option>
                    <option value="sweaters">Sweaters</option>
                  </select>
                  <select value={stockForm.warmth} onChange={e => setStockForm({ ...stockForm, warmth: e.target.value })}>
                    <option value="heavy">Heavy / Thermal</option>
                    <option value="medium">Medium</option>
                    <option value="light">Light / Thin</option>
                  </select>
                  <select value={stockForm.size} onChange={e => setStockForm({ ...stockForm, size: e.target.value })}>
                    {stockForm.item === 'blankets' ? (
                      <>
                        <option value="single">Single blanket</option>
                        <option value="double">Double / Family</option>
                        <option value="kids">Kids blanket</option>
                      </>
                    ) : (
                      <>
                        <option value="adult">Adult</option>
                        <option value="kids">Kids</option>
                      </>
                    )}
                  </select>
                  <input placeholder="Spec (e.g. 220cm wool)" value={stockForm.spec} onChange={e => setStockForm({ ...stockForm, spec: e.target.value })} />
                  <input type="number" min="1" required placeholder="Qty" value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
                </div>
                <MapLocationPicker
                  location={stockForm.location}
                  lat={stockForm.lat}
                  lng={stockForm.lng}
                  onChange={loc => setStockForm(f => ({ ...f, ...loc }))}
                />
                <div className="row">
                  <button
                    type="submit"
                    disabled={formState.stock === 'saving'}
                    className={formState.stock === 'saved' ? 'btn-saved' : ''}
                  >
                    {formState.stock === 'saving' ? 'Adding...' : formState.stock === 'saved' ? '✓ Stock added' : 'Add stock'}
                  </button>
                  {formState.stockNote && <span className="saved-inline">✓ {formState.stockNote}</span>}
                </div>
              </form>
            </section>
          </>
        )}

        {tab === 'feed' && (
          <div className="grid" style={{ marginTop: 14 }}>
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
                  <div className={`seg-meter ${n.status === 'fulfilled' ? 'done' : ''}`}><div style={{ width: `${pct(n.qtyDelivered, n.qtyNeeded)}%` }} /></div>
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
              {state.runs.length === 0 ? <p className="muted">No runs yet.</p> : <div className="stack">{state.runs.map(renderLiveRun)}</div>}
            </section>
          </>
        )}
      </main>

      <nav className="mobile-dock" aria-label="Mobile navigation">
        <button className={`dock-btn ${tab === 'workspace' ? 'active' : ''}`} onClick={() => setTab('workspace')}>
          <Icon name="desk" size={16} />
          <span>Desk</span>
        </button>
        <button className={`dock-btn ${tab === 'feed' ? 'active' : ''}`} onClick={() => setTab('feed')}>
          <Icon name="feed" size={16} />
          <span>Activity</span>
        </button>
        <button className={`dock-btn ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
          <Icon name="network" size={16} />
          <span>Network</span>
        </button>
        <button className={`dock-btn ${showControls ? 'active' : ''}`} onClick={() => setShowControls(s => !s)}>
          <Icon name="sliders" size={16} />
          <span>Demo</span>
        </button>
      </nav>
    </div>
  );
}

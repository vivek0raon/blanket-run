import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import RouteMap, { calcDistanceEta } from './RouteMap.jsx';
import MapLocationPicker from './MapLocationPicker.jsx';
import CameraButton from './CameraButton.jsx';
import ImpactShareModal from './ImpactShareModal.jsx';
import RaahatLogo from './RaahatLogo.jsx';
import VolunteerMap from './VolunteerMap.jsx';
import { t, getSavedLang, saveLang } from './i18n.js';

const STORAGE_KEY = 'blanket_run_token';
const tEnum = (prefix, val, lang, fallback) => {
  if (!val) return fallback ?? '';
  const k = `${prefix}.${val}`;
  const out = t(k, lang);
  return out === k ? (fallback ?? val) : out;
};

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

const renderProofBlock = (r, lang) => {
  if (!r?.proofUrl) return null;
  const labels = r.proofLabels || [];
  const topMatch = labels.find(l => VERIFIED_LABELS.has(l.name) && l.confidence >= 70) || labels[0];
  let badgeClass = 'ai-unavail';
  let badgeText = t('aiUnavailable', lang);
  if (r.proofVerified === true) {
    badgeClass = 'ai-verified';
    badgeText = topMatch
      ? t('aiVerifiedWithLabel', lang, { label: topMatch.name, conf: topMatch.confidence })
      : t('aiVerified', lang);
  } else if (r.proofVerified === false) {
    badgeClass = 'ai-warn';
    badgeText = t('aiCouldNotVerify', lang);
  }
  return (
    <div className="proof-block">
      <div className="proof-row">
        <a className="proof-thumb" href={r.proofUrl} target="_blank" rel="noreferrer">
          <img src={r.proofUrl} alt={t('deliveryProofAlt', lang)} />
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

const SNOW_FLAKES = Array.from({ length: 18 }, (_, i) => ({
  left: `${(i * 5.6 + (i % 3) * 1.4).toFixed(1)}%`,
  size: `${2.5 + (i % 4) * 1.0}px`,
  duration: `${8.5 + (i % 5) * 1.9}s`,
  delay: `${-((i * 1.37) % 10).toFixed(2)}s`,
  drift: `${((i % 2 === 0 ? 1 : -1) * (10 + (i % 3) * 6))}px`,
  opacity: (0.42 + (i % 3) * 0.16).toFixed(2),
}));

const HeroSnow = () => (
  <div className="hero-snow" aria-hidden="true">
    {SNOW_FLAKES.map((f, idx) => (
      <span
        key={idx}
        style={{
          left: f.left,
          width: f.size,
          height: f.size,
          opacity: f.opacity,
          animationDuration: f.duration,
          animationDelay: f.delay,
          '--drift': f.drift,
        }}
      />
    ))}
  </div>
);

const Icon = ({ name, size = 18 }) => {
  const props = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (name === 'desk') return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>;
  if (name === 'feed') return <svg {...props}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>;
  if (name === 'network') return <svg {...props}><circle cx="12" cy="12" r="9" /><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></svg>;
  if (name === 'sliders') return <svg {...props}><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg>;
  if (name === 'camera') return <svg {...props}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" /><circle cx="12" cy="13" r="4" /></svg>;
  if (name === 'share') return <svg {...props}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" /></svg>;
  return <svg {...props}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>;
};

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [lang, setLang] = useState(getSavedLang);
  const toggleLang = () => setLang(cur => {
    const next = cur === 'hi' ? 'en' : 'hi';
    saveLang(next);
    return next;
  });
  const [user, setUser] = useState(null);
  const [personas, setPersonas] = useState([]);
  const [health, setHealth] = useState({ db: 'memory' });
  const [tab, setTab] = useState('workspace');
  const [showControls, setShowControls] = useState(false);
  const [showImpact, setShowImpact] = useState(false);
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
      return setMsg(t('errMinQty', lang));
    }
    setFormState(s => ({ ...s, need: 'saving', needNote: '' }));
    try {
      const created = await api('/api/needs', needForm, token);
      setMsg('');
      const note = t('toastNeedAdded', lang, {
        qty: created.qtyNeeded,
        item: tEnum('item', created.item, lang).toLowerCase(),
      });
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
      return setMsg(t('errMinQty', lang));
    }
    setFormState(s => ({ ...s, stock: 'saving', stockNote: '' }));
    try {
      const created = await api('/api/stock', stockForm, token);
      setMsg('');
      const note = t('toastStockAdded', lang, {
        qty: created.qtyAvailable,
        warmth: created.warmth ? tEnum('warmth', created.warmth, lang).toLowerCase() : '',
        item: tEnum('item', created.item, lang).toLowerCase(),
        point: created.point,
      }).replace(/\s+/g, ' ');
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
    act(() => api(`/api/runs/${run.id}/proof`, { image: dataUrl }, token), t('toastProofUploaded', lang));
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
        error: res.suggestion ? '' : t('errAutoClassify', lang),
      });
    } catch (e) {
      setAiScan({ loading: false, suggestion: null, labels: [], error: e.message });
    }
  };

  const claim = (need, stock, defaultQty) => {
    if (!stock) return setMsg(t('errNoStock', lang, { item: tEnum('item', need.item, lang).toLowerCase() }));
    const qty = Number(claimQtys[need.id] ?? defaultQty);
    if (!Number.isFinite(qty) || qty <= 0) return setMsg(t('errValidQty', lang));
    act(
      () => api('/api/runs/claim', { needId: need.id, stockId: stock.id, qty }, token),
      t('toastClaimed', lang, { qty, item: tEnum('item', need.item, lang).toLowerCase() })
    );
  };

  const deliverWithOtp = run => {
    const otp = (otpInputs[run.id] || '').trim();
    act(async () => {
      await api(`/api/runs/${run.id}/advance`, { to: 'delivered', otp }, token);
      setOtpInputs(prev => ({ ...prev, [run.id]: '' }));
    }, t('toastDelivered', lang));
  };

  const tempC = state.weather?.tempC ?? 12;
  const coldWave = tempC <= (state.weather?.coldWaveThresholdC ?? 8);
  const ttlMs = state.claimTtlMs ?? 900000;

  if (!user) {
    return (
      <div className="auth-wrap">
        <div className="auth-topbar">
          <button
            type="button"
            className="lang-toggle"
            onClick={toggleLang}
            aria-label={t('toggleAria', lang)}
          >
            {t('toggleLabel', lang)}
          </button>
        </div>
        <div className="hero-card">
          <div className="hero-art">
            <HeroSnow />
            <div className="hero-top-pills">
              <span className={`glass-pill ${coldWave ? 'cold' : ''}`}>{state.weather?.city || 'Ranchi'} · {tempC}°C</span>
              <span className="glass-pill"><span className="dot-live" /> {health.db === 'dynamodb' ? t('awsDynamo', lang) : t('liveSync', lang)}</span>
            </div>
            <div className="route-pin start"><span className="pin-dot orange" /> BIT Mesra Hub</div>
            <div className="route-pin end"><span className="pin-dot pine" /> Ranchi Night Shelter</div>
          </div>
          <div className="hero-body">
            <div className="brand-lockup">
              <RaahatLogo size={42} className="brand-svg" />
              <h1 className="hero-title">{t('brandName', lang)}</h1>
            </div>
            <p className="muted" style={{ marginTop: 8, maxWidth: 580 }}>
              {t('heroTagline', lang)}
            </p>
          </div>
        </div>

        {msg && <p className="notice">{msg}</p>}
        {toast && <p className="notice success">✓ {toast}</p>}

        <div className="auth-cols">
          <section className="card">
            <h3>{t('quickDemoAccess', lang)}</h3>
            <p className="muted" style={{ marginBottom: 12 }}>{t('quickDemoDesc', lang)}</p>
            <div className="stack">
              {personas.map(p => (
                <button key={p.id} className="persona-btn" onClick={() => loginDemo(p.id)}>
                  <div className="persona-left">
                    <span className="avatar">{p.name.slice(0, 1).toUpperCase()}</span>
                    <div>
                      <strong>{p.name}</strong>
                      <span className="persona-sub">{p.orgName || `${p.location || 'Ranchi'} · ${t('deliverWinterSupplies', lang)}`}</span>
                    </div>
                  </div>
                  <span className="tag">{tEnum('role', p.role, lang)}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="row" style={{ marginBottom: 12 }}>
              <h3>{authTab === 'login' ? t('signIn', lang) : t('createAccount', lang)}</h3>
              <button type="button" className="ghost" onClick={() => setAuthTab(authTab === 'login' ? 'register' : 'login')}>
                {authTab === 'login' ? t('needAccount', lang) : t('haveAccount', lang)}
              </button>
            </div>
            <form className="form-stack" onSubmit={submitAuth}>
              {authTab === 'register' && (
                <>
                  <input placeholder={t('fullName', lang)} required value={authForm.name} onChange={e => setAuthForm({ ...authForm, name: e.target.value })} />
                  <select value={authForm.role} onChange={e => setAuthForm({ ...authForm, role: e.target.value })}>
                    <option value="volunteer">{t('roleOptVolunteer', lang)}</option>
                    <option value="shelter">{t('roleOptShelter', lang)}</option>
                    <option value="hub">{t('roleOptHub', lang)}</option>
                  </select>
                  {(authForm.role === 'shelter' || authForm.role === 'hub') && (
                    <input
                      placeholder={authForm.role === 'shelter' ? t('shelterName', lang) : t('hubName', lang)}
                      required
                      value={authForm.orgName}
                      onChange={e => setAuthForm({ ...authForm, orgName: e.target.value })}
                    />
                  )}
                  <input placeholder={t('cityOrArea', lang)} value={authForm.location} onChange={e => setAuthForm({ ...authForm, location: e.target.value })} />
                </>
              )}
              <input type="email" placeholder={t('emailAddress', lang)} required value={authForm.email} onChange={e => setAuthForm({ ...authForm, email: e.target.value })} />
              <input type="password" placeholder={t('password', lang)} required value={authForm.password} onChange={e => setAuthForm({ ...authForm, password: e.target.value })} />
              <button type="submit">{authTab === 'login' ? t('signIn', lang) : t('createAccount', lang)}</button>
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
    const runDist = calcDistanceEta(stock, need);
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
                <span className="gauge-tag">{isClaimed ? t('gaugeLive', lang) : isPicked ? t('gaugeEnRoute', lang) : tEnum('status', r.status, lang)}</span>
                <span className="gauge-time mono">
                  {isClaimed && r.expiresAt ? formatCountdown(r.expiresAt, now) : `${r.qty}`}
                </span>
                <span className="muted" style={{ fontSize: 11 }}>{isClaimed ? t('gaugeLeft', lang) : tEnum('item', need?.item || 'items', lang).toLowerCase()}</span>
              </div>
            </div>
          </div>

          <div>
            <div className="row">
              <div>
                <h3>{r.volunteer} · {r.qty} {tEnum('item', need?.item || 'items', lang).toLowerCase()}</h3>
                <p className="muted">
                  {stock?.point || r.stockId} → {need?.shelter || r.needId}
                  {runDist ? ` · ${runDist.km} km · ~${runDist.etaMin} ${t('minUnit', lang)}` : ''}
                </p>
              </div>
              <span className={`tag ${r.status}`}>{tEnum('status', r.status, lang)}</span>
            </div>

            <div className="timeline-track">
              <div className={`t-step ${isClaimed ? 'current' : isPicked || isDelivered ? 'done' : ''}`}>
                <span className="t-node">1</span>
                <span>{t('stepClaimed', lang)}</span>
              </div>
              <div className={`t-line ${isPicked || isDelivered ? 'done' : ''}`} />
              <div className={`t-step ${isPicked ? 'current' : isDelivered ? 'done' : ''}`}>
                <span className="t-node">2</span>
                <span>{t('stepPickedUp', lang)}</span>
              </div>
              <div className={`t-line ${isDelivered ? 'done' : ''}`} />
              <div className={`t-step ${isDelivered ? 'done' : ''}`}>
                <span className="t-node">3</span>
                <span>{t('stepOtpVerified', lang)}</span>
              </div>
            </div>

            {(isClaimed || isPicked) && need && (
              <RouteMap
                lang={lang}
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
              <p className="muted">{t('askOtpHint', lang)}</p>
            )}
            {isExpired && <p className="muted">{t('timerExpiredMsg', lang, { qty: r.qty })}</p>}
            {r.otp && (isClaimed || isPicked) && (
              <div className="pine-ticket">
                <div>
                  <div className="sub">{t('shelterArrivalCode', lang)}</div>
                  <strong>{r.volunteer} · {r.qty} {tEnum('item', need?.item, lang).toLowerCase()}</strong>
                </div>
                <div className="ticket-otp"><span>{t('otpLabel', lang)}</span><code>{r.otp}</code></div>
              </div>
            )}

            {(isClaimed || isPicked || r.proofUrl) && (
              <div className="run-actions">
                {isClaimed && isOwner && (
                  <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }, token), t('toastPickedUp', lang))}>
                    {t('btnPickedUp', lang)}
                  </button>
                )}
                {(isPicked || isDelivered) && (isOwner || user.role === 'shelter') && (
                  <CameraButton
                    lang={lang}
                    cameraLabel={t('cameraProof', lang)}
                    uploadLabel={r.proofUrl ? t('replaceFile', lang) : t('uploadPhoto', lang)}
                    onCapture={dataUrl => uploadProof(r, dataUrl)}
                  />
                )}
                {renderProofBlock(r, lang)}
                {isPicked && isOwner && (
                  <div className="otp-form">
                    <input
                      className="otp-field"
                      placeholder={t('otpPlaceholder', lang)}
                      maxLength={4}
                      inputMode="numeric"
                      value={otpInputs[r.id] || ''}
                      onChange={e => setOtpInputs(prev => ({ ...prev, [r.id]: e.target.value.replace(/\D/g, '') }))}
                    />
                    <button onClick={() => deliverWithOtp(r)}>{t('btnDelivered', lang)}</button>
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
        <div className="rail-logo-wrap">
          <RaahatLogo size={40} className="brand-svg" />
        </div>
        <button className={`rail-btn ${tab === 'workspace' ? 'active' : ''}`} title={t('deskHeading', lang, { role: tEnum('role', user.role, lang) })} onClick={() => setTab('workspace')}>
          <Icon name="desk" />
        </button>
        <button className={`rail-btn ${tab === 'feed' ? 'active' : ''}`} title={t('navLeaderboard', lang)} onClick={() => setTab('feed')}>
          <Icon name="feed" />
        </button>
        <button className={`rail-btn ${tab === 'all' ? 'active' : ''}`} title={t('navAllNetwork', lang)} onClick={() => setTab('all')}>
          <Icon name="network" />
        </button>
        <button className={`rail-btn ${showControls ? 'active' : ''}`} title={t('demoControls', lang)} onClick={() => setShowControls(s => !s)}>
          <Icon name="sliders" />
        </button>
        <div className="rail-spacer" />
        <button className="rail-btn" title={t('logOut', lang)} aria-label={t('logOut', lang)} onClick={logout}>
          <Icon name="logout" />
        </button>
      </aside>

      <main className="main-wrap">
        <div className="topbar">
          <div className="mobile-brand">
            <RaahatLogo size={32} className="brand-svg" />
            <span>{t('brandName', lang)}</span>
          </div>
          <span className={`location-pill ${coldWave ? 'cold' : ''}`}>
            <span className="dot-live" />
            {state.weather?.city || 'Ranchi'} · {tempC}°C{coldWave ? ` · ${t('coldWavePriority', lang)}` : ''}
          </span>
          <div className="topbar-right">
            <button
              type="button"
              className="lang-toggle"
              onClick={toggleLang}
              aria-label={t('toggleAria', lang)}
            >
              {t('toggleLabel', lang)}
            </button>
            <div className="user-pill">
              <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span style={{ fontSize: 13 }}><b>{user.name}</b> <span className="muted">({tEnum('role', user.role, lang)})</span></span>
              <button className="ghost" onClick={logout}>{t('logOut', lang)}</button>
            </div>
          </div>
        </div>

        <section className="hero-card">
          <div className="hero-art">
            <HeroSnow />
            <div className="hero-top-pills">
              <span className={`glass-pill ${coldWave ? 'cold' : ''}`}>
                {coldWave ? t('coldWaveActive', lang, { temp: tempC }) : t('winterTemp', lang, { temp: tempC })}
              </span>
              <span className="glass-pill">
                <span className="dot-live" /> {health.db === 'dynamodb' ? t('dynamoS3', lang) : t('liveSync', lang)}
              </span>
            </div>
            {topMatch && <div className="route-pin start"><span className="pin-dot orange" /> {topMatch.point}</div>}
            {sortedNeeds[0] && <div className="route-pin end"><span className="pin-dot pine" /> {sortedNeeds[0].shelter}</div>}
          </div>
          <div className="hero-body">
            <div className="hero-title-row">
              <div>
                <h1 className="hero-title">{t('deskHeading', lang, { role: tEnum('role', user.role, lang) })}</h1>
                <p className="muted">{user.orgName || t('deskSubtitle', lang)}</p>
              </div>
              <div className="btn-group">
                <button type="button" className="dark impact-open-btn" onClick={() => setShowImpact(true)}>
                  <Icon name="share" size={15} /> {t('shareImpact', lang)}
                </button>
                <button type="button" className="secondary" onClick={() => setShowControls(s => !s)}>
                  <Icon name="sliders" size={15} /> {showControls ? t('hideControls', lang) : t('demoControls', lang)}
                </button>
              </div>
            </div>
            <div className="hero-metrics">
              <div>
                <div className="metric-val">{totalDelivered}<span>{t('kpiItems', lang)}</span></div>
                <div className="metric-lbl">{t('kpiDelivered', lang)}</div>
              </div>
              <div>
                <div className="metric-val">{totalAvailable}<span>{t('kpiAvail', lang)}</span></div>
                <div className="metric-lbl">{t('kpiReservedCount', lang, { n: totalReserved })}</div>
              </div>
              <div>
                <div className="metric-val">{activeRuns.length}<span>{t('kpiLive', lang)}</span></div>
                <div className="metric-lbl">{t('kpiActiveRuns', lang)}</div>
              </div>
              <div>
                <div className="metric-val">{state.metrics?.claimsBlocked ?? 0} / {state.metrics?.claimsAutoReleased ?? 0}</div>
                <div className="metric-lbl">{t('kpiBlockedReleased', lang)}</div>
              </div>
            </div>
          </div>
        </section>

        {showControls && (
          <section className="card demo-drawer">
            <div className="control-group">
              <label>{t('tempSimLabel', lang, { temp: tempC })}</label>
              <input type="range" min="-2" max="20" step="1" value={tempC} onChange={e => act(() => api('/api/weather', { tempC: Number(e.target.value) }, token))} />
              <div className="btn-group">
                <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 20 }, token))}>{t('mild20', lang)}</button>
                <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 4 }, token))}>{t('coldWave4', lang)}</button>
                <button className="secondary" onClick={() => act(() => api('/api/weather', { tempC: 0 }, token))}>{t('freeze0', lang)}</button>
                <button className="secondary" onClick={() => act(() => api('/api/weather/live', {}, token))}>{t('liveRanchi', lang)}</button>
              </div>
            </div>
            <div className="control-group">
              <label>{t('expiryWindowLabel', lang, { window: ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)}m` : `${Math.round(ttlMs / 1000)}s` })}</label>
              <div className="btn-group">
                <button className={ttlMs === 900000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }, token))}>{t('win15m', lang)}</button>
                <button className={ttlMs === 30000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }, token))}>{t('win30s', lang)}</button>
                <button className={ttlMs === 10000 ? 'dark' : 'secondary'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }, token))}>{t('win10s', lang)}</button>
                <button className="ghost" onClick={() => act(() => api('/api/reset', {}, token))}>{t('resetDemo', lang)}</button>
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
                <h2>{t('yourActiveDelivery', lang)}</h2>
                <div className="stack">{myActiveRuns.map(renderLiveRun)}</div>
              </section>
            )}

            <VolunteerMap
              needs={sortedNeeds}
              stock={state.stock}
              matchMap={matchMap}
              selectedHubs={selectedHubs}
              lang={lang}
            />

            <section className="open-requests-section">
              <div className="section-head">
                <h2 style={{ margin: 0 }}>{t('openShelterRequests', lang)}</h2>
                <div className="btn-group">
                  <span className="muted">{t('capacityLabel', lang)}</span>
                  {[
                    { label: t('capAny', lang), cap: null },
                    { label: t('capScooter', lang), cap: 10 },
                    { label: t('capCar', lang), cap: 35 },
                    { label: t('capVan', lang), cap: 100 },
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
                  const itemLabel = tEnum('item', n.item, lang).toLowerCase();

                  return (
                    <article key={n.id} className="card need-card">
                      <div className="row need-head">
                        <h3>{n.shelter}</h3>
                        <span className={`tag ${n.urgency === 'high' ? 'high' : ''}`}>{tEnum('urgency', n.urgency, lang)}</span>
                      </div>
                      <p className="muted">
                        {t('ofDelivered', lang, { delivered: n.qtyDelivered, needed: n.qtyNeeded, item: itemLabel })} · {n.location}
                        {inFlight > 0 ? ` · ${t('inTransitCount', lang, { n: inFlight })}` : ''}
                      </p>
                      <div className="dual-meter" title={`${delivPct}% / ${transitPct}%`}>
                        <div className="m-deliv" style={{ width: `${delivPct}%` }} />
                        <div className="m-transit" style={{ width: `${transitPct}%` }} />
                      </div>
                      <div className="need-meta-row">
                        <span className="muted">{t('priorityLabel', lang)} <b>{m?.priority ?? '—'}</b></span>
                        <div className="btn-group">
                          <span className="tag">{tEnum('warmth', n.minWarmth || m?.requiredWarmth || 'medium', lang)} · {tEnum('size', n.size || 'any', lang)}</span>
                          {m?.coldBoost > 0 && <span className="tag cold">{t('coldWaveBoost', lang, { boost: m.coldBoost })}</span>}
                        </div>
                      </div>
                      {n.forecast && (
                        <p className="muted">
                          {t('forecastLine', lang, { min: n.forecast.minTemp24hC, wind: n.forecast.windKmh })}
                        </p>
                      )}
                      {matchedStock && (
                        <p className="muted need-best-match">
                          {t('bestMatchLabel', lang)}: <b>{matchedStock.point}</b>
                          {chosenCandidate?.distanceKm != null ? (
                            <> · <span className="nowrap">{chosenCandidate.distanceKm}&nbsp;km</span> · <span className="nowrap">~{chosenCandidate.etaMin}&nbsp;{t('minUnit', lang)}</span></>
                          ) : null}
                          {' · '}{tEnum('warmth', matchedStock.warmth || 'medium', lang)} · {tEnum('size', matchedStock.size || 'std', lang)} ({t('availShort', lang, { n: matchedStock.qtyAvailable })})
                          {chosenCandidate?.warmthFit === 'underweight' && <span className="tag ai-warn" style={{ marginLeft: 6 }}>{t('underInsulated', lang)}</span>}
                        </p>
                      )}
                      {candidates.length > 1 && (
                        <select
                          className="hub-select"
                          value={matchedStock?.id || ''}
                          onChange={e => setSelectedHubs(prev => ({ ...prev, [n.id]: e.target.value }))}
                        >
                          {candidates.map(c => (
                            <option key={c.stock.id} value={c.stock.id}>
                              {c.stock.point}{c.distanceKm != null ? ` · ${c.distanceKm} km · ~${c.etaMin} ${t('minUnit', lang)}` : ''} ({tEnum('warmth', c.stock.warmth || 'medium', lang)} · {tEnum('size', c.stock.size || 'std', lang)} · {t('availShort', lang, { n: c.stock.qtyAvailable })})
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="need-card-footer">
                        <RouteMap
                          lang={lang}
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
                                {t('btnClaim', lang)} · {currentQty}/{remaining}
                              </button>
                            </div>
                            {vehicleCap && Number(currentQty) > vehicleCap && (
                              <p className="muted" style={{ color: 'var(--coral)', marginTop: 4 }}>
                                {t('exceedsCapacity', lang, { cap: vehicleCap })}
                              </p>
                            )}
                          </>
                        )}
                        {n.status === 'open' && remaining === 0 && <p className="muted" style={{ marginTop: 10 }}>{t('allClaimedEnRoute', lang)}</p>}
                        {n.status === 'open' && remaining > 0 && maxClaimable === 0 && (
                          <p className="muted" style={{ marginTop: 10 }}>
                            {t('waitingCompatibleStock', lang, {
                              warmth: tEnum('warmth', n.minWarmth || 'medium', lang),
                              size: tEnum('size', n.size || 'any', lang),
                              item: itemLabel,
                            })}
                          </p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').length > 0 && (
              <section>
                <h2>{t('completedExpiredRuns', lang)}</h2>
                <div className="stack">{state.runs.filter(r => r.status === 'delivered' || r.status === 'expired').map(renderLiveRun)}</div>
              </section>
            )}
          </>
        )}

        {tab === 'workspace' && user.role === 'shelter' && (
          <>
            <section>
              <h2>{t('incomingDeliveriesTitle', lang)}</h2>
              <div className="stack">
                {myShelterNeeds.map(n => {
                  const incoming = state.runs.filter(r => r.needId === n.id);
                  const itemLabel = tEnum('item', n.item, lang).toLowerCase();
                  return (
                    <article key={n.id} className="card">
                      <div className="row">
                        <h3>{n.shelter}</h3>
                        <span className="tag">{n.qtyDelivered} / {n.qtyNeeded} {itemLabel}</span>
                      </div>
                      <div className={`seg-meter ${n.status === 'fulfilled' ? 'done' : ''}`}>
                        <div style={{ width: `${pct(n.qtyDelivered, n.qtyNeeded)}%` }} />
                      </div>
                      {incoming.length === 0 && <p className="muted">{t('noVolunteerYet', lang)}</p>}
                      {incoming.map(r => (
                        <div key={r.id}>
                          {(r.status === 'claimed' || r.status === 'picked_up') && r.otp ? (
                            <>
                              <div className="pine-ticket">
                                <div>
                                  <div className="sub">{tEnum('status', r.status, lang)} {r.status === 'claimed' && r.expiresAt ? `· ${t('expiresIn', lang, { time: formatCountdown(r.expiresAt, now) })}` : ''}</div>
                                  <strong>{r.volunteer} · {r.qty} {itemLabel}</strong>
                                </div>
                                <div className="ticket-otp">
                                  <span>{t('giveVolunteerOtp', lang)}</span>
                                  <code>{r.otp}</code>
                                </div>
                              </div>
                              {renderProofBlock(r, lang)}
                            </>
                          ) : (
                            <div className="feed-row">
                              <span><b>{r.volunteer}</b> · {r.qty} {itemLabel} <span className={`tag ${r.status}`}>{tEnum('status', r.status, lang)}</span></span>
                              {renderProofBlock(r, lang)}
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
              <h3 style={{ marginBottom: 10 }}>{t('postNewNeedTitle', lang)}</h3>
              <form className="form-stack" onSubmit={submitNeed}>
                <div className="inline-form">
                  <input placeholder={user.orgName || t('shelterName', lang)} value={needForm.shelter} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
                  <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value, size: e.target.value === 'blankets' ? 'single' : 'adult' })}>
                    <option value="blankets">{t('item.blankets', lang)}</option>
                    <option value="jackets">{t('item.jackets', lang)}</option>
                    <option value="sweaters">{t('item.sweaters', lang)}</option>
                  </select>
                  <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}>
                    <option value="high">{t('urgencyOptHigh', lang)}</option>
                    <option value="medium">{t('urgencyOptMedium', lang)}</option>
                    <option value="low">{t('urgencyOptLow', lang)}</option>
                  </select>
                  <select value={needForm.minWarmth} onChange={e => setNeedForm({ ...needForm, minWarmth: e.target.value })}>
                    <option value="heavy">{t('warmthOptHeavy', lang)}</option>
                    <option value="medium">{t('warmthOptMedium', lang)}</option>
                    <option value="light">{t('warmthOptLight', lang)}</option>
                  </select>
                  <select value={needForm.size} onChange={e => setNeedForm({ ...needForm, size: e.target.value })}>
                    <option value="any">{t('sizeOptAny', lang)}</option>
                    {needForm.item === 'blankets' ? (
                      <>
                        <option value="single">{t('sizeOptSingle', lang)}</option>
                        <option value="double">{t('sizeOptDouble', lang)}</option>
                        <option value="kids">{t('sizeOptKidsBlanket', lang)}</option>
                      </>
                    ) : (
                      <>
                        <option value="adult">{t('sizeOptAdult', lang)}</option>
                        <option value="kids">{t('sizeOptKids', lang)}</option>
                      </>
                    )}
                  </select>
                  <input type="number" min="1" required placeholder={t('qtyPlaceholder', lang)} value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
                </div>
                <MapLocationPicker
                  lang={lang}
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
                    {formState.need === 'saving' ? t('btnAddingNeed', lang) : formState.need === 'saved' ? t('btnNeedAdded', lang) : t('btnAddNeed', lang)}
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
              <h2>{t('hubInventory', lang)}</h2>
              <div className="grid">
                {myHubStock.map(s => (
                  <article key={s.id} className="card">
                    <div className="row">
                      <h3>{s.point}</h3>
                      <span className="tag">{tEnum('warmth', s.warmth || 'medium', lang)} · {tEnum('size', s.size || 'std', lang)}</span>
                    </div>
                    <p className="muted">{t('availReservedLine', lang, { avail: s.qtyAvailable, item: tEnum('item', s.item, lang).toLowerCase(), reserved: s.qtyReserved })} · {s.location}</p>
                    {s.spec && <p className="muted">{s.spec}</p>}
                    <div className="seg-meter">
                      <div style={{ width: `${pct(s.qtyReserved, s.qtyAvailable + s.qtyReserved)}%` }} />
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section>
              <h2>{t('scheduledPickups', lang)}</h2>
              {state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).length === 0
                ? <p className="muted">{t('noPickupsScheduled', lang)}</p>
                : <div className="stack">{state.runs.filter(r => myHubStock.some(s => s.id === r.stockId)).map(renderLiveRun)}</div>}
            </section>

            <section className="card" style={{ marginTop: 18 }}>
              <div className="row" style={{ marginBottom: 10 }}>
                <div>
                  <h3>{t('addDonatedStock', lang)}</h3>
                  <p className="muted">{t('aiScanHint', lang)}</p>
                </div>
                <CameraButton
                  lang={lang}
                  cameraLabel={aiScan.loading ? t('scanning', lang) : t('cameraScan', lang)}
                  uploadLabel={aiScan.loading ? t('scanning', lang) : t('uploadImage', lang)}
                  disabled={aiScan.loading}
                  onCapture={scanDonationPhoto}
                />
              </div>

              {aiScan.suggestion && (
                <div className="ai-suggest-box">
                  <div>
                    <b>{t('aiSuggestionTitle', lang)}</b> {tEnum('item', aiScan.suggestion.item, lang)} · {t('aiWarmthWord', lang, { warmth: tEnum('warmth', aiScan.suggestion.warmth, lang) })} · {tEnum('size', aiScan.suggestion.size, lang)}
                    <div className="muted">{aiScan.suggestion.reason}</div>
                  </div>
                  <button type="button" className="ghost" onClick={() => setAiScan({ loading: false, suggestion: null, labels: [], error: '' })}>{t('dismiss', lang)}</button>
                </div>
              )}
              {aiScan.error && <p className="muted" style={{ color: 'var(--warn)', marginBottom: 8 }}>{aiScan.error}</p>}

              <form className="form-stack" onSubmit={submitStock}>
                <div className="inline-form">
                  <input placeholder={user.orgName || t('hubName', lang)} value={stockForm.point} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
                  <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value, size: e.target.value === 'blankets' ? 'single' : 'adult' })}>
                    <option value="blankets">{t('item.blankets', lang)}</option>
                    <option value="jackets">{t('item.jackets', lang)}</option>
                    <option value="sweaters">{t('item.sweaters', lang)}</option>
                  </select>
                  <select value={stockForm.warmth} onChange={e => setStockForm({ ...stockForm, warmth: e.target.value })}>
                    <option value="heavy">{t('warmthOptHeavy', lang)}</option>
                    <option value="medium">{t('warmth.medium', lang)}</option>
                    <option value="light">{t('warmthOptLight', lang)}</option>
                  </select>
                  <select value={stockForm.size} onChange={e => setStockForm({ ...stockForm, size: e.target.value })}>
                    {stockForm.item === 'blankets' ? (
                      <>
                        <option value="single">{t('sizeOptSingle', lang)}</option>
                        <option value="double">{t('sizeOptDouble', lang)}</option>
                        <option value="kids">{t('sizeOptKidsBlanket', lang)}</option>
                      </>
                    ) : (
                      <>
                        <option value="adult">{t('sizeOptAdult', lang)}</option>
                        <option value="kids">{t('sizeOptKids', lang)}</option>
                      </>
                    )}
                  </select>
                  <input placeholder={t('specPlaceholder', lang)} value={stockForm.spec} onChange={e => setStockForm({ ...stockForm, spec: e.target.value })} />
                  <input type="number" min="1" required placeholder={t('qtyPlaceholder', lang)} value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
                </div>
                <MapLocationPicker
                  lang={lang}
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
                    {formState.stock === 'saving' ? t('btnAddingStock', lang) : formState.stock === 'saved' ? t('btnStockAdded', lang) : t('btnAddStock', lang)}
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
              <h3 style={{ marginBottom: 10 }}>{t('liveActivity', lang)}</h3>
              {(!state.events || state.events.length === 0) && (
                <p className="muted">{t('liveActivityEmpty', lang)}</p>
              )}
              {(state.events || []).map(ev => (
                <div key={ev.id} className="feed-row">
                  <span><span className={`tag ${ev.type}`}>{tEnum('event', ev.type, lang)}</span> {ev.text}</span>
                  <span className="muted mono">{new Date(ev.at).toLocaleTimeString()}</span>
                </div>
              ))}
            </section>
            <section className="card lb-card">
              {(() => {
                const map = {};
                for (const r of state.runs) {
                  if (r.status !== 'delivered') continue;
                  if (!map[r.volunteer]) map[r.volunteer] = { name: r.volunteer, qty: 0, runs: 0 };
                  map[r.volunteer].qty += r.qty;
                  map[r.volunteer].runs += 1;
                }
                const leaders = Object.values(map).sort((a, b) => (b.qty - a.qty) || (b.runs - a.runs));
                const maxQty = leaders[0]?.qty || 1;
                return (
                  <>
                    <div className="row" style={{ marginBottom: 14 }}>
                      <h3 style={{ margin: 0 }}>{t('volunteerLeaderboard', lang)}</h3>
                      {leaders.length > 0 && (
                        <span className="tag ai-verified">{t('leaderboardVolunteers', lang, { n: leaders.length })}</span>
                      )}
                    </div>
                    {leaders.length === 0 ? (
                      <div className="lb-empty">
                        <div className="lb-trophy" aria-hidden="true">🏆</div>
                        <p className="muted">{t('leaderboardEmpty', lang)}</p>
                      </div>
                    ) : (
                      <div className="lb-list">
                        {leaders.map((v, idx) => {
                          const rank = idx + 1;
                          const tier = rank === 1 ? 'gold' : rank === 2 ? 'silver' : rank === 3 ? 'bronze' : 'base';
                          return (
                            <div key={v.name} className={`lb-row ${tier}`}>
                              <div className={`lb-rank ${tier}`}>{rank}</div>
                              <span className={`avatar lb-avatar ${tier}`}>{v.name.slice(0, 1).toUpperCase()}</span>
                              <div className="lb-meta">
                                <div className="row" style={{ gap: 8 }}>
                                  <strong className="lb-name">{v.name}</strong>
                                  <span className="lb-qty mono">{t('deliveredCount', lang, { qty: v.qty })}</span>
                                </div>
                                <div className="lb-bar">
                                  <div className={`lb-bar-fill ${tier}`} style={{ width: `${pct(v.qty, maxQty)}%` }} />
                                </div>
                                <div className="muted" style={{ fontSize: 11 }}>{t('runsCompleted', lang, { n: v.runs })}</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </section>
          </div>
        )}

        {tab === 'all' && (
          <>
            <section><h2>{t('allShelterRequests', lang)}</h2><div className="grid">
              {sortedNeeds.map(n => (
                <article key={n.id} className="card">
                  <div className="row"><h3>{n.shelter}</h3><span className="tag">{tEnum('status', n.status, lang)}</span></div>
                  <p className="muted">{n.qtyDelivered} / {n.qtyNeeded} {tEnum('item', n.item, lang).toLowerCase()} · {tEnum('urgency', n.urgency, lang)} · {n.location}</p>
                  <div className={`seg-meter ${n.status === 'fulfilled' ? 'done' : ''}`}><div style={{ width: `${pct(n.qtyDelivered, n.qtyNeeded)}%` }} /></div>
                </article>
              ))}
            </div></section>
            <section><h2>{t('allCollectionHubs', lang)}</h2><div className="grid">
              {state.stock.map(s => (
                <article key={s.id} className="card">
                  <h3>{s.point}</h3>
                  <p className="muted">{t('availReservedLine', lang, { avail: s.qtyAvailable, item: tEnum('item', s.item, lang).toLowerCase(), reserved: s.qtyReserved })} · {s.location}</p>
                </article>
              ))}
            </div></section>
            <section><h2>{t('allRuns', lang)}</h2>
              {state.runs.length === 0 ? <p className="muted">{t('noRunsYet', lang)}</p> : <div className="stack">{state.runs.map(renderLiveRun)}</div>}
            </section>
          </>
        )}
      </main>

      <nav className="mobile-dock" aria-label="Mobile navigation">
        <button className={`dock-btn ${tab === 'workspace' ? 'active' : ''}`} onClick={() => setTab('workspace')}>
          <Icon name="desk" size={16} />
          <span>{t('navDesk', lang)}</span>
        </button>
        <button className={`dock-btn ${tab === 'feed' ? 'active' : ''}`} onClick={() => setTab('feed')}>
          <Icon name="feed" size={16} />
          <span>{t('navActivity', lang)}</span>
        </button>
        <button className={`dock-btn ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>
          <Icon name="network" size={16} />
          <span>{t('navNetwork', lang)}</span>
        </button>
        <button className={`dock-btn ${showControls ? 'active' : ''}`} onClick={() => setShowControls(s => !s)}>
          <Icon name="sliders" size={16} />
          <span>{t('navDemo', lang)}</span>
        </button>
      </nav>

      <ImpactShareModal
        open={showImpact}
        onClose={() => setShowImpact(false)}
        state={state}
        lang={lang}
      />
    </div>
  );
}

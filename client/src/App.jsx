import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const api = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });

const formatCountdown = (expiresAt, now) => {
  if (!expiresAt) return '';
  const sec = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  if (sec >= 60) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${sec}s`;
};

export default function App() {
  const [matchMap, setMatchMap] = useState({});
  const [state, setState] = useState({ needs: [], stock: [], runs: [], weather: { tempC: 12, city: 'Ranchi', coldWaveThresholdC: 8 }, claimTtlMs: 900000 });
  const [msg, setMsg] = useState('');
  const [role, setRole] = useState('volunteer');
  const [volunteer, setVolunteer] = useState('Vivek');
  const [otpInputs, setOtpInputs] = useState({});
  const [now, setNow] = useState(Date.now());
  const [needForm, setNeedForm] = useState({ shelter: '', item: 'blankets', qtyNeeded: 20, urgency: 'high', location: '' });
  const [stockForm, setStockForm] = useState({ point: '', item: 'blankets', qtyAvailable: 20, location: '' });

  useEffect(() => {
    const s = io();
    s.on('state', st => {
      setState(st);
      fetch('/api/matches').then(r => r.json()).then(m => setMatchMap(Object.fromEntries(m.map(x => [x.needId, x])))).catch(() => {});
    });
    return () => s.close();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const uploadProof = (run, file) => { if (!file) return; const r = new FileReader(); r.onload = () => act(() => api(`/api/runs/${run.id}/proof`, { image: r.result })); r.readAsDataURL(file); };
  const act = async fn => { try { await fn(); setMsg(''); } catch (e) { setMsg(e.message); } };

  const claim = need => {
    const stock = matchMap[need.id]?.match?.stock || state.stock.find(s => s.item === need.item && s.qtyAvailable > 0);
    if (!stock) return setMsg(`No ${need.item} in stock`);
    const inFlight = state.runs.filter(r => r.needId === need.id && (r.status === 'claimed' || r.status === 'picked_up')).reduce((a, r) => a + r.qty, 0);
    const remaining = Math.max(0, need.qtyNeeded - need.qtyDelivered - inFlight);
    const qty = Math.min(remaining, stock.qtyAvailable);
    if (qty <= 0) return setMsg('Need is already fully covered');
    act(() => api('/api/runs/claim', { needId: need.id, stockId: stock.id, qty, volunteer }));
  };

  const deliverWithOtp = run => {
    const otp = (otpInputs[run.id] || '').trim();
    act(async () => {
      await api(`/api/runs/${run.id}/advance`, { to: 'delivered', otp });
      setOtpInputs(prev => ({ ...prev, [run.id]: '' }));
    });
  };

  const tempC = state.weather?.tempC ?? 12;
  const coldWave = tempC <= (state.weather?.coldWaveThresholdC ?? 8);
  const ttlMs = state.claimTtlMs ?? 900000;

  return (
    <main>
      <header>
        <div className="row">
          <div>
            <h1>🧣 Blanket Run</h1>
            <p>Donated winter clothing, delivered where it's needed — with claim-lock, shelter OTP, cold-wave priority & auto-expiry.</p>
          </div>
          <div className="role-switch" role="group" aria-label="Role view">
            <button className={role === 'volunteer' ? 'active' : 'ghost'} onClick={() => setRole('volunteer')}>Volunteer View</button>
            <button className={role === 'shelter' ? 'active' : 'ghost'} onClick={() => setRole('shelter')}>Shelter View (OTPs)</button>
          </div>
        </div>
        <div className="row controls-inline">
          <label>Volunteer <input value={volunteer} onChange={e => setVolunteer(e.target.value)} /></label>
          <button onClick={() => act(() => api('/api/reset'))}>Reset demo</button>
        </div>
      </header>

      <section className={`panel ${coldWave ? 'cold-alert' : ''}`}>
        <div className="control-block">
          <strong>🌡️ {state.weather?.city || 'Ranchi'} Temp: {tempC}°C</strong>
          {coldWave
            ? <span className="badge cold">🥶 Cold-wave active (≤{state.weather?.coldWaveThresholdC ?? 8}°C) — urgent needs boosted</span>
            : <span className="muted">Normal winter temp (≤8°C triggers cold-wave boost)</span>}
          <div className="row">
            <input type="range" min="-2" max="18" step="1" value={tempC} onChange={e => act(() => api('/api/weather', { tempC: Number(e.target.value) }))} />
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 12 }))}>12°C Normal</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 4 }))}>4°C Cold Wave</button>
            <button className="ghost" onClick={() => act(() => api('/api/weather', { tempC: 0 }))}>0°C Freeze</button>
          </div>
        </div>
        <div className="control-block">
          <strong>⏱️ Claim pickup window: {ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)} min` : `${Math.round(ttlMs / 1000)}s (demo)`}</strong>
          <span className="muted">Unpicked claims auto-release stock back to pool</span>
          <div className="row">
            <button className={ttlMs === 900000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 900000 }))}>15 min</button>
            <button className={ttlMs === 30000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 30000 }))}>30s (demo)</button>
            <button className={ttlMs === 10000 ? 'active' : 'ghost'} onClick={() => act(() => api('/api/settings/ttl', { ttlMs: 10000 }))}>10s (fast)</button>
          </div>
        </div>
      </section>

      {msg && <p className="error">{msg}</p>}

      <section className="stats">
        <article><h3>{state.needs.reduce((a, n) => a + n.qtyDelivered, 0)}</h3><p>items delivered</p></article>
        <article><h3>{state.stock.reduce((a, s) => a + s.qtyAvailable, 0)}</h3><p>items in stock</p></article>
        <article><h3>{state.runs.filter(r => r.status === 'claimed' || r.status === 'picked_up').length}</h3><p>active runs</p></article>
      </section>

      <section><h2>Add shelter need</h2><form onSubmit={e => { e.preventDefault(); act(() => api('/api/needs', needForm)); }}>
        <input placeholder="Shelter name" required value={needForm.shelter} onChange={e => setNeedForm({ ...needForm, shelter: e.target.value })} />
        <select value={needForm.item} onChange={e => setNeedForm({ ...needForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
        <select value={needForm.urgency} onChange={e => setNeedForm({ ...needForm, urgency: e.target.value })}><option value="high">high urgency</option><option value="medium">medium urgency</option><option value="low">low urgency</option></select>
        <input type="number" min="1" value={needForm.qtyNeeded} onChange={e => setNeedForm({ ...needForm, qtyNeeded: e.target.value })} />
        <input placeholder="Location" value={needForm.location} onChange={e => setNeedForm({ ...needForm, location: e.target.value })} />
        <button>Add need</button></form></section>

      <section><h2>Add donated stock</h2><form onSubmit={e => { e.preventDefault(); act(() => api('/api/stock', stockForm)); }}>
        <input placeholder="Collection point" required value={stockForm.point} onChange={e => setStockForm({ ...stockForm, point: e.target.value })} />
        <select value={stockForm.item} onChange={e => setStockForm({ ...stockForm, item: e.target.value })}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
        <input type="number" min="1" value={stockForm.qtyAvailable} onChange={e => setStockForm({ ...stockForm, qtyAvailable: e.target.value })} />
        <input placeholder="Location" value={stockForm.location} onChange={e => setStockForm({ ...stockForm, location: e.target.value })} />
        <button>Add stock</button></form></section>

      <section><h2>Shelter needs {role === 'shelter' && <span className="badge otp">Shelter OTP Desk</span>}</h2><div className="grid">
        {[...state.needs].sort((a, b) => (matchMap[b.id]?.priority || 0) - (matchMap[a.id]?.priority || 0)).map(n => {
          const incomingRuns = state.runs.filter(r => r.needId === n.id && (r.status === 'claimed' || r.status === 'picked_up'));
          return <article key={n.id}><h3>{n.shelter}</h3>
            <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} delivered · {n.urgency} urgency · {n.location}</p>
            <progress value={n.qtyDelivered} max={n.qtyNeeded} />
            <p>
              Status: <b>{n.status}</b>{' '}
              {matchMap[n.id] && <span className="badge">Priority {matchMap[n.id].priority}</span>}{' '}
              {matchMap[n.id]?.coldBoost > 0 && <span className="badge cold">❄️ +{matchMap[n.id].coldBoost}</span>}
            </p>
            {matchMap[n.id]?.match && <p>Best match: <b>{matchMap[n.id].match.stock.point}</b> ({matchMap[n.id].match.stock.qtyAvailable} available)</p>}
            {n.status === 'open' && <p>{state.stock.filter(s => s.item === n.item).reduce((a, s) => a + s.qtyAvailable, 0)} {n.item} available nearby</p>}
            {role === 'shelter' && incomingRuns.length > 0 && (
              <div className="otp-box">
                <strong>🔐 Incoming delivery OTPs (share on arrival):</strong>
                {incomingRuns.map(r => <p key={r.id}>{r.volunteer} ({r.qty} {n.item}, {r.status}): <code className="otp-code">{r.otp}</code></p>)}
              </div>
            )}
            {role === 'volunteer' && n.status === 'open' && <button onClick={() => claim(n)}>Claim this run</button>}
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
          return <article key={r.id} className={`run ${r.status === 'expired' ? 'expired' : ''}`}>
            <div>
              <span><b>{r.volunteer}</b>: {r.qty} {need?.item || 'items'} → {need?.shelter || r.needId} · <b className={`status-${r.status}`}>{r.status}</b></span>
              {r.status === 'claimed' && r.expiresAt && <div className="muted">⏳ Auto-releases in {formatCountdown(r.expiresAt, now)} if not picked up</div>}
              {r.status === 'expired' && <div className="muted">No-show timeout — {r.qty} items released back to stock</div>}
              {r.status === 'picked_up' && role === 'volunteer' && <div className="muted">Ask shelter for their 4-digit arrival OTP (or switch to Shelter View above)</div>}
              {r.status === 'picked_up' && role === 'shelter' && <div className="muted">Give volunteer arrival OTP: <code className="otp-code">{r.otp}</code></div>}
            </div>
            <div className="run-actions">
              {r.status === 'claimed' && <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }))}>Picked up</button>}
              {(r.status === 'picked_up' || r.status === 'delivered') && <label className="proof">📷 Delivery photo <input type="file" accept="image/*" onChange={e => uploadProof(r, e.target.files[0])} /></label>}
              {r.proofUrl && <a href={r.proofUrl} target="_blank" rel="noreferrer">View proof ({r.proofStorage})</a>}
              {r.status === 'picked_up' && (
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

      <section><h2>Volunteer leaderboard</h2>
        {Object.entries(state.runs.filter(r => r.status === 'delivered').reduce((a, r) => { a[r.volunteer] = (a[r.volunteer] || 0) + r.qty; return a; }, {})).sort((a, b) => b[1] - a[1]).map(([name, qty]) => <article key={name} className="run"><span>{name}</span><b>{qty} items delivered</b></article>)}
        {state.runs.every(r => r.status !== 'delivered') && <p>Deliver a run to appear here.</p>}
      </section>
      <footer>Built for Winter Hacks · React + Node/Express + Socket.io · deployed on AWS EC2</footer>
    </main>
  );
}

import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const api = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });

export default function App() {
  const [state, setState] = useState({ needs: [], stock: [], runs: [] });
  const [msg, setMsg] = useState('');
  const [volunteer, setVolunteer] = useState('Vivek');
  useEffect(() => { const s = io(); s.on('state', setState); return () => s.close(); }, []);
  const act = async fn => { try { await fn(); setMsg(''); } catch (e) { setMsg(e.message); } };
  const claim = need => {
    const stock = state.stock.find(s => s.item === need.item && s.qtyAvailable > 0);
    if (!stock) return setMsg(`No ${need.item} in stock`);
    const qty = Math.min(need.qtyNeeded - need.qtyDelivered, stock.qtyAvailable);
    act(() => api('/api/runs/claim', { needId: need.id, stockId: stock.id, qty, volunteer }));
  };
  return (
    <main>
      <header><h1>🧣 Blanket Run</h1><p>Donated winter clothing, delivered where it's needed — with stock that can't be double-claimed.</p>
      <label>Volunteer <input value={volunteer} onChange={e => setVolunteer(e.target.value)} /></label>
      <button onClick={() => act(() => api('/api/reset'))}>Reset demo</button></header>
      {msg && <p className="error">{msg}</p>}
      <section><h2>Shelter needs</h2><div className="grid">
        {state.needs.map(n => <article key={n.id}><h3>{n.shelter}</h3>
          <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} delivered · {n.urgency} urgency · {n.location}</p>
          <progress value={n.qtyDelivered} max={n.qtyNeeded} />
          <p>Status: <b>{n.status}</b></p>
          {n.status === 'open' && <button onClick={() => claim(n)}>Claim this run</button>}
        </article>)}
      </div></section>
      <section><h2>Collection point stock (live)</h2><div className="grid">
        {state.stock.map(s => <article key={s.id}><h3>{s.point}</h3>
          <p>{s.qtyAvailable} {s.item} available · {s.qtyReserved} reserved · {s.location}</p></article>)}
      </div></section>
      <section><h2>Runs</h2>
        {state.runs.length === 0 && <p>No runs yet — claim one above.</p>}
        {state.runs.map(r => <article key={r.id} className="run">
          <span>{r.volunteer}: {r.qty} items · <b>{r.status}</b></span>
          {r.status === 'claimed' && <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'picked_up' }))}>Picked up</button>}
          {r.status === 'picked_up' && <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'delivered' }))}>Delivered</button>}
        </article>)}
      </section>
      <footer>Built for Winter Hacks · React + Node/Express + Socket.io · deployed on AWS EC2</footer>
    </main>
  );
}

import React, { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

const api = (path, body) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });

export default function App() {
  const [matchMap, setMatchMap] = useState({});
  const [state, setState] = useState({ needs: [], stock: [], runs: [] });
  const [msg, setMsg] = useState('');
  const [volunteer, setVolunteer] = useState('Vivek');
  const [needForm, setNeedForm] = useState({shelter:'',item:'blankets',qtyNeeded:20,urgency:'high',location:''});
  const [stockForm, setStockForm] = useState({point:'',item:'blankets',qtyAvailable:20,location:''});
  useEffect(() => { const s = io(); s.on('state', st => { setState(st); fetch('/api/matches').then(r=>r.json()).then(m=>setMatchMap(Object.fromEntries(m.map(x=>[x.needId,x])))).catch(()=>{}); }); return () => s.close(); }, []);
  const uploadProof = (run, file) => { if (!file) return; const r = new FileReader(); r.onload = () => act(() => api(`/api/runs/${run.id}/proof`, { image: r.result })); r.readAsDataURL(file); };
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
      <section className="stats">
        <article><h3>{state.needs.reduce((a,n)=>a+n.qtyDelivered,0)}</h3><p>items delivered</p></article>
        <article><h3>{state.stock.reduce((a,s)=>a+s.qtyAvailable,0)}</h3><p>items in stock</p></article>
        <article><h3>{state.runs.filter(r=>r.status!=='delivered').length}</h3><p>active runs</p></article>
      </section>
      <section><h2>Add shelter need</h2><form onSubmit={e=>{e.preventDefault();act(()=>api('/api/needs',needForm));}}>
        <input placeholder="Shelter name" required value={needForm.shelter} onChange={e=>setNeedForm({...needForm,shelter:e.target.value})}/>
        <select value={needForm.item} onChange={e=>setNeedForm({...needForm,item:e.target.value})}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
        <input type="number" min="1" value={needForm.qtyNeeded} onChange={e=>setNeedForm({...needForm,qtyNeeded:e.target.value})}/>
        <input placeholder="Location" value={needForm.location} onChange={e=>setNeedForm({...needForm,location:e.target.value})}/>
        <button>Add need</button></form></section>
      <section><h2>Add donated stock</h2><form onSubmit={e=>{e.preventDefault();act(()=>api('/api/stock',stockForm));}}>
        <input placeholder="Collection point" required value={stockForm.point} onChange={e=>setStockForm({...stockForm,point:e.target.value})}/>
        <select value={stockForm.item} onChange={e=>setStockForm({...stockForm,item:e.target.value})}><option>blankets</option><option>jackets</option><option>sweaters</option></select>
        <input type="number" min="1" value={stockForm.qtyAvailable} onChange={e=>setStockForm({...stockForm,qtyAvailable:e.target.value})}/>
        <input placeholder="Location" value={stockForm.location} onChange={e=>setStockForm({...stockForm,location:e.target.value})}/>
        <button>Add stock</button></form></section>
      <section><h2>Shelter needs</h2><div className="grid">
        {[...state.needs].sort((a,b)=>(matchMap[b.id]?.priority||0)-(matchMap[a.id]?.priority||0)).map(n => <article key={n.id}><h3>{n.shelter}</h3>
          <p>{n.qtyDelivered}/{n.qtyNeeded} {n.item} delivered · {n.urgency} urgency · {n.location}</p>
          <progress value={n.qtyDelivered} max={n.qtyNeeded} />
          <p>Status: <b>{n.status}</b> {matchMap[n.id] && <span className="badge">Priority {matchMap[n.id].priority}</span>}</p>
          {matchMap[n.id]?.match && <p>Best match: <b>{matchMap[n.id].match.stock.point}</b> ({matchMap[n.id].match.stock.qtyAvailable} available)</p>}
          {n.status==='open' && <p>{state.stock.filter(s=>s.item===n.item).reduce((a,s)=>a+s.qtyAvailable,0)} {n.item} available nearby</p>}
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
          {r.status !== 'claimed' && <label className="proof">📷 Delivery photo <input type="file" accept="image/*" onChange={e => uploadProof(r, e.target.files[0])} /></label>}
          {r.proofUrl && <a href={r.proofUrl} target="_blank" rel="noreferrer">View proof ({r.proofStorage})</a>}
          {r.status === 'picked_up' && <button onClick={() => act(() => api(`/api/runs/${r.id}/advance`, { to: 'delivered' }))}>Delivered</button>}
        </article>)}
      </section>
      <section><h2>Volunteer leaderboard</h2>
        {Object.entries(state.runs.filter(r=>r.status==='delivered').reduce((a,r)=>{a[r.volunteer]=(a[r.volunteer]||0)+r.qty;return a;},{})).sort((a,b)=>b[1]-a[1]).map(([name,qty])=><article key={name} className="run"><span>{name}</span><b>{qty} items delivered</b></article>)}
        {state.runs.every(r=>r.status!=='delivered') && <p>Deliver a run to appear here.</p>}
      </section>
      <footer>Built for Winter Hacks · React + Node/Express + Socket.io · deployed on AWS EC2</footer>
    </main>
  );
}

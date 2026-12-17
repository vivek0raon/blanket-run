import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { seed, claimRun, advanceRun, matches } from './store.js';

const app = express();
app.use(cors()); app.use(express.json());
const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });
let state = seed();
const emit = () => io.emit('state', state);

app.get('/api/health', (_, res) => res.json({ ok: true, service: 'blanket-run' }));
app.get('/api/matches', (_, res) => res.json(matches(state)));
app.get('/api/state', (_, res) => res.json(state));
app.post('/api/reset', (_, res) => { state = seed(); emit(); res.json(state); });
app.post('/api/needs', (req, res) => {
  const { shelter, item, qtyNeeded, urgency, location } = req.body;
  if (!shelter || !item || !qtyNeeded) return res.status(400).json({ error: 'shelter, item, qtyNeeded required' });
  const need = { id: `need-${Date.now()}`, shelter, item, qtyNeeded: +qtyNeeded, qtyDelivered: 0, urgency: urgency || 'medium', location: location || '', status: 'open' };
  state.needs.unshift(need); emit(); res.status(201).json(need);
});
app.post('/api/stock', (req, res) => {
  const { point, item, qtyAvailable, location } = req.body;
  if (!point || !item || !qtyAvailable) return res.status(400).json({ error: 'point, item, qtyAvailable required' });
  const stock = { id: `stock-${Date.now()}`, point, item, qtyAvailable: +qtyAvailable, qtyReserved: 0, location: location || '' };
  state.stock.unshift(stock); emit(); res.status(201).json(stock);
});
app.post('/api/runs/claim', (req, res) => {
  const out = claimRun(state, { ...req.body, qty: +req.body.qty });
  if (out.error) return res.status(out.status).json(out);
  emit(); res.status(201).json(out.run);
});
app.post('/api/runs/:id/advance', (req, res) => {
  const out = advanceRun(state, req.params.id, req.body.to);
  if (out.error) return res.status(out.status).json(out);
  emit(); res.json(out.run);
});
import { fileURLToPath } from 'url'; import path from 'path';
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
app.use(express.static(dist));
io.on('connection', s => s.emit('state', state));
const port = process.env.PORT || 4000;
http.listen(port, () => console.log(`Blanket Run API on :${port}`));

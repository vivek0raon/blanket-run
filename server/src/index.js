import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { seed, claimRun, advanceRun, matches, expireStaleClaims } from './store.js';

const app = express();
app.use(cors()); app.use(express.json({ limit: '4mb' }));
const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });
let state = seed();
const emit = () => io.emit('state', state);

setInterval(() => {
  if (expireStaleClaims(state)) emit();
}, 1000);

app.get('/api/health', (_, res) => res.json({ ok: true, service: 'blanket-run' }));
app.get('/api/matches', (_, res) => { if (expireStaleClaims(state)) emit(); res.json(matches(state)); });
app.get('/api/state', (_, res) => { if (expireStaleClaims(state)) emit(); res.json(state); });
app.post('/api/reset', (_, res) => { state = seed(); emit(); res.json(state); });
app.post('/api/weather', (req, res) => {
  const tempC = Number(req.body?.tempC);
  if (!Number.isFinite(tempC) || tempC < -30 || tempC > 50) {
    return res.status(400).json({ error: 'tempC must be between -30 and 50' });
  }
  state.weather = { ...state.weather, tempC: Math.round(tempC * 10) / 10 };
  emit();
  res.json(state.weather);
});
app.post('/api/settings/ttl', (req, res) => {
  const ttlMs = Number(req.body?.ttlMs);
  if (!Number.isFinite(ttlMs) || ttlMs < 5000 || ttlMs > 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'ttlMs must be between 5000 and 86400000' });
  }
  state.claimTtlMs = Math.round(ttlMs);
  emit();
  res.json({ claimTtlMs: state.claimTtlMs });
});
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
  if (expireStaleClaims(state)) emit();
  const out = claimRun(state, { ...req.body, qty: +req.body.qty });
  if (out.error) return res.status(out.status).json(out);
  emit(); res.status(201).json(out.run);
});
app.post('/api/runs/:id/advance', (req, res) => {
  if (expireStaleClaims(state)) emit();
  const out = advanceRun(state, req.params.id, req.body.to, { otp: req.body.otp });
  if (out.error) return res.status(out.status).json(out);
  emit(); res.json(out.run);
});
import { fileURLToPath } from 'url'; import path from 'path';
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
app.use(express.static(dist));
app.post('/api/runs/:id/proof', async (req, res) => {
  const run = state.runs.find(r => r.id === req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  const { image } = req.body; // data URL
  const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(image || '');
  if (!m) return res.status(400).json({ error: 'Send a PNG/JPEG/WebP photo' });
  const buf = Buffer.from(m[3], 'base64');
  if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Photo over 3MB' });
  if (process.env.S3_BUCKET) {
    try {
      const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-south-1' });
      const key = `proof/${run.id}-${Date.now()}.${m[2]}`;
      await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: buf, ContentType: m[1] }));
      run.proofUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 });
      run.proofStorage = 'Amazon S3';
    } catch (e) { return res.status(502).json({ error: 'S3 upload failed: ' + e.message }); }
  } else {
    run.proofUrl = image; run.proofStorage = 'local (set S3_BUCKET for S3)';
  }
  emit(); res.json({ proofUrl: run.proofUrl, proofStorage: run.proofStorage });
});
io.on('connection', s => s.emit('state', state));
const port = process.env.PORT || 4000;
http.listen(port, () => console.log(`Blanket Run API on :${port}`));

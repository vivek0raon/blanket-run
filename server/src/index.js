import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import path from 'path';
import { matches } from './store.js';
import { createMemoryRepo, createDynamoRepo } from './dynamo.js';

const app = express();
app.use(cors()); app.use(express.json({ limit: '4mb' }));
const http = createServer(app);
const io = new Server(http, { cors: { origin: '*' } });

const repo = process.env.DYNAMO_TABLE
  ? createDynamoRepo({ tableName: process.env.DYNAMO_TABLE, region: process.env.AWS_REGION || 'us-east-1' })
  : createMemoryRepo();

let state = await repo.init();
const emit = () => io.emit('state', state);
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => res.status(500).json({ error: e.message }));

let sweeping = false;
setInterval(async () => {
  if (sweeping) return;
  const now = Date.now();
  const hasDue = state.runs.some(r => r.status === 'claimed' && r.expiresAt && new Date(r.expiresAt).getTime() <= now);
  if (!hasDue) return;
  sweeping = true;
  try {
    const res = await repo.expireStale(now);
    state = res.state;
    if (res.changed) emit();
  } catch (e) {
    console.error('Expiry sweep error:', e.message);
  } finally {
    sweeping = false;
  }
}, 1000);

app.get('/api/health', (_, res) => res.json({ ok: true, service: 'blanket-run', db: repo.mode }));
app.get('/api/matches', wrap(async (_, res) => {
  const out = await repo.getState();
  state = out.state;
  if (out.changed) emit();
  res.json(matches(state));
}));
app.get('/api/state', wrap(async (_, res) => {
  const out = await repo.getState();
  state = out.state;
  if (out.changed) emit();
  res.json(state);
}));
app.post('/api/reset', wrap(async (_, res) => {
  state = await repo.reset();
  emit();
  res.json(state);
}));
app.post('/api/weather', wrap(async (req, res) => {
  const tempC = Number(req.body?.tempC);
  if (!Number.isFinite(tempC) || tempC < -30 || tempC > 50) {
    return res.status(400).json({ error: 'tempC must be between -30 and 50' });
  }
  state = await repo.setWeather(Math.round(tempC * 10) / 10);
  emit();
  res.json(state.weather);
}));
app.post('/api/settings/ttl', wrap(async (req, res) => {
  const ttlMs = Number(req.body?.ttlMs);
  if (!Number.isFinite(ttlMs) || ttlMs < 5000 || ttlMs > 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'ttlMs must be between 5000 and 86400000' });
  }
  state = await repo.setTtl(Math.round(ttlMs));
  emit();
  res.json({ claimTtlMs: state.claimTtlMs });
}));
app.post('/api/needs', wrap(async (req, res) => {
  const { shelter, item, qtyNeeded, urgency, location } = req.body;
  if (!shelter || !item || !qtyNeeded) return res.status(400).json({ error: 'shelter, item, qtyNeeded required' });
  const out = await repo.addNeed({ shelter, item, qtyNeeded, urgency, location });
  state = out.state;
  emit();
  res.status(201).json(out.need);
}));
app.post('/api/stock', wrap(async (req, res) => {
  const { point, item, qtyAvailable, location } = req.body;
  if (!point || !item || !qtyAvailable) return res.status(400).json({ error: 'point, item, qtyAvailable required' });
  const out = await repo.addStock({ point, item, qtyAvailable, location });
  state = out.state;
  emit();
  res.status(201).json(out.stock);
}));
app.post('/api/runs/claim', wrap(async (req, res) => {
  const out = await repo.claimRun({ ...req.body, qty: +req.body.qty });
  if (out.state) state = out.state;
  if (out.expiredChanged) emit();
  if (out.error) return res.status(out.status).json({ error: out.error, status: out.status });
  emit();
  res.status(201).json(out.run);
}));
app.post('/api/runs/:id/advance', wrap(async (req, res) => {
  const out = await repo.advanceRun(req.params.id, req.body.to, { otp: req.body.otp });
  if (out.state) state = out.state;
  if (out.expiredChanged) emit();
  if (out.error) return res.status(out.status).json({ error: out.error, status: out.status });
  emit();
  res.json(out.run);
}));
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
app.use(express.static(dist));
app.post('/api/runs/:id/proof', wrap(async (req, res) => {
  const { state: latest } = await repo.getState();
  state = latest;
  const run = state.runs.find(r => r.id === req.params.id);
  if (!run) return res.status(404).json({ error: 'Run not found' });
  const { image } = req.body; // data URL
  const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(image || '');
  if (!m) return res.status(400).json({ error: 'Send a PNG/JPEG/WebP photo' });
  const buf = Buffer.from(m[3], 'base64');
  if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Photo over 3MB' });
  let proofUrl, proofStorage;
  if (process.env.S3_BUCKET) {
    try {
      const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
      const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
      const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-south-1' });
      const key = `proof/${run.id}-${Date.now()}.${m[2]}`;
      await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: buf, ContentType: m[1] }));
      proofUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 });
      proofStorage = 'Amazon S3';
    } catch (e) { return res.status(502).json({ error: 'S3 upload failed: ' + e.message }); }
  } else {
    proofUrl = image; proofStorage = 'local (set S3_BUCKET for S3)';
  }
  const saved = await repo.setProof(req.params.id, { proofUrl, proofStorage });
  if (saved.error) return res.status(saved.status).json({ error: saved.error });
  state = saved.state;
  emit();
  res.json({ proofUrl, proofStorage });
}));
io.on('connection', s => s.emit('state', state));
const port = process.env.PORT || 4000;
http.listen(port, () => console.log(`Blanket Run API (${repo.mode}) on :${port}`));

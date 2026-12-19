import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import path from 'path';
import { matches } from './store.js';
import { createMemoryRepo, createDynamoRepo } from './dynamo.js';
import { verifyDeliveryPhotoS3, classifyDonationPhoto } from './rekognition.js';
import { fetchPointForecast } from './weather.js';
import { resolveCoords } from './geo.js';
import {
  attachUser,
  requireAuth,
  requireRole,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  sanitizeUser,
  sanitizeStateForUser,
  VALID_ROLES,
} from './auth.js';

export async function createServerApp({
  repo: customRepo,
  startSweeper = true,
  startWeatherSync = startSweeper,
  weatherIntervalMs = 15 * 60 * 1000,
  weatherInitialDelayMs = 1500,
  uploadProofS3,
  verifyPhoto = verifyDeliveryPhotoS3,
  analyzeDonation = classifyDonationPhoto,
  fetchForecast = fetchPointForecast,
} = {}) {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', attachUser);

  const http = createServer(app);
  const io = new Server(http, { cors: { origin: '*' } });

  let repo = customRepo || (process.env.DYNAMO_TABLE
    ? createDynamoRepo({ tableName: process.env.DYNAMO_TABLE, region: process.env.AWS_REGION || 'us-east-1' })
    : createMemoryRepo());

  let state;
  try {
    state = await repo.init();
  } catch (err) {
    console.error('Primary repo init failed, falling back to memory:', err.message);
    repo = createMemoryRepo();
    state = await repo.init();
  }

  const emit = () => {
    for (const [, s] of io.sockets.sockets) {
      s.emit('state', sanitizeStateForUser(state, s.data.user));
    }
  };
  const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => res.status(500).json({ error: e.message }));
  const stripOtp = run => {
    if (!run) return run;
    const { otp, ...safe } = run;
    return safe;
  };

  let sweeping = false;
  let timer = null;
  if (startSweeper) {
    timer = setInterval(async () => {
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
  }

  let weatherSimulated = false;
  let weatherSyncing = false;
  let weatherInitTimer = null;
  let weatherIntervalTimer = null;

  const refreshLiveWeather = async ({ force = false } = {}) => {
    if (weatherSyncing || (weatherSimulated && !force)) return null;
    weatherSyncing = true;
    try {
      const cityFc = await fetchForecast({ lat: 23.3441, lng: 85.3096 }).catch(() => null);
      if (!cityFc) return null;

      const latestOut = await repo.getState();
      state = latestOut.state;
      const forecastMap = {};
      for (const n of state.needs) {
        if (n.status !== 'open') continue;
        const c = resolveCoords(n.shelter, n.location, n.lat, n.lng);
        if (!c) continue;
        const fc = await fetchForecast({ lat: c.lat, lng: c.lng }).catch(() => null);
        if (fc) forecastMap[n.id] = fc;
      }
      // If user toggled manual simulation while fetch was in flight, don't overwrite it.
      if (weatherSimulated && !force) return null;
      state = await repo.setNeedForecasts(forecastMap, cityFc.currentTempC);
      emit();
      return { ...state.weather, source: 'open-meteo', forecastCount: Object.keys(forecastMap).length };
    } catch (e) {
      console.error('Auto weather sync error:', e.message);
      return null;
    } finally {
      weatherSyncing = false;
    }
  };

  if (startWeatherSync) {
    weatherInitTimer = setTimeout(() => { refreshLiveWeather(); }, weatherInitialDelayMs);
    weatherIntervalTimer = setInterval(() => { refreshLiveWeather(); }, weatherIntervalMs);
  }

  // Auth routes
  app.get('/api/auth/personas', wrap(async (_, res) => {
    res.json(await repo.listPersonas());
  }));

  app.post('/api/auth/demo', wrap(async (req, res) => {
    const user = await repo.findUserById(req.body?.personaId);
    if (!user) return res.status(404).json({ error: 'Demo persona not found' });
    const pub = sanitizeUser(user);
    res.json({ token: signToken(pub), user: pub });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const user = await repo.findUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const pub = sanitizeUser(user);
    res.json({ token: signToken(pub), user: pub });
  }));

  app.post('/api/auth/register', wrap(async (req, res) => {
    const { name, email, password, role, orgName, location } = req.body || {};
    if (!name || !email || !password || String(password).length < 4) {
      return res.status(400).json({ error: 'Name, email, and password (4+ chars) required' });
    }
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Role must be volunteer, shelter, or hub' });
    }
    const cleanOrg = String(orgName || '').trim();
    if ((role === 'shelter' || role === 'hub') && !cleanOrg) {
      return res.status(400).json({ error: `${role === 'shelter' ? 'Shelter' : 'Collection hub'} name is required` });
    }
    const user = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      role,
      orgName: cleanOrg,
      location: String(location || '').trim(),
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    const out = await repo.createUser(user);
    if (out.error) return res.status(out.status).json({ error: out.error });
    res.status(201).json({ token: signToken(out.user), user: out.user });
  }));

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Core routes (existing shapes preserved; OTP stripped unless matching shelter)
  app.get('/api/health', (_, res) => res.json({ ok: true, service: 'blanket-run', db: repo.mode }));
  app.get('/api/matches', wrap(async (_, res) => {
    const out = await repo.getState();
    state = out.state;
    if (out.changed) emit();
    res.json(matches(state));
  }));
  app.get('/api/state', wrap(async (req, res) => {
    const out = await repo.getState();
    state = out.state;
    if (out.changed) emit();
    res.json(sanitizeStateForUser(state, req.user));
  }));
  app.post('/api/reset', requireAuth, wrap(async (req, res) => {
    const scope = ['runs', 'needs', 'stock', 'all'].includes(req.body?.scope) ? req.body.scope : 'all';
    if (scope === 'all') weatherSimulated = false;
    state = await repo.reset(scope);
    emit();
    res.json(sanitizeStateForUser(state, req.user));
  }));
  app.post('/api/weather', requireAuth, wrap(async (req, res) => {
    const tempC = Number(req.body?.tempC);
    if (!Number.isFinite(tempC) || tempC < -30 || tempC > 50) {
      return res.status(400).json({ error: 'tempC must be between -30 and 50' });
    }
    const needId = req.body?.needId ? String(req.body.needId) : null;
    if (!needId) weatherSimulated = true;
    const out = await repo.setWeather(Math.round(tempC * 10) / 10, needId);
    if (out?.error) return res.status(out.status || 400).json({ error: out.error });
    state = out;
    emit();
    res.json(state.weather);
  }));
  app.post('/api/weather/live', requireAuth, wrap(async (_req, res) => {
    weatherSimulated = false;
    const result = await refreshLiveWeather({ force: true });
    if (!result) return res.status(502).json({ error: 'Live weather fetch failed' });
    res.json(result);
  }));
  app.post('/api/settings/ttl', requireAuth, wrap(async (req, res) => {
    const ttlMs = Number(req.body?.ttlMs);
    if (!Number.isFinite(ttlMs) || ttlMs < 5000 || ttlMs > 24 * 60 * 60 * 1000) {
      return res.status(400).json({ error: 'ttlMs must be between 5000 and 86400000' });
    }
    state = await repo.setTtl(Math.round(ttlMs));
    emit();
    res.json({ claimTtlMs: state.claimTtlMs });
  }));
  app.post('/api/needs', requireAuth, requireRole('shelter'), wrap(async (req, res) => {
    const shelter = req.user.orgName || req.body.shelter;
    const { item, qtyNeeded, urgency, minWarmth, size, lat, lng } = req.body;
    const location = req.body.location || req.user.location || '';
    if (!shelter || !item || !qtyNeeded || +qtyNeeded <= 0) {
      return res.status(400).json({ error: 'shelter, item, and positive qtyNeeded required' });
    }
    const coords = resolveCoords(shelter, location, lat, lng);
    const forecast = coords
      ? await fetchForecast({ lat: coords.lat, lng: coords.lng }).catch(() => null)
      : null;
    const out = await repo.addNeed({
      shelter,
      item,
      qtyNeeded,
      urgency,
      minWarmth,
      size,
      location,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      forecast,
    });
    state = out.state;
    emit();
    res.status(201).json(out.need);
  }));
  app.post('/api/stock', requireAuth, requireRole('hub'), wrap(async (req, res) => {
    const point = req.user.orgName || req.body.point;
    const { item, qtyAvailable, warmth, size, spec, lat, lng } = req.body;
    const location = req.body.location || req.user.location || '';
    if (!point || !item || !qtyAvailable || +qtyAvailable <= 0) {
      return res.status(400).json({ error: 'point, item, and positive qtyAvailable required' });
    }
    const out = await repo.addStock({ point, item, qtyAvailable, warmth, size, spec, location, lat, lng });
    state = out.state;
    emit();
    res.status(201).json(out.stock);
  }));
  app.post('/api/stock/analyze', requireAuth, requireRole('hub', 'volunteer'), wrap(async (req, res) => {
    const { image } = req.body || {};
    const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(image || '');
    if (!m) return res.status(400).json({ error: 'Send a PNG/JPEG/WebP photo' });
    const buf = Buffer.from(m[3], 'base64');
    if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Photo over 3MB' });
    const out = await analyzeDonation({ buf, region: process.env.AWS_REGION || 'us-east-1' });
    res.json(out);
  }));
  app.post('/api/runs/claim', requireAuth, requireRole('volunteer'), wrap(async (req, res) => {
    const out = await repo.claimRun({
      ...req.body,
      qty: +req.body.qty,
      volunteer: req.user.name,
      volunteerId: req.user.id,
    });
    if (out.state) state = out.state;
    if (out.expiredChanged || out.status === 400 || out.status === 409) emit();
    if (out.error) return res.status(out.status).json({ error: out.error, status: out.status });
    emit();
    res.status(201).json(stripOtp(out.run));
  }));
  app.post('/api/runs/:id/advance', requireAuth, requireRole('volunteer'), wrap(async (req, res) => {
    const existing = state.runs.find(r => r.id === req.params.id);
    if (existing?.volunteerId && existing.volunteerId !== req.user.id) {
      return res.status(403).json({ error: 'Only the volunteer who claimed this run can update it' });
    }
    const out = await repo.advanceRun(req.params.id, req.body.to, { otp: req.body.otp });
    if (out.state) state = out.state;
    if (out.expiredChanged) emit();
    if (out.error) return res.status(out.status).json({ error: out.error, status: out.status });
    emit();
    res.json(stripOtp(out.run));
  }));

  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  app.use(express.static(dist));

  app.post('/api/runs/:id/proof', requireAuth, requireRole('volunteer', 'shelter'), wrap(async (req, res) => {
    const { state: latest } = await repo.getState();
    state = latest;
    const run = state.runs.find(r => r.id === req.params.id);
    if (!run) return res.status(404).json({ error: 'Run not found' });
    const { image } = req.body;
    const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(image || '');
    if (!m) return res.status(400).json({ error: 'Send a PNG/JPEG/WebP photo' });
    const buf = Buffer.from(m[3], 'base64');
    if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Photo over 3MB' });
    let proofUrl, proofStorage;
    let proofLabels = [];
    let proofVerified = null;
    if (uploadProofS3) {
      try {
        const uploaded = await uploadProofS3({ run, buf, mime: m[1], ext: m[2] });
        proofUrl = uploaded.proofUrl;
        proofStorage = uploaded.proofStorage || 'Amazon S3';
        const ai = await verifyPhoto({ bucket: uploaded.bucket, key: uploaded.key, region: process.env.AWS_REGION || 'us-east-1' });
        proofLabels = ai.proofLabels || [];
        proofVerified = ai.proofVerified ?? null;
      } catch (e) { return res.status(502).json({ error: 'S3 upload failed: ' + e.message }); }
    } else if (process.env.S3_BUCKET) {
      try {
        const { S3Client, PutObjectCommand, GetObjectCommand } = await import('@aws-sdk/client-s3');
        const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
        const region = process.env.AWS_REGION || 'us-east-1';
        const s3 = new S3Client({ region });
        const key = `proof/${run.id}-${Date.now()}.${m[2]}`;
        await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: buf, ContentType: m[1] }));
        proofUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }), { expiresIn: 7 * 24 * 3600 });
        proofStorage = 'Amazon S3';
        const ai = await verifyPhoto({ bucket: process.env.S3_BUCKET, key, region });
        proofLabels = ai.proofLabels || [];
        proofVerified = ai.proofVerified ?? null;
      } catch (e) { return res.status(502).json({ error: 'S3 upload failed: ' + e.message }); }
    } else {
      proofUrl = image; proofStorage = 'local (set S3_BUCKET for S3)';
    }
    const saved = await repo.setProof(req.params.id, { proofUrl, proofStorage, proofLabels, proofVerified });
    if (saved.error) return res.status(saved.status).json({ error: saved.error });
    state = saved.state;
    emit();
    res.json({ proofUrl, proofStorage, proofLabels, proofVerified });
  }));

  app.use('/api', (err, _req, res, _next) => {
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      return res.status(413).json({ error: 'Photo is too large — please use an image under 5 MB' });
    }
    res.status(err?.status || 500).json({ error: err?.message || 'Server error' });
  });

  io.on('connection', socket => {
    socket.data.user = verifyToken(socket.handshake.auth?.token);
    socket.emit('state', sanitizeStateForUser(state, socket.data.user));
    socket.on('auth', token => {
      socket.data.user = verifyToken(token);
      socket.emit('state', sanitizeStateForUser(state, socket.data.user));
    });
  });

  return {
    app,
    http,
    io,
    repo,
    close: () => new Promise(resolve => {
      if (timer) clearInterval(timer);
      if (weatherInitTimer) clearTimeout(weatherInitTimer);
      if (weatherIntervalTimer) clearInterval(weatherIntervalTimer);
      io.close(() => http.close(resolve));
    }),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { http, repo } = await createServerApp();
  const port = process.env.PORT || 4000;
  http.listen(port, () => console.log(`Blanket Run API (${repo.mode}) on :${port}`));
}

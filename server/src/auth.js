import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const AUTH_SECRET = process.env.AUTH_SECRET || 'blanket-run-winterhacks-2026-dev-secret';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  const actual = scryptSync(String(password), salt, 32);
  const expBuf = Buffer.from(expected, 'hex');
  if (actual.length !== expBuf.length) return false;
  return timingSafeEqual(actual, expBuf);
}

const b64url = buf => Buffer.from(buf).toString('base64url');

export function signToken(user) {
  const payload = b64url(JSON.stringify({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    orgName: user.orgName || '',
    location: user.location || '',
    exp: Date.now() + TOKEN_TTL_MS,
  }));
  const sig = createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export const sanitizeUser = u => {
  if (!u) return null;
  const { passwordHash, pk, sk, ...pub } = u;
  return pub;
};

const demoHash = hashPassword('winter2026', 'demo-salt-2026');

export const DEMO_USERS = [
  { id: 'user-vivek', name: 'Vivek', email: 'vivek@demo.run', role: 'volunteer', orgName: '', location: 'Ranchi', passwordHash: demoHash, isDemo: true },
  { id: 'user-riya', name: 'Riya', email: 'riya@demo.run', role: 'volunteer', orgName: '', location: 'Mesra', passwordHash: demoHash, isDemo: true },
  { id: 'user-ranchi-shelter', name: 'Ranchi Station Shelter', email: 'ranchi@shelter.run', role: 'shelter', orgName: 'Night Shelter, Ranchi Station', location: 'Ranchi', passwordHash: demoHash, isDemo: true },
  { id: 'user-bariatu-shelter', name: 'Bariatu Old Age Home', email: 'bariatu@shelter.run', role: 'shelter', orgName: 'Old Age Home, Bariatu', location: 'Ranchi', passwordHash: demoHash, isDemo: true },
  { id: 'user-bit-hub', name: 'BIT Mesra Hub', email: 'bit@hub.run', role: 'hub', orgName: 'BIT Mesra Collection Point', location: 'Mesra', passwordHash: demoHash, isDemo: true },
];

export const VALID_ROLES = ['volunteer', 'shelter', 'hub'];

// Strip 4-digit arrival OTPs from state for everyone except the destination shelter.
export function sanitizeStateForUser(state, user) {
  if (!state) return state;
  const needShelterById = new Map((state.needs || []).map(n => [n.id, n.shelter]));
  const canSeeOtp = run => {
    if (!user || user.role !== 'shelter' || !user.orgName) return false;
    return needShelterById.get(run.needId) === user.orgName;
  };
  return {
    ...state,
    runs: (state.runs || []).map(r => {
      if (canSeeOtp(r)) return { ...r };
      const { otp, ...safeRun } = r;
      return safeRun;
    }),
  };
}

export function attachUser(req, _res, next) {
  const hdr = req.headers.authorization || '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : null;
  req.user = verifyToken(token);
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in first' });
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in first' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires ${roles.join(' or ')} account (signed in as ${req.user.role})` });
    }
    next();
  };
}

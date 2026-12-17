export const DEFAULT_CLAIM_TTL_MS = 15 * 60 * 1000;
export const COLD_WAVE_THRESHOLD_C = 8;

export const seed = () => ({
  needs: [
    { id: 'need-1', shelter: 'Night Shelter, Ranchi Station', item: 'blankets', qtyNeeded: 50, qtyDelivered: 0, urgency: 'high', location: 'Ranchi', status: 'open' },
    { id: 'need-2', shelter: 'Old Age Home, Bariatu', item: 'jackets', qtyNeeded: 30, qtyDelivered: 0, urgency: 'medium', location: 'Ranchi', status: 'open' },
  ],
  stock: [
    { id: 'stock-1', point: 'BIT Mesra Collection Point', item: 'blankets', qtyAvailable: 60, qtyReserved: 0, location: 'Mesra' },
    { id: 'stock-2', point: 'Community Hall, Lalpur', item: 'jackets', qtyAvailable: 40, qtyReserved: 0, location: 'Lalpur' },
  ],
  runs: [],
  weather: { tempC: 12, city: 'Ranchi', coldWaveThresholdC: COLD_WAVE_THRESHOLD_C },
  claimTtlMs: DEFAULT_CLAIM_TTL_MS,
  metrics: { claimsBlocked: 0, claimsAutoReleased: 0 },
  events: [],
});

const isActiveRun = r => r.status === 'claimed' || r.status === 'picked_up';
const generateOtp = () => String(Math.floor(1000 + Math.random() * 9000));

export function pushEvent(state, type, text, at = new Date().toISOString()) {
  if (!state.events) state.events = [];
  state.events.unshift({ id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, type, text, at });
  if (state.events.length > 15) state.events.length = 15;
}

const ensureMetrics = state => {
  if (!state.metrics) state.metrics = { claimsBlocked: 0, claimsAutoReleased: 0 };
  return state.metrics;
};

// Auto-release claimed runs whose pickup window expired so reserved stock returns to pool.
export function expireStaleClaims(state, now = Date.now()) {
  let changed = false;
  for (const run of state.runs) {
    if (run.status === 'claimed' && run.expiresAt && new Date(run.expiresAt).getTime() <= now) {
      run.status = 'expired';
      run.expiredAt = new Date(now).toISOString();
      const stock = state.stock.find(s => s.id === run.stockId);
      if (stock) {
        stock.qtyReserved = Math.max(0, stock.qtyReserved - run.qty);
        stock.qtyAvailable += run.qty;
      }
      ensureMetrics(state).claimsAutoReleased += 1;
      pushEvent(state, 'expired', `Auto-released ${run.qty} items from ${run.volunteer} (pickup timer expired)`, new Date(now).toISOString());
      changed = true;
    }
  }
  return changed;
}

// Atomic claim: in a single Node process this check-and-reserve cannot
// interleave, so two volunteers can never reserve the same blankets.
// (On MongoDB/DynamoDB this becomes a conditional update: qtyAvailable >= qty.)
export function claimRun(state, { needId, stockId, qty, volunteer, volunteerId, ttlMs, now = Date.now(), otp }) {
  expireStaleClaims(state, now);
  const need = state.needs.find(n => n.id === needId);
  const stock = state.stock.find(s => s.id === stockId);
  if (!need || !stock) return { error: 'Need or stock not found', status: 404 };
  if (need.item !== stock.item) return { error: 'Item mismatch', status: 400 };
  const inFlight = state.runs.filter(r => r.needId === needId && isActiveRun(r)).reduce((a, r) => a + r.qty, 0);
  const remaining = need.qtyNeeded - need.qtyDelivered - inFlight;
  if (qty <= 0 || qty > remaining) {
    ensureMetrics(state).claimsBlocked += 1;
    pushEvent(state, 'blocked', `Blocked claim by ${volunteer || 'Volunteer'} (${qty} requested, ${remaining} needed)`, new Date(now).toISOString());
    return { error: `Only ${remaining} still needed`, status: 400 };
  }
  if (stock.qtyAvailable < qty) {
    ensureMetrics(state).claimsBlocked += 1;
    pushEvent(state, 'blocked', `Blocked double-claim by ${volunteer || 'Volunteer'} (${stock.qtyAvailable} left in stock)`, new Date(now).toISOString());
    return { error: `Only ${stock.qtyAvailable} available — already claimed`, status: 409 };
  }
  stock.qtyAvailable -= qty;
  stock.qtyReserved += qty;
  const effectiveTtl = ttlMs ?? state.claimTtlMs ?? DEFAULT_CLAIM_TTL_MS;
  const run = {
    id: `run-${state.runs.length + 1}`,
    needId,
    stockId,
    qty,
    volunteer: volunteer || 'Volunteer',
    ...(volunteerId ? { volunteerId } : {}),
    status: 'claimed',
    otp: otp || generateOtp(),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + effectiveTtl).toISOString(),
  };
  state.runs.push(run);
  pushEvent(state, 'claim', `${run.volunteer} claimed ${qty} ${need.item} for ${need.shelter}`, run.createdAt);
  return { run };
}

export function advanceRun(state, runId, to, { otp, now = Date.now() } = {}) {
  expireStaleClaims(state, now);
  const run = state.runs.find(r => r.id === runId);
  if (!run) return { error: 'Run not found', status: 404 };
  const order = ['claimed', 'picked_up', 'delivered'];
  if (order.indexOf(to) !== order.indexOf(run.status) + 1) return { error: `Cannot go ${run.status} -> ${to}`, status: 400 };
  if (to === 'delivered') {
    if (!otp || String(otp).trim() !== run.otp) {
      return { error: 'Invalid shelter OTP — ask the shelter for the 4-digit delivery code', status: 403 };
    }
    const need = state.needs.find(n => n.id === run.needId);
    const stock = state.stock.find(s => s.id === run.stockId);
    stock.qtyReserved = Math.max(0, stock.qtyReserved - run.qty);
    need.qtyDelivered += run.qty;
    if (need.qtyDelivered >= need.qtyNeeded) need.status = 'fulfilled';
    run.deliveredAt = new Date(now).toISOString();
  }
  run.status = to;
  if (to === 'picked_up') {
    pushEvent(state, 'pickup', `${run.volunteer} picked up ${run.qty} items`, new Date(now).toISOString());
  } else if (to === 'delivered') {
    pushEvent(state, 'deliver', `${run.volunteer} delivered ${run.qty} items (OTP verified)`, run.deliveredAt);
  }
  return { run };
}

// Cold-wave boost: scales with urgency as temperature drops.
export function coldWaveBoost(need, tempC = 12) {
  const coldBase = tempC <= 5 ? 60 : tempC <= 10 ? 35 : tempC <= 15 ? 15 : 0;
  if (coldBase === 0) return 0;
  const urgencyWeight = { high: 100, medium: 60, low: 30 }[need.urgency] ?? 50;
  return Math.round(coldBase * urgencyWeight / 100);
}

// Priority: urgency dominates, boosted by cold-wave severity and how uncovered the need is.
export function priorityScore(need, state) {
  const urgency = { high: 100, medium: 60, low: 30 }[need.urgency] ?? 50;
  const inFlight = state.runs.filter(r => r.needId === need.id && isActiveRun(r)).reduce((a, r) => a + r.qty, 0);
  const uncovered = Math.max(0, need.qtyNeeded - need.qtyDelivered - inFlight);
  const tempC = state.weather?.tempC ?? 12;
  return urgency + coldWaveBoost(need, tempC) + Math.round(50 * uncovered / Math.max(1, need.qtyNeeded));
}
export function bestMatch(need, state) {
  return state.stock.filter(s => s.item === need.item && s.qtyAvailable > 0)
    .map(s => ({ stock: s, score: (s.location && need.location && s.location.toLowerCase() === need.location.toLowerCase() ? 40 : 0) + Math.min(40, s.qtyAvailable) }))
    .sort((a, b) => b.score - a.score)[0] || null;
}
export function matches(state) {
  const tempC = state.weather?.tempC ?? 12;
  return state.needs.filter(n => n.status === 'open')
    .map(n => ({
      needId: n.id,
      priority: priorityScore(n, state),
      coldBoost: coldWaveBoost(n, tempC),
      coldWave: tempC <= COLD_WAVE_THRESHOLD_C,
      match: bestMatch(n, state),
    }))
    .sort((a, b) => b.priority - a.priority);
}

import {
  WARMTH_RANK,
  hasCoords,
  haversineKm,
  etaMinutes,
  requiredWarmthForNeed,
  defaultSizeForItem,
  isSizeCompatible,
} from './geo.js';

export const DEFAULT_CLAIM_TTL_MS = 15 * 60 * 1000;
export const COLD_WAVE_THRESHOLD_C = 8;

export const seed = () => ({
  needs: [
    {
      id: 'need-1',
      shelter: 'Night Shelter, Ranchi Station',
      item: 'blankets',
      qtyNeeded: 50,
      qtyDelivered: 0,
      urgency: 'high',
      minWarmth: 'heavy',
      size: 'single',
      location: 'Ranchi Station',
      lat: 23.3556,
      lng: 85.3340,
      status: 'open',
    },
    {
      id: 'need-2',
      shelter: 'Old Age Home, Bariatu',
      item: 'jackets',
      qtyNeeded: 30,
      qtyDelivered: 0,
      urgency: 'medium',
      minWarmth: 'medium',
      size: 'adult',
      location: 'Bariatu, Ranchi',
      lat: 23.3965,
      lng: 85.3490,
      status: 'open',
    },
  ],
  stock: [
    {
      id: 'stock-1',
      point: 'BIT Mesra Collection Point',
      item: 'blankets',
      qtyAvailable: 60,
      qtyReserved: 0,
      warmth: 'heavy',
      size: 'single',
      spec: 'Wool thermal 150x220cm',
      location: 'BIT Mesra',
      lat: 23.4123,
      lng: 85.4399,
    },
    {
      id: 'stock-2',
      point: 'Community Hall, Lalpur',
      item: 'jackets',
      qtyAvailable: 40,
      qtyReserved: 0,
      warmth: 'medium',
      size: 'adult',
      spec: 'Fleece lined',
      location: 'Lalpur, Ranchi',
      lat: 23.3700,
      lng: 85.3372,
    },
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

export function effectiveNeedTemp(need, state) {
  if (need?.forecast && Number.isFinite(Number(need.forecast.minTemp24hC))) {
    return Number(need.forecast.minTemp24hC);
  }
  if (need?.forecast && Number.isFinite(Number(need.forecast.currentTempC))) {
    return Number(need.forecast.currentTempC);
  }
  return state.weather?.tempC ?? 12;
}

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

export function validateClaimCompatibility(need, stock, state, { allowSubstitute = false } = {}) {
  const nSize = need.size || 'any';
  const sSize = stock.size || defaultSizeForItem(stock.item);
  if (!isSizeCompatible(nSize, sSize)) {
    return { error: `Size mismatch: shelter needs ${nSize}, hub stock is ${sSize}`, status: 400 };
  }
  const effTemp = effectiveNeedTemp(need, state);
  const reqWarmth = requiredWarmthForNeed(need, effTemp);
  const stockWarmth = stock.warmth || 'medium';
  if (!allowSubstitute && reqWarmth === 'heavy' && stockWarmth === 'light') {
    const heavierExists = state.stock.some(s =>
      s.id !== stock.id &&
      s.item === need.item &&
      s.qtyAvailable > 0 &&
      isSizeCompatible(nSize, s.size || defaultSizeForItem(s.item)) &&
      (WARMTH_RANK[s.warmth || 'medium'] >= 2)
    );
    if (heavierExists) {
      return {
        error: `Thermal mismatch: ${need.shelter} needs heavy warmth (${effTemp}°C / ${need.urgency}); pick heavy/medium stock instead of light`,
        status: 400,
      };
    }
  }
  return null;
}

// Atomic claim: in a single Node process this check-and-reserve cannot
// interleave, so two volunteers can never reserve the same blankets.
export function claimRun(state, { needId, stockId, qty, volunteer, volunteerId, ttlMs, now = Date.now(), otp, allowSubstitute = false }) {
  expireStaleClaims(state, now);
  const need = state.needs.find(n => n.id === needId);
  const stock = state.stock.find(s => s.id === stockId);
  if (!need || !stock) return { error: 'Need or stock not found', status: 404 };
  if (need.item !== stock.item) return { error: 'Item mismatch', status: 400 };

  const compatErr = validateClaimCompatibility(need, stock, state, { allowSubstitute });
  if (compatErr) {
    ensureMetrics(state).claimsBlocked += 1;
    pushEvent(state, 'blocked', `Blocked mismatched claim by ${volunteer || 'Volunteer'}: ${compatErr.error}`, new Date(now).toISOString());
    return compatErr;
  }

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
  pushEvent(state, 'claim', `${run.volunteer} claimed ${qty} ${need.item} (${stock.warmth || 'medium'}) for ${need.shelter}`, run.createdAt);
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
  const tempC = effectiveNeedTemp(need, state);
  return urgency + coldWaveBoost(need, tempC) + Math.round(50 * uncovered / Math.max(1, need.qtyNeeded));
}

/**
 * Rank compatible hubs for a shelter need.
 *
 * Best-match scoring formula:
 *   score = thermalScore + qtyScore - distancePenalty + locationBonus
 * - thermalScore: +45 ideal warmth fit, +25 warmer-than-required, -35*gap underweight,
 *                 -50 overkill if another open cold/urgent need still needs heavy stock
 * - qtyScore: min(25, qtyAvailable)
 * - distancePenalty: min(40, distKm * 2) when both need and hub have lat/lng (0 if missing)
 * - locationBonus: +5 when coords are missing and area strings match exactly
 * Tie-breaker: nearer hub (smaller distanceKm) wins when total score is equal.
 */
export function rankedMatchesForNeed(need, state) {
  const effTemp = effectiveNeedTemp(need, state);
  const reqWarmth = requiredWarmthForNeed(need, effTemp);
  const reqRank = WARMTH_RANK[reqWarmth] || 2;
  const needHasCoords = hasCoords(need);

  // Check if a colder/higher-priority need for the same item still needs heavy gear
  const urgentHeavyDemandExists = reqRank < 3 && state.needs.some(other => {
    if (other.id === need.id || other.status !== 'open' || other.item !== need.item) return false;
    const otherInFlight = state.runs.filter(r => r.needId === other.id && isActiveRun(r)).reduce((a, r) => a + r.qty, 0);
    if (other.qtyNeeded - other.qtyDelivered - otherInFlight <= 0) return false;
    return requiredWarmthForNeed(other, effectiveNeedTemp(other, state)) === 'heavy';
  });

  return state.stock
    .filter(s => s.item === need.item && s.qtyAvailable > 0 && isSizeCompatible(need.size || 'any', s.size || defaultSizeForItem(s.item)))
    .map(s => {
      const distKm = needHasCoords && hasCoords(s) ? haversineKm(need, s) : null;
      const etaMin = etaMinutes(distKm);
      const distancePenalty = distKm != null ? Math.min(40, Math.round(distKm * 2 * 10) / 10) : 0;
      const locationBonus = distKm == null && s.location && need.location && s.location.toLowerCase() === need.location.toLowerCase() ? 5 : 0;

      const sWarmth = s.warmth || 'medium';
      const sRank = WARMTH_RANK[sWarmth] || 2;
      let thermalScore = 0;
      let warmthFit = 'ideal';

      if (sRank < reqRank) {
        thermalScore = -35 * (reqRank - sRank);
        warmthFit = 'underweight';
      } else if (sRank === reqRank) {
        thermalScore = 45;
        warmthFit = 'ideal';
      } else {
        // Heavier stock than required: save heavy stock if urgent cold shelter still needs it
        thermalScore = urgentHeavyDemandExists && sRank === 3 ? -50 : 25;
        warmthFit = urgentHeavyDemandExists && sRank === 3 ? 'overkill' : 'warm+';
      }

      const qtyScore = Math.min(25, s.qtyAvailable);
      return {
        stock: s,
        distanceKm: distKm,
        etaMin,
        warmthFit,
        score: thermalScore + qtyScore - distancePenalty + locationBonus,
      };
    })
    .sort((a, b) => (b.score - a.score) || ((a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)));
}

export function bestMatch(need, state) {
  return rankedMatchesForNeed(need, state)[0] || null;
}

export function matches(state) {
  return state.needs
    .filter(n => n.status === 'open')
    .map(n => {
      const effTemp = effectiveNeedTemp(n, state);
      const candidates = rankedMatchesForNeed(n, state);
      const best = candidates[0] || null;
      return {
        needId: n.id,
        priority: priorityScore(n, state),
        coldBoost: coldWaveBoost(n, effTemp),
        coldWave: effTemp <= COLD_WAVE_THRESHOLD_C,
        effectiveTempC: effTemp,
        requiredWarmth: requiredWarmthForNeed(n, effTemp),
        forecast: n.forecast || null,
        match: best,
        candidates,
      };
    })
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      // Forecast tie-breaker 1: colder 24h forecast minimum (or effective temp) wins
      if (a.effectiveTempC !== b.effectiveTempC) return a.effectiveTempC - b.effectiveTempC;
      // Forecast tie-breaker 2: higher wind speed wins
      const aWind = a.forecast?.windKmh ?? 0;
      const bWind = b.forecast?.windKmh ?? 0;
      if (bWind !== aWind) return bWind - aWind;
      // Tie-breaker 3: closer pickup hub
      const aDist = a.match?.distanceKm ?? 999;
      const bDist = b.match?.distanceKm ?? 999;
      return aDist - bDist;
    });
}

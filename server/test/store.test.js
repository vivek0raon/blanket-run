import { test } from 'node:test';
import assert from 'node:assert';
import { seed, claimRun, advanceRun, matches, expireStaleClaims, priorityScore, coldWaveBoost } from '../src/store.js';
import { haversineKm, etaMinutes } from '../src/geo.js';

test('second volunteer cannot claim already-reserved stock', () => {
  const s = seed();
  assert.ok(claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'A' }).run);
  const second = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'B' });
  assert.equal(second.status, 400); // need already fully covered by claim qty cap
  assert.equal(s.stock[0].qtyAvailable, 10);
  assert.equal(s.metrics.claimsBlocked, 1);
  assert.equal(s.events[0].type, 'blocked');
});

test('delivery requires shelter 4-digit OTP confirmation', () => {
  const s = seed();
  const { run } = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'A' });
  assert.match(run.otp, /^\d{4}$/);
  advanceRun(s, run.id, 'picked_up');

  const noOtp = advanceRun(s, run.id, 'delivered');
  assert.equal(noOtp.status, 403);
  assert.equal(run.status, 'picked_up');

  const badOtp = advanceRun(s, run.id, 'delivered', { otp: '0000' === run.otp ? '1111' : '0000' });
  assert.equal(badOtp.status, 403);
  assert.equal(s.stock[0].qtyReserved, 50);

  const ok = advanceRun(s, run.id, 'delivered', { otp: run.otp });
  assert.equal(ok.run.status, 'delivered');
  assert.equal(s.needs[0].status, 'fulfilled');
  assert.equal(s.stock[0].qtyReserved, 0);
});

test('at 3C, high-urgency need priority rises more than medium-urgency need vs 20C', () => {
  const s = seed();
  // Simulate need-1 mostly covered (45/50 delivered) vs need-2 fully uncovered (0/30)
  s.needs[0].qtyDelivered = 45;
  s.weather.tempC = 20;
  const warmHigh = priorityScore(s.needs[0], s);
  const warmMed = priorityScore(s.needs[1], s);
  assert.ok(warmMed > warmHigh, 'at 20C, fully uncovered medium outranks 90%-covered high');

  s.weather.tempC = 3;
  const coldHigh = priorityScore(s.needs[0], s);
  const coldMed = priorityScore(s.needs[1], s);
  const highRise = coldHigh - warmHigh;
  const medRise = coldMed - warmMed;
  assert.equal(highRise, 60);
  assert.equal(medRise, 36);
  assert.ok(highRise > medRise, 'high-urgency priority rises more than medium-urgency at 3C vs 20C');

  const m = matches(s);
  assert.equal(m[0].needId, 'need-1', 'in 3C cold wave, urgent high need auto-rises to #1');
  assert.equal(m[0].coldWave, true);
  assert.equal(coldWaveBoost({ urgency: 'low' }, 3), 18);
  assert.equal(coldWaveBoost({ urgency: 'medium' }, 10), 21);
  assert.equal(coldWaveBoost({ urgency: 'high' }, 15), 15);
  assert.equal(coldWaveBoost({ urgency: 'high' }, 20), 0);
});

test('claim 50 -> expire it -> claim 50 again succeeds and ignores expired/delivered in-flight', () => {
  const s = seed();
  const t0 = 1_700_000_000_000;
  const { run } = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'NoShow', ttlMs: 60_000, now: t0 });
  assert.equal(s.stock[0].qtyAvailable, 10);
  assert.equal(s.stock[0].qtyReserved, 50);

  assert.equal(expireStaleClaims(s, t0 + 30_000), false);
  assert.equal(expireStaleClaims(s, t0 + 60_000), true);
  assert.equal(run.status, 'expired');
  assert.equal(s.stock[0].qtyAvailable, 60);
  assert.equal(s.stock[0].qtyReserved, 0);

  // Expired run must not count as in-flight for priority uncovered score
  s.weather.tempC = 20;
  assert.equal(priorityScore(s.needs[0], s), 150);

  const pickupAfterExpiry = advanceRun(s, run.id, 'picked_up', { now: t0 + 61_000 });
  assert.equal(pickupAfterExpiry.status, 400);

  const reclaim = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'Reliable', now: t0 + 62_000 });
  assert.ok(reclaim.run);
  assert.equal(reclaim.run.qty, 50);
  assert.equal(s.stock[0].qtyAvailable, 10);
});

test('delivered runs do not double-count as in-flight against remaining qty', () => {
  const s = seed();
  const { run } = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 20, volunteer: 'A' });
  advanceRun(s, run.id, 'picked_up');
  advanceRun(s, run.id, 'delivered', { otp: run.otp });
  // need-1 had 50 needed, 20 delivered -> 30 remaining (delivered run must not count as in-flight too)
  const second = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 30, volunteer: 'B' });
  assert.ok(second.run);
  assert.equal(second.run.qty, 30);
});

test('two volunteers can split a need with partial claims', () => {
  const s = seed();
  const r1 = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 20, volunteer: 'Vivek' });
  const r2 = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 30, volunteer: 'Riya' });
  assert.ok(r1.run && r2.run);
  assert.equal(s.stock[0].qtyAvailable, 10);
  const r3 = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 1, volunteer: 'Extra' });
  assert.equal(r3.status, 400);
});

test('per-location weather forecast breaks ties by colder overnight low and wind', () => {
  const s = seed();
  s.needs = [
    { id: 'n-warm', shelter: 'Shelter A', item: 'blankets', qtyNeeded: 20, qtyDelivered: 0, urgency: 'high', minWarmth: 'heavy', size: 'single', location: 'Ranchi', lat: 23.35, lng: 85.33, status: 'open', forecast: { currentTempC: 10, minTemp24hC: 8, windKmh: 6 } },
    { id: 'n-cold', shelter: 'Shelter B', item: 'blankets', qtyNeeded: 20, qtyDelivered: 0, urgency: 'high', minWarmth: 'heavy', size: 'single', location: 'Kanke', lat: 23.41, lng: 85.31, status: 'open', forecast: { currentTempC: 10, minTemp24hC: 4, windKmh: 16 } },
  ];
  const m = matches(s);
  assert.equal(m[0].needId, 'n-cold', 'colder 24h min forecast ranks first');

  // Equal minTemp24hC -> higher wind speed wins tie-breaker
  s.needs[0].forecast = { currentTempC: 10, minTemp24hC: 7, windKmh: 22 };
  s.needs[1].forecast = { currentTempC: 10, minTemp24hC: 7, windKmh: 5 };
  const m2 = matches(s);
  assert.equal(m2[0].needId, 'n-warm', 'higher wind chill wins equal-temp tie');
});

test('thermal matching saves heavy blankets for cold urgent needs and blocks light/size mismatches', () => {
  const s = seed();
  s.weather.tempC = 4;
  s.needs = [
    { id: 'n-cold-high', shelter: 'Ranchi Station', item: 'blankets', qtyNeeded: 20, qtyDelivered: 0, urgency: 'high', minWarmth: 'heavy', size: 'single', location: 'Ranchi', lat: 23.3556, lng: 85.3340, status: 'open' },
    { id: 'n-mild-low', shelter: 'Indoor Hall', item: 'blankets', qtyNeeded: 20, qtyDelivered: 0, urgency: 'low', minWarmth: 'light', size: 'single', location: 'Mesra', lat: 23.4123, lng: 85.4399, status: 'open' },
  ];
  s.stock = [
    { id: 's-heavy', point: 'Hub Heavy', item: 'blankets', qtyAvailable: 20, qtyReserved: 0, warmth: 'heavy', size: 'single', lat: 23.4123, lng: 85.4399 },
    { id: 's-light', point: 'Hub Light', item: 'blankets', qtyAvailable: 20, qtyReserved: 0, warmth: 'light', size: 'single', lat: 23.3556, lng: 85.3340 },
    { id: 's-kids', point: 'Hub Kids', item: 'blankets', qtyAvailable: 20, qtyReserved: 0, warmth: 'heavy', size: 'kids', lat: 23.3556, lng: 85.3340 },
  ];
  const m = matches(s);
  const coldMatch = m.find(x => x.needId === 'n-cold-high').match;
  const mildMatch = m.find(x => x.needId === 'n-mild-low').match;
  assert.equal(coldMatch.stock.id, 's-heavy', 'freezing high-urgency need gets heavy blankets');
  assert.equal(mildMatch.stock.id, 's-light', 'mild low-urgency need gets light blankets, preserving heavy');

  const badThermal = claimRun(s, { needId: 'n-cold-high', stockId: 's-light', qty: 10, volunteer: 'V' });
  assert.equal(badThermal.status, 400);

  const badSize = claimRun(s, { needId: 'n-cold-high', stockId: 's-kids', qty: 10, volunteer: 'V' });
  assert.equal(badSize.status, 400);
});

test('haversine distance & ETA on known pair, nearer hub wins tie, missing coords fallback', () => {
  // 1. Known Ranchi pair: Ranchi Station (23.3556, 85.3340) -> BIT Mesra (23.4123, 85.4399) ≈ 12.5 km
  const km = haversineKm({ lat: 23.3556, lng: 85.3340 }, { lat: 23.4123, lng: 85.4399 });
  assert.ok(km >= 12.3 && km <= 12.7, `expected ~12.5 km, got ${km}`);
  assert.equal(etaMinutes(km), 38); // round(12.5 / 20 * 60) = 38 min
  assert.equal(etaMinutes(2.3), 7); // round(2.3 / 20 * 60) = 7 min
  assert.equal(etaMinutes(0.5), 5); // min 5 min floor

  // 2. Nearer hub wins tie when stock quantity and warmth are equal (even >20 km away)
  const s = seed();
  s.needs = [
    { id: 'n-tie', shelter: 'Ranchi Shelter', item: 'blankets', qtyNeeded: 20, qtyDelivered: 0, urgency: 'high', minWarmth: 'heavy', size: 'single', lat: 23.3556, lng: 85.3340, status: 'open' },
  ];
  s.stock = [
    { id: 's-far', point: 'Far Hub', item: 'blankets', qtyAvailable: 20, qtyReserved: 0, warmth: 'heavy', size: 'single', lat: 23.5800, lng: 85.5800 },
    { id: 's-near', point: 'Near Hub', item: 'blankets', qtyAvailable: 20, qtyReserved: 0, warmth: 'heavy', size: 'single', lat: 23.3700, lng: 85.3372 },
  ];
  const m = matches(s);
  assert.equal(m[0].match.stock.id, 's-near', 'nearer hub wins when qty and warmth are equal');
  assert.ok(m[0].match.distanceKm > 0 && m[0].match.etaMin >= 5);

  // 3. Missing lat/lng on either side: distanceKm & etaMin are null, matching still works without crashing
  const sMissing = seed();
  sMissing.needs = [
    { id: 'n-nocoord', shelter: 'Remote Shelter', item: 'blankets', qtyNeeded: 10, qtyDelivered: 0, urgency: 'high', minWarmth: 'heavy', size: 'single', location: 'Outskirts', status: 'open' },
  ];
  sMissing.stock = [
    { id: 's-coord', point: 'Hub Alpha', item: 'blankets', qtyAvailable: 15, qtyReserved: 0, warmth: 'heavy', size: 'single', location: 'Mesra', lat: 23.4123, lng: 85.4399 },
  ];
  const mMissing = matches(sMissing);
  assert.equal(mMissing.length, 1);
  assert.equal(mMissing[0].match.stock.id, 's-coord');
  assert.equal(mMissing[0].match.distanceKm, null);
  assert.equal(mMissing[0].match.etaMin, null);
  assert.equal(haversineKm({ lat: 23.35, lng: 85.33 }, { lat: null, lng: null }), null);
});

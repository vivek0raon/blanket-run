import { test } from 'node:test';
import assert from 'node:assert';
import { createServerApp } from '../src/index.js';
import { createMemoryRepo } from '../src/dynamo.js';

async function startTestApp(opts = {}) {
  const srv = await createServerApp({ repo: createMemoryRepo(), startSweeper: false, ...opts });
  await new Promise(resolve => srv.http.listen(0, resolve));
  const { port } = srv.http.address();
  const base = `http://127.0.0.1:${port}`;
  return { srv, base };
}

test('auto weather sync updates shelter forecasts and priorities without manual click', async () => {
  const fetchForecast = async ({ lat }) => ({
    currentTempC: lat < 23.38 ? 4 : 18,
    minTemp24hC: lat < 23.38 ? 3 : 16,
    feelsLikeC: lat < 23.38 ? 2 : 17,
    windKmh: lat < 23.38 ? 18 : 6,
    fetchedAt: new Date().toISOString(),
    source: 'mock-open-meteo',
  });

  const { srv, base } = await startTestApp({
    startWeatherSync: true,
    weatherInitialDelayMs: 20,
    weatherIntervalMs: 60_000,
    fetchForecast,
  });

  try {
    await new Promise(resolve => setTimeout(resolve, 120));
    const res = await fetch(`${base}/api/matches`);
    const list = await res.json();
    const need1 = list.find(x => x.needId === 'need-1');
    const need2 = list.find(x => x.needId === 'need-2');
    assert.ok(need1.forecast, 'need-1 forecast populated automatically');
    assert.ok(need2.forecast, 'need-2 forecast populated automatically');
    assert.equal(need1.effectiveTempC, 3);
    assert.equal(need2.effectiveTempC, 16);
    assert.equal(need1.coldWave, true);
    assert.equal(need2.coldWave, false);
    assert.equal(need1.coldBoost, 60, 'high urgency at 3C gets +60 cold boost');
    assert.equal(need2.coldBoost, 0, 'medium urgency at 16C gets no cold boost');
  } finally {
    await srv.close();
  }
});

test('POST /api/needs with unknown place and no coords does not crash', async () => {
  const { srv, base } = await startTestApp({
    startWeatherSync: false,
    fetchForecast: async () => null,
  });
  try {
    const authRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Remote Lead',
        email: 'remote@example.com',
        password: 'password123',
        role: 'shelter',
        orgName: 'Remote Hamlet',
        location: 'Unknown Outer Village',
      }),
    });
    const { token } = await authRes.json();
    const res = await fetch(`${base}/api/needs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        shelter: 'Remote Hamlet',
        item: 'blankets',
        qtyNeeded: 10,
        urgency: 'medium',
        location: 'Unknown Outer Village',
      }),
    });
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.lat, null);
    assert.equal(created.lng, null);
    assert.equal(created.forecast, null);
  } finally {
    await srv.close();
  }
});

test('per-shelter weather simulation and scoped demo resets preserve other data', async () => {
  const { srv, base } = await startTestApp({
    startWeatherSync: false,
    fetchForecast: async () => null,
  });
  try {
    const regShelter = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Custom Lead', email: 'c1@example.com', password: 'password123',
        role: 'shelter', orgName: 'Custom Shelter', location: 'Doranda',
      }),
    })).json();
    const regHub = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Hub Lead', email: 'h1@example.com', password: 'password123',
        role: 'hub', orgName: 'Custom Hub', location: 'Lalpur',
      }),
    })).json();
    const vol = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Vol One', email: 'v1@example.com', password: 'password123',
        role: 'volunteer', location: 'Ranchi',
      }),
    })).json();

    // Add custom shelter & custom stock
    const newNeed = await (await fetch(`${base}/api/needs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regShelter.token}` },
      body: JSON.stringify({ shelter: 'Custom Shelter', item: 'blankets', qtyNeeded: 10, urgency: 'medium', location: 'Doranda' }),
    })).json();
    await fetch(`${base}/api/stock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHub.token}` },
      body: JSON.stringify({ point: 'Custom Hub', item: 'blankets', qtyAvailable: 12, warmth: 'heavy', size: 'single', location: 'Lalpur' }),
    });

    // Simulate 2C ONLY for newNeed
    const simRes = await fetch(`${base}/api/weather`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ tempC: 2, needId: newNeed.id }),
    });
    assert.equal(simRes.status, 200);
    const st1 = await (await fetch(`${base}/api/state`)).json();
    const customNeed = st1.needs.find(n => n.id === newNeed.id);
    const otherNeed = st1.needs.find(n => n.id === 'need-2');
    assert.equal(customNeed.forecast.minTemp24hC, 2);
    assert.equal(customNeed.forecast.source, 'simulated');
    assert.equal(otherNeed.forecast, undefined);

    // Claim 10 on need-1 then reset ONLY 'runs' -> custom shelter & custom stock stay intact
    await fetch(`${base}/api/runs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ needId: 'need-1', stockId: 'stock-1', qty: 10 }),
    });
    await fetch(`${base}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ scope: 'runs' }),
    });
    const st2 = await (await fetch(`${base}/api/state`)).json();
    assert.equal(st2.runs.length, 0);
    assert.equal(st2.stock.find(s => s.id === 'stock-1').qtyAvailable, 60);
    assert.ok(st2.needs.some(n => n.shelter === 'Custom Shelter'), 'custom shelter preserved');
    assert.ok(st2.stock.some(s => s.point === 'Custom Hub'), 'custom stock preserved');

    // Reset ONLY 'needs' -> custom stock preserved, default shelters restored
    await fetch(`${base}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ scope: 'needs' }),
    });
    const st3 = await (await fetch(`${base}/api/state`)).json();
    assert.ok(!st3.needs.some(n => n.shelter === 'Custom Shelter'));
    assert.ok(st3.stock.some(s => s.point === 'Custom Hub'));

    // Reset ONLY 'stock' -> default stock restored
    await fetch(`${base}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ scope: 'stock' }),
    });
    const st4 = await (await fetch(`${base}/api/state`)).json();
    assert.ok(!st4.stock.some(s => s.point === 'Custom Hub'));
    assert.equal(st4.stock.length, 2);
  } finally {
    await srv.close();
  }
});

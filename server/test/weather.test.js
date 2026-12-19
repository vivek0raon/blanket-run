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

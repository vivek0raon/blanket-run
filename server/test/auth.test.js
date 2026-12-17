import { test } from 'node:test';
import assert from 'node:assert';
import { createServerApp } from '../src/index.js';
import { createMemoryRepo } from '../src/dynamo.js';
import { sanitizeStateForUser, DEMO_USERS } from '../src/auth.js';

test('auth demo personas, registration, role guards, and OTP privacy in /api/state & claim', async () => {
  const srv = await createServerApp({ repo: createMemoryRepo(), startSweeper: false });
  await new Promise(resolve => srv.http.listen(0, '127.0.0.1', resolve));
  const { port } = srv.http.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. List 1-click demo personas (no passwordHash leaked)
    const personasRes = await fetch(`${base}/api/auth/personas`);
    assert.equal(personasRes.status, 200);
    const personas = await personasRes.json();
    assert.ok(personas.length >= 4);
    assert.equal(personas[0].passwordHash, undefined);

    // 2. Unauthenticated claim fails with 401
    const unauthClaim = await fetch(`${base}/api/runs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ needId: 'need-1', stockId: 'stock-1', qty: 10 }),
    });
    assert.equal(unauthClaim.status, 401);

    // 3. 1-click demo login as volunteer (Vivek) and shelter (Ranchi Station)
    const volAuth = await (await fetch(`${base}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'user-vivek' }),
    })).json();
    assert.ok(volAuth.token);
    assert.equal(volAuth.user.role, 'volunteer');

    const shAuth = await (await fetch(`${base}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'user-ranchi-shelter' }),
    })).json();
    assert.equal(shAuth.user.role, 'shelter');

    const bariatuAuth = await (await fetch(`${base}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'user-bariatu-shelter' }),
    })).json();

    // 4. Shelter cannot claim run (403); volunteer cannot post need (403)
    const shClaim = await fetch(`${base}/api/runs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${shAuth.token}` },
      body: JSON.stringify({ needId: 'need-1', stockId: 'stock-1', qty: 10 }),
    });
    assert.equal(shClaim.status, 403);

    const volNeed = await fetch(`${base}/api/needs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${volAuth.token}` },
      body: JSON.stringify({ item: 'blankets', qtyNeeded: 5 }),
    });
    assert.equal(volNeed.status, 403);

    // 5. Volunteer claims run; OTP must NOT appear in claim response or volunteer/anon /api/state
    const claimRes = await fetch(`${base}/api/runs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${volAuth.token}` },
      body: JSON.stringify({ needId: 'need-1', stockId: 'stock-1', qty: 10 }),
    });
    assert.equal(claimRes.status, 201);
    const claimedRun = await claimRes.json();
    assert.equal(claimedRun.otp, undefined, 'POST /api/runs/claim must strip OTP for volunteer');

    const anonState = await (await fetch(`${base}/api/state`)).json();
    assert.equal(anonState.runs[0].otp, undefined, 'Unauthenticated /api/state must strip OTP');

    const volState = await (await fetch(`${base}/api/state`, {
      headers: { Authorization: `Bearer ${volAuth.token}` },
    })).json();
    assert.equal(volState.runs[0].otp, undefined, 'Volunteer /api/state must strip OTP');

    const otherShelterState = await (await fetch(`${base}/api/state`, {
      headers: { Authorization: `Bearer ${bariatuAuth.token}` },
    })).json();
    assert.equal(otherShelterState.runs[0].otp, undefined, 'Other shelter must not see Ranchi Station OTP');

    // 6. Destination shelter sees OTP and volunteer can complete delivery with it
    const shState = await (await fetch(`${base}/api/state`, {
      headers: { Authorization: `Bearer ${shAuth.token}` },
    })).json();
    const otp = shState.runs[0].otp;
    assert.match(otp, /^\d{4}$/);

    // Another volunteer cannot advance Vivek's run (403)
    const riyaAuth = await (await fetch(`${base}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'user-riya' }),
    })).json();
    const riyaPickup = await fetch(`${base}/api/runs/${claimedRun.id}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${riyaAuth.token}` },
      body: JSON.stringify({ to: 'picked_up' }),
    });
    assert.equal(riyaPickup.status, 403);

    // Vivek picks up and delivers with shelter OTP
    const picked = await fetch(`${base}/api/runs/${claimedRun.id}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${volAuth.token}` },
      body: JSON.stringify({ to: 'picked_up' }),
    });
    assert.equal(picked.status, 200);

    const delivered = await fetch(`${base}/api/runs/${claimedRun.id}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${volAuth.token}` },
      body: JSON.stringify({ to: 'delivered', otp }),
    });
    assert.equal(delivered.status, 200);
    const delivBody = await delivered.json();
    assert.equal(delivBody.status, 'delivered');
    assert.equal(delivBody.otp, undefined);

    // 7. Register new user + login
    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Asha', email: 'asha@test.run', password: 'secret', role: 'hub', orgName: 'Doranda Hub', location: 'Ranchi' }),
    });
    assert.equal(reg.status, 201);
    const regBody = await reg.json();
    assert.ok(regBody.token);
    assert.equal(regBody.user.role, 'hub');
  } finally {
    await srv.close();
  }
});

test('failing DynamoDB repo falls back cleanly to memory repo on startup', async () => {
  const brokenRepo = {
    mode: 'dynamodb',
    async init() { throw new Error('Simulated DynamoDB outage'); },
  };
  const srv = await createServerApp({ repo: brokenRepo, startSweeper: false });
  await new Promise(resolve => srv.http.listen(0, '127.0.0.1', resolve));
  const { port } = srv.http.address();
  try {
    const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.db, 'memory');
  } finally {
    await srv.close();
  }
});

test('sanitizeStateForUser strips OTPs for non-destination users without mutating state', () => {
  const raw = {
    needs: [{ id: 'need-1', shelter: 'Night Shelter, Ranchi Station' }],
    runs: [{ id: 'run-1', needId: 'need-1', otp: '7391', status: 'claimed' }],
  };
  const volView = sanitizeStateForUser(raw, DEMO_USERS[0]);
  const hubView = sanitizeStateForUser(raw, DEMO_USERS[4]);
  const shView = sanitizeStateForUser(raw, DEMO_USERS[2]);

  assert.equal(volView.runs[0].otp, undefined);
  assert.equal(hubView.runs[0].otp, undefined);
  assert.equal(shView.runs[0].otp, '7391');
  assert.equal(raw.runs[0].otp, '7391');
});

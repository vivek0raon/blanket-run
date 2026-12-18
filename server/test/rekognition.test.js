import { test } from 'node:test';
import assert from 'node:assert';
import { verifyDeliveryPhotoS3 } from '../src/rekognition.js';
import { createServerApp } from '../src/index.js';
import { createMemoryRepo } from '../src/dynamo.js';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('verifyDeliveryPhotoS3 handles verified=true, verified=false, and error->null safely', async () => {
  let capturedInput = null;
  const okClient = {
    async send(cmd) {
      capturedInput = cmd.input;
      return {
        Labels: [
          { Name: 'Textile', Confidence: 88.2 },
          { Name: 'Blanket', Confidence: 94.4 },
          { Name: 'Person', Confidence: 80.6 },
        ],
      };
    },
  };
  const resTrue = await verifyDeliveryPhotoS3({ bucket: 'my-bucket', key: 'proof/run-1.png', client: okClient });
  assert.deepEqual(capturedInput, {
    Image: { S3Object: { Bucket: 'my-bucket', Name: 'proof/run-1.png' } },
    MaxLabels: 10,
    MinConfidence: 70,
  });
  assert.equal(resTrue.proofVerified, true);
  assert.deepEqual(resTrue.proofLabels, [
    { name: 'Blanket', confidence: 94 },
    { name: 'Textile', confidence: 88 },
    { name: 'Person', confidence: 81 },
  ]);

  const unverifiedClient = {
    async send() {
      return { Labels: [{ Name: 'Car', Confidence: 95.1 }, { Name: 'Asphalt', Confidence: 82.4 }] };
    },
  };
  const resFalse = await verifyDeliveryPhotoS3({ bucket: 'my-bucket', key: 'proof/run-2.png', client: unverifiedClient });
  assert.equal(resFalse.proofVerified, false);
  assert.equal(resFalse.proofLabels.length, 2);

  const failingClient = {
    async send() {
      throw new Error('AccessDeniedException: rekognition:DetectLabels');
    },
  };
  const resNull = await verifyDeliveryPhotoS3({ bucket: 'my-bucket', key: 'proof/run-3.png', client: failingClient });
  assert.equal(resNull.proofVerified, null);
  assert.deepEqual(resNull.proofLabels, []);
});

test('POST /api/runs/:id/proof persists Rekognition verified true/false/null and logs live feed events', async () => {
  let mode = 'true';
  const mockUpload = async ({ run }) => ({
    bucket: 'test-bucket',
    key: `proof/${run.id}.png`,
    proofUrl: `https://s3.example.com/proof/${run.id}.png`,
    proofStorage: 'Amazon S3',
  });
  const mockVerify = async ({ bucket, key }) => {
    if (mode === 'true') {
      return verifyDeliveryPhotoS3({
        bucket,
        key,
        client: { async send() { return { Labels: [{ Name: 'Blanket', Confidence: 94.2 }, { Name: 'Textile', Confidence: 86.7 }] }; } },
      });
    }
    if (mode === 'false') {
      return verifyDeliveryPhotoS3({
        bucket,
        key,
        client: { async send() { return { Labels: [{ Name: 'Tree', Confidence: 91.0 }] }; } },
      });
    }
    return verifyDeliveryPhotoS3({
      bucket,
      key,
      client: { async send() { throw new Error('Rekognition outage'); } },
    });
  };

  const srv = await createServerApp({
    repo: createMemoryRepo(),
    startSweeper: false,
    uploadProofS3: mockUpload,
    verifyPhoto: mockVerify,
  });
  await new Promise(resolve => srv.http.listen(0, '127.0.0.1', resolve));
  const { port } = srv.http.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const vol = await (await fetch(`${base}/api/auth/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'user-vivek' }),
    })).json();
    const claim = await (await fetch(`${base}/api/runs/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ needId: 'need-1', stockId: 'stock-1', qty: 10 }),
    })).json();

    // 1. Verified true
    mode = 'true';
    const r1 = await (await fetch(`${base}/api/runs/${claim.id}/proof`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ image: TINY_PNG }),
    })).json();
    assert.equal(r1.proofVerified, true);
    assert.equal(r1.proofLabels[0].name, 'Blanket');
    assert.equal(r1.proofLabels[0].confidence, 94);
    let st = await (await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${vol.token}` } })).json();
    assert.equal(st.runs[0].proofVerified, true);
    assert.equal(st.events[0].text, 'AI verified delivery photo (Blanket 94%)');

    // 2. Verified false
    mode = 'false';
    const r2 = await (await fetch(`${base}/api/runs/${claim.id}/proof`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ image: TINY_PNG }),
    })).json();
    assert.equal(r2.proofVerified, false);
    st = await (await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${vol.token}` } })).json();
    assert.equal(st.events[0].text, 'AI could not verify delivery photo');

    // 3. Rekognition throws -> upload still succeeds with proofVerified=null
    mode = 'error';
    const res3 = await fetch(`${base}/api/runs/${claim.id}/proof`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vol.token}` },
      body: JSON.stringify({ image: TINY_PNG }),
    });
    assert.equal(res3.status, 200);
    const r3 = await res3.json();
    assert.equal(r3.proofVerified, null);
    assert.deepEqual(r3.proofLabels, []);
  } finally {
    await srv.close();
  }
});

import { test } from 'node:test';
import assert from 'node:assert';
import { createDynamoRepo } from '../src/dynamo.js';

function makeMockDocClient() {
  const table = new Map();
  const keyStr = k => `${k.pk}::${k.sk}`;

  const evalCond = (item, expr, names = {}, vals = {}) => {
    if (!expr) return true;
    const resolveName = n => names[n] || n;
    if (expr === 'attribute_not_exists(pk)') return !item;
    if (expr === 'attribute_exists(pk)') return !!item;
    if (expr.includes('qtyAvailable >= :q')) return !!item && item.qtyAvailable >= vals[':q'] && item[resolveName('#item')] === vals[':item'];
    if (expr.includes('qtyRemaining >= :q')) return !!item && item[resolveName('#status')] === vals[':open'] && item.qtyRemaining >= vals[':q'];
    if (expr.includes('qtyReserved >= :q')) return !!item && item.qtyReserved >= vals[':q'];
    if (expr.includes('#status = :from')) return !!item && item[resolveName('#status')] === vals[':from'];
    if (expr.includes('#status = :claimed')) return !!item && item[resolveName('#status')] === vals[':claimed'];
    if (expr.includes('#status = :picked_up AND otp = :otp')) return !!item && item[resolveName('#status')] === vals[':picked_up'] && item.otp === vals[':otp'];
    return true;
  };

  const applyUpdate = (item, expr, names = {}, vals = {}) => {
    const next = { ...(item || {}) };
    if (expr.includes('qtyAvailable = qtyAvailable - :q')) {
      next.qtyAvailable -= vals[':q'];
      next.qtyReserved += vals[':q'];
    } else if (expr.includes('qtyReserved = qtyReserved - :q, qtyAvailable = qtyAvailable + :q')) {
      next.qtyReserved -= vals[':q'];
      next.qtyAvailable += vals[':q'];
    } else if (expr.includes('qtyReserved = qtyReserved - :q')) {
      next.qtyReserved -= vals[':q'];
    } else if (expr.includes('qtyRemaining = qtyRemaining - :q')) {
      next.qtyRemaining -= vals[':q'];
      next.qtyInFlight = (next.qtyInFlight || 0) + vals[':q'];
    } else if (expr.includes('qtyRemaining = qtyRemaining + :q')) {
      next.qtyRemaining += vals[':q'];
      next.qtyInFlight -= vals[':q'];
    } else if (expr.includes('qtyInFlight = qtyInFlight - :q, qtyDelivered = qtyDelivered + :q')) {
      next.qtyInFlight -= vals[':q'];
      next.qtyDelivered += vals[':q'];
      next[names['#status'] || 'status'] = vals[':nextStatus'];
    } else if (expr.includes('#status = :expired')) {
      next.status = vals[':expired'];
      next.expiredAt = vals[':now'];
    } else if (expr.includes('#status = :to')) {
      next.status = vals[':to'];
    } else if (expr.includes('#status = :delivered')) {
      next.status = vals[':delivered'];
      next.deliveredAt = vals[':now'];
    } else if (expr.includes('weather = :w')) {
      next.weather = vals[':w'];
      next.claimTtlMs = next.claimTtlMs ?? vals[':ttl'];
    } else if (expr.includes('claimTtlMs = :ttl')) {
      next.claimTtlMs = vals[':ttl'];
      next.weather = next.weather ?? vals[':w'];
    } else if (expr.includes('proofUrl = :u')) {
      next.proofUrl = vals[':u'];
      next.proofStorage = vals[':s'];
      next.proofLabels = vals[':l'];
      next.proofVerified = vals[':v'];
    } else if (expr.includes('#metrics = :m, #events = :e')) {
      next.metrics = vals[':m'];
      next.events = vals[':e'];
    }
    return next;
  };

  return {
    table,
    async send(cmd) {
      const name = cmd.constructor.name;
      if (name === 'ScanCommand') {
        return { Items: [...table.values()].map(v => structuredClone(v)) };
      }
      if (name === 'GetCommand') {
        const item = table.get(keyStr(cmd.input.Key));
        return { Item: item ? structuredClone(item) : undefined };
      }
      if (name === 'PutCommand') {
        table.set(keyStr(cmd.input.Item), structuredClone(cmd.input.Item));
        return {};
      }
      if (name === 'BatchWriteCommand') {
        for (const reqs of Object.values(cmd.input.RequestItems)) {
          for (const r of reqs) {
            if (r.PutRequest) table.set(keyStr(r.PutRequest.Item), structuredClone(r.PutRequest.Item));
            if (r.DeleteRequest) table.delete(keyStr(r.DeleteRequest.Key));
          }
        }
        return { UnprocessedItems: {} };
      }
      if (name === 'UpdateCommand') {
        const k = keyStr(cmd.input.Key);
        const cur = table.get(k);
        if (!evalCond(cur, cmd.input.ConditionExpression, cmd.input.ExpressionAttributeNames, cmd.input.ExpressionAttributeValues)) {
          const err = new Error('ConditionalCheckFailedException');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        const next = applyUpdate({ ...cmd.input.Key, ...cur }, cmd.input.UpdateExpression, cmd.input.ExpressionAttributeNames, cmd.input.ExpressionAttributeValues);
        table.set(k, next);
        return { Attributes: structuredClone(next) };
      }
      if (name === 'TransactWriteCommand') {
        const items = cmd.input.TransactItems;
        const reasons = [];
        let failed = false;
        for (const op of items) {
          if (op.Update) {
            const cur = table.get(keyStr(op.Update.Key));
            const ok = evalCond(cur, op.Update.ConditionExpression, op.Update.ExpressionAttributeNames, op.Update.ExpressionAttributeValues);
            reasons.push({ Code: ok ? 'None' : 'ConditionalCheckFailed' });
            if (!ok) failed = true;
          } else if (op.Put) {
            const cur = table.get(keyStr(op.Put.Item));
            const ok = evalCond(cur, op.Put.ConditionExpression);
            reasons.push({ Code: ok ? 'None' : 'ConditionalCheckFailed' });
            if (!ok) failed = true;
          }
        }
        if (failed) {
          const err = new Error('TransactionCanceledException');
          err.name = 'TransactionCanceledException';
          err.CancellationReasons = reasons;
          throw err;
        }
        for (const op of items) {
          if (op.Update) {
            const k = keyStr(op.Update.Key);
            const cur = table.get(k);
            table.set(k, applyUpdate(cur, op.Update.UpdateExpression, op.Update.ExpressionAttributeNames, op.Update.ExpressionAttributeValues));
          } else if (op.Put) {
            table.set(keyStr(op.Put.Item), structuredClone(op.Put.Item));
          }
        }
        return {};
      }
      throw new Error(`Unhandled command: ${name}`);
    },
  };
}

test('dynamodb repo seeds, claims atomically, verifies OTP, and expires stale claims', async () => {
  const docClient = makeMockDocClient();
  const repo = createDynamoRepo({ tableName: 'blanket-run-state', docClient });

  const initial = await repo.init();
  assert.equal(initial.needs.length, 2);
  assert.equal(initial.stock[0].qtyAvailable, 60);

  const t0 = 1_700_000_000_000;
  const c1 = await repo.claimRun({ needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'A', ttlMs: 60_000, now: t0 });
  assert.ok(c1.run);
  assert.equal(c1.state.stock.find(s => s.id === 'stock-1').qtyAvailable, 10);

  // Expire c1 and verify re-claim of 50 succeeds
  const exp = await repo.expireStale(t0 + 60_000);
  assert.equal(exp.changed, true);
  assert.equal(exp.state.stock.find(s => s.id === 'stock-1').qtyAvailable, 60);

  const c2 = await repo.claimRun({ needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'B', ttlMs: 60_000, now: t0 + 61_000 });
  assert.ok(c2.run);

  const picked = await repo.advanceRun(c2.run.id, 'picked_up', { now: t0 + 62_000 });
  assert.equal(picked.run.status, 'picked_up');

  const badOtp = await repo.advanceRun(c2.run.id, 'delivered', { otp: '0000' === c2.run.otp ? '1111' : '0000' });
  assert.equal(badOtp.status, 403);

  const delivered = await repo.advanceRun(c2.run.id, 'delivered', { otp: c2.run.otp });
  assert.equal(delivered.run.status, 'delivered');
  assert.equal(delivered.state.needs.find(n => n.id === 'need-1').status, 'fulfilled');
  assert.equal(delivered.state.stock.find(s => s.id === 'stock-1').qtyReserved, 0);
  assert.equal(delivered.state.metrics.claimsAutoReleased, 1);
  assert.ok(delivered.state.events.length >= 4);

  const proofSaved = await repo.setProof(c2.run.id, {
    proofUrl: 'https://s3.example.com/p.png',
    proofStorage: 'Amazon S3',
    proofLabels: [{ name: 'Blanket', confidence: 94 }],
    proofVerified: true,
  });
  assert.equal(proofSaved.run.proofVerified, true);
  assert.equal(proofSaved.state.runs.find(r => r.id === c2.run.id).proofLabels[0].name, 'Blanket');
});

test('dynamodb repo maps conditional stock failure to 409 conflict', async () => {
  const docClient = makeMockDocClient();
  // Force TransactionCanceledException on stock update to simulate concurrent race
  const origSend = docClient.send.bind(docClient);
  let forceRace = false;
  docClient.send = async cmd => {
    if (forceRace && cmd.constructor.name === 'TransactWriteCommand') {
      const err = new Error('TransactionCanceledException');
      err.name = 'TransactionCanceledException';
      err.CancellationReasons = [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }, { Code: 'None' }];
      throw err;
    }
    return origSend(cmd);
  };

  const repo = createDynamoRepo({ tableName: 'blanket-run-state', docClient });
  await repo.init();
  forceRace = true;
  const race = await repo.claimRun({ needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'Race' });
  assert.equal(race.status, 409);
  assert.equal(race.state.metrics.claimsBlocked, 1);
  assert.equal(race.state.events[0].type, 'blocked');
});

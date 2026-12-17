import { test } from 'node:test';
import assert from 'node:assert';
import { seed, claimRun, advanceRun, matches } from '../src/store.js';

test('second volunteer cannot claim already-reserved stock', () => {
  const s = seed();
  assert.ok(claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'A' }).run);
  const second = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'B' });
  assert.equal(second.status, 400); // need already fully covered by claim qty cap
  assert.equal(s.stock[0].qtyAvailable, 10);
});
test('delivery updates need and reserved stock', () => {
  const s = seed();
  const { run } = claimRun(s, { needId: 'need-1', stockId: 'stock-1', qty: 50, volunteer: 'A' });
  advanceRun(s, run.id, 'picked_up');
  advanceRun(s, run.id, 'delivered');
  assert.equal(s.needs[0].status, 'fulfilled');
  assert.equal(s.stock[0].qtyReserved, 0);
});
test('high urgency need ranks first with a match', () => {
  const m = matches(seed());
  assert.equal(m[0].needId, 'need-1');
  assert.equal(m[0].match.stock.id, 'stock-1');
});

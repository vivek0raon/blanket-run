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
});

// Atomic claim: in a single Node process this check-and-reserve cannot
// interleave, so two volunteers can never reserve the same blankets.
// (On MongoDB/DynamoDB this becomes a conditional update: qtyAvailable >= qty.)
export function claimRun(state, { needId, stockId, qty, volunteer }) {
  const need = state.needs.find(n => n.id === needId);
  const stock = state.stock.find(s => s.id === stockId);
  if (!need || !stock) return { error: 'Need or stock not found', status: 404 };
  if (need.item !== stock.item) return { error: 'Item mismatch', status: 400 };
  const inFlight = state.runs.filter(r => r.needId === needId && r.status !== 'delivered').reduce((a, r) => a + r.qty, 0);
  const remaining = need.qtyNeeded - need.qtyDelivered - inFlight;
  if (qty <= 0 || qty > remaining) return { error: `Only ${remaining} still needed`, status: 400 };
  if (stock.qtyAvailable < qty) return { error: `Only ${stock.qtyAvailable} available — already claimed`, status: 409 };
  stock.qtyAvailable -= qty;
  stock.qtyReserved += qty;
  const run = { id: `run-${state.runs.length + 1}`, needId, stockId, qty, volunteer: volunteer || 'Volunteer', status: 'claimed', createdAt: new Date().toISOString() };
  state.runs.push(run);
  return { run };
}

export function advanceRun(state, runId, to) {
  const run = state.runs.find(r => r.id === runId);
  if (!run) return { error: 'Run not found', status: 404 };
  const order = ['claimed', 'picked_up', 'delivered'];
  if (order.indexOf(to) !== order.indexOf(run.status) + 1) return { error: `Cannot go ${run.status} -> ${to}`, status: 400 };
  run.status = to;
  if (to === 'delivered') {
    const need = state.needs.find(n => n.id === run.needId);
    const stock = state.stock.find(s => s.id === run.stockId);
    stock.qtyReserved -= run.qty;
    need.qtyDelivered += run.qty;
    if (need.qtyDelivered >= need.qtyNeeded) need.status = 'fulfilled';
  }
  return { run };
}

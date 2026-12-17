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

// Priority: urgency dominates, then how uncovered the need is.
export function priorityScore(need, state) {
  const urgency = { high: 100, medium: 60, low: 30 }[need.urgency] ?? 50;
  const inFlight = state.runs.filter(r => r.needId === need.id && r.status !== 'delivered').reduce((a, r) => a + r.qty, 0);
  const uncovered = Math.max(0, need.qtyNeeded - need.qtyDelivered - inFlight);
  return urgency + Math.round(50 * uncovered / Math.max(1, need.qtyNeeded));
}
export function bestMatch(need, state) {
  return state.stock.filter(s => s.item === need.item && s.qtyAvailable > 0)
    .map(s => ({ stock: s, score: (s.location && need.location && s.location.toLowerCase() === need.location.toLowerCase() ? 40 : 0) + Math.min(40, s.qtyAvailable) }))
    .sort((a, b) => b.score - a.score)[0] || null;
}
export function matches(state) {
  return state.needs.filter(n => n.status === 'open')
    .map(n => ({ needId: n.id, priority: priorityScore(n, state), match: bestMatch(n, state) }))
    .sort((a, b) => b.priority - a.priority);
}

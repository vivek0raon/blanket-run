export const WARMTH_RANK = { light: 1, medium: 2, heavy: 3 };
export const CITY_SPEED_KMH = 20;
export const MIN_ETA_MINUTES = 5;

const KNOWN_COORDS = [
  { keys: ['ranchi station', 'station'], lat: 23.3556, lng: 85.3340, label: 'Ranchi Station' },
  { keys: ['bariatu'], lat: 23.3965, lng: 85.3490, label: 'Bariatu' },
  { keys: ['bit mesra', 'mesra'], lat: 23.4123, lng: 85.4399, label: 'BIT Mesra' },
  { keys: ['lalpur'], lat: 23.3700, lng: 85.3372, label: 'Lalpur' },
  { keys: ['doranda'], lat: 23.3390, lng: 85.3245, label: 'Doranda' },
  { keys: ['kanke'], lat: 23.4140, lng: 85.3180, label: 'Kanke' },
  { keys: ['harmu'], lat: 23.3620, lng: 85.3085, label: 'Harmu' },
  { keys: ['morabadi'], lat: 23.3925, lng: 85.3325, label: 'Morabadi' },
  { keys: ['booty'], lat: 23.3980, lng: 85.3880, label: 'Booty More' },
  { keys: ['hatia'], lat: 23.3210, lng: 85.3120, label: 'Hatia' },
];

export function hasCoords(item) {
  if (!item || item.lat == null || item.lng == null || item.lat === '' || item.lng === '') return false;
  const lat = Number(item.lat);
  const lng = Number(item.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
}

export function resolveCoords(name = '', location = '', lat, lng) {
  if (hasCoords({ lat, lng })) {
    return { lat: Number(lat), lng: Number(lng) };
  }
  const hay = `${name} ${location}`.toLowerCase();
  for (const p of KNOWN_COORDS) {
    if (p.keys.some(k => hay.includes(k))) return { lat: p.lat, lng: p.lng };
  }
  return null;
}

export function haversineKm(a, b) {
  if (!hasCoords(a) || !hasCoords(b)) return null;
  const aLat = Number(a.lat);
  const aLng = Number(a.lng);
  const bLat = Number(b.lat);
  const bLng = Number(b.lng);
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s)) * 10) / 10;
}

export const distanceKm = haversineKm;

// ETA = distance / 20 km/h city speed, rounded to nearest minute, minimum 5 minutes.
export function etaMinutes(km) {
  if (km == null || km === '' || !Number.isFinite(Number(km))) return null;
  return Math.max(MIN_ETA_MINUTES, Math.round((Number(km) / CITY_SPEED_KMH) * 60));
}

export function requiredWarmthForNeed(need, effectiveTempC = 12) {
  if (need.minWarmth && WARMTH_RANK[need.minWarmth]) return need.minWarmth;
  if (effectiveTempC <= 6 || need.urgency === 'high') return 'heavy';
  if (effectiveTempC <= 12 || need.urgency === 'medium') return 'medium';
  return 'light';
}

export function defaultSizeForItem(item) {
  return item === 'blankets' ? 'single' : 'adult';
}

export function isSizeCompatible(needSize, stockSize) {
  if (!needSize || needSize === 'any' || !stockSize || stockSize === 'any') return true;
  return needSize === stockSize;
}

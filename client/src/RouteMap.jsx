import React from 'react';
import { t } from './i18n.js';

const KNOWN_PLACES = [
  { keys: ['ranchi station', 'station'], lat: 23.3556, lng: 85.3340, short: 'Ranchi Station' },
  { keys: ['bariatu'], lat: 23.3965, lng: 85.3490, short: 'Bariatu' },
  { keys: ['bit mesra', 'mesra'], lat: 23.4123, lng: 85.4399, short: 'BIT Mesra' },
  { keys: ['lalpur'], lat: 23.3700, lng: 85.3372, short: 'Lalpur' },
  { keys: ['doranda'], lat: 23.3390, lng: 85.3245, short: 'Doranda' },
  { keys: ['kanke'], lat: 23.4140, lng: 85.3180, short: 'Kanke' },
  { keys: ['harmu'], lat: 23.3620, lng: 85.3085, short: 'Harmu' },
  { keys: ['morabadi'], lat: 23.3925, lng: 85.3325, short: 'Morabadi' },
  { keys: ['booty', 'booty more'], lat: 23.3980, lng: 85.3880, short: 'Booty More' },
  { keys: ['hatia'], lat: 23.3210, lng: 85.3120, short: 'Hatia' },
];

export function resolveCoords(name = '', location = '', lat, lng, fallbackIdx = 0) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (Number.isFinite(nLat) && Number.isFinite(nLng) && (nLat !== 0 || nLng !== 0)) {
    return { lat: nLat, lng: nLng, short: location || name.split(',')[0] || 'Pin' };
  }
  const hay = `${name} ${location}`.toLowerCase();
  for (const p of KNOWN_PLACES) {
    if (p.keys.some(k => hay.includes(k))) return p;
  }
  const offset = ((fallbackIdx % 5) - 2) * 0.012;
  return {
    lat: 23.374 + offset,
    lng: 85.345 + offset * 1.4,
    short: location || name.split(',')[0] || 'Ranchi',
  };
}

function hasExplicitCoords(lat, lng) {
  if (lat == null || lng == null || lat === '' || lng === '') return false;
  const nLat = Number(lat);
  const nLng = Number(lng);
  return Number.isFinite(nLat) && Number.isFinite(nLng) && (nLat !== 0 || nLng !== 0);
}

function haversineKm(a, b) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function calcDistanceEta(a, b) {
  if (!a || !b || !hasExplicitCoords(a.lat, a.lng) || !hasExplicitCoords(b.lat, b.lng)) return null;
  const rawKm = haversineKm(
    { lat: Number(a.lat), lng: Number(a.lng) },
    { lat: Number(b.lat), lng: Number(b.lng) }
  );
  const km = Math.round(rawKm * 10) / 10;
  const etaMin = Math.max(5, Math.round((km / 20) * 60));
  return { km, etaMin };
}

// Auto-fit bounds around [orig, dest] so both short (3km) and long (13km) routes frame cleanly
function projectPair(orig, dest) {
  const pts = orig ? [orig, dest] : [dest];
  const lats = pts.map(p => p.lat);
  const lngs = pts.map(p => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const padLat = Math.max(0.012, (maxLat - minLat) * 0.45);
  const padLng = Math.max(0.018, (maxLng - minLng) * 0.45);
  const bMinLat = minLat - padLat;
  const bMaxLat = maxLat + padLat;
  const bMinLng = minLng - padLng;
  const bMaxLng = maxLng + padLng;

  const proj = pt => ({
    x: Math.max(34, Math.min(286, 30 + ((pt.lng - bMinLng) / (bMaxLng - bMinLng)) * 260)),
    y: Math.max(24, Math.min(108, 108 - ((pt.lat - bMinLat) / (bMaxLat - bMinLat)) * 84)),
  });
  return { dPt: proj(dest), oPt: orig ? proj(orig) : null };
}

export default function RouteMap({ shelterName, shelterLocation, shelterLat, shelterLng, pickupName, pickupLocation, pickupLat, pickupLng, lang = 'en' }) {
  const dest = resolveCoords(shelterName, shelterLocation, shelterLat, shelterLng, 1);
  const orig = pickupName ? resolveCoords(pickupName, pickupLocation, pickupLat, pickupLng, 3) : null;
  const { dPt, oPt } = projectPair(orig, dest);

  const hasDestCoords = hasExplicitCoords(shelterLat, shelterLng);
  const hasBothCoords = Boolean(orig) && hasDestCoords && hasExplicitCoords(pickupLat, pickupLng);
  const km = hasBothCoords ? Math.round(haversineKm(orig, dest) * 10) / 10 : null;
  const mins = km != null ? Math.max(5, Math.round((km / 20) * 60)) : null;
  const mapsUrl = orig
    ? `https://www.google.com/maps/dir/?api=1&origin=${orig.lat},${orig.lng}&destination=${dest.lat},${dest.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${dest.lat},${dest.lng}`;

  // Curved quadratic path between pickup and shelter
  const midX = oPt ? (oPt.x + dPt.x) / 2 : dPt.x;
  const midY = oPt ? Math.min(oPt.y, dPt.y) - 18 : dPt.y;

  // Smart label placement away from edge and away from the other pin
  const destAnchor = dPt.x > 210 ? 'end' : dPt.x < 110 ? 'start' : 'middle';
  const origAnchor = oPt && oPt.x > 210 ? 'end' : oPt && oPt.x < 110 ? 'start' : 'middle';
  const destDy = oPt && dPt.y < oPt.y ? -11 : 17;
  const origDy = oPt && oPt.y < dPt.y ? -11 : 17;

  return (
    <div className="route-map-card">
      <svg className="route-map-svg" viewBox="0 0 320 136" role="img" aria-label={`Map showing ${shelterName}`}>
        <defs>
          <linearGradient id="mapBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#f4f8fc" />
            <stop offset="100%" stopColor="#eaf1f8" />
          </linearGradient>
        </defs>
        <rect width="320" height="136" rx="14" fill="url(#mapBg)" />

        {/* Subtle Ranchi green belts & Subarnarekha contour */}
        <ellipse cx="95" cy="48" rx="34" ry="18" fill="#e2efe8" opacity="0.65" />
        <ellipse cx="255" cy="86" rx="44" ry="24" fill="#e2efe8" opacity="0.55" />
        <path d="M 165 0 Q 190 42 225 68 T 320 105" fill="none" stroke="#cde2f5" strokeWidth="5" strokeLinecap="round" opacity="0.8" />

        {/* Major arterial road grid */}
        <path d="M 0 92 Q 90 86 150 68 T 320 22" fill="none" stroke="#ffffff" strokeWidth="4.5" />
        <path d="M 55 0 Q 75 68 88 136" fill="none" stroke="#ffffff" strokeWidth="4" />
        <path d="M 0 42 Q 115 48 215 62 T 320 74" fill="none" stroke="#ffffff" strokeWidth="2.5" opacity="0.85" />
        <path d="M 140 0 L 118 136" fill="none" stroke="#ffffff" strokeWidth="2.5" opacity="0.85" />

        {/* Route arc */}
        {oPt && (
          <>
            <path
              d={`M ${oPt.x} ${oPt.y} Q ${midX} ${midY} ${dPt.x} ${dPt.y}`}
              fill="none"
              stroke="#f97316"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
            <circle cx={oPt.x} cy={oPt.y} r="8" fill="#f97316" opacity="0.18" />
            <circle cx={oPt.x} cy={oPt.y} r="4.5" fill="#f97316" stroke="#ffffff" strokeWidth="2" />
            <text
              x={oPt.x}
              y={oPt.y + origDy}
              textAnchor={origAnchor}
              className="map-label"
            >
              {orig.short}
            </text>
          </>
        )}

        {/* Destination shelter pin */}
        <circle cx={dPt.x} cy={dPt.y} r="12" fill="#059669" opacity="0.16" />
        <circle cx={dPt.x} cy={dPt.y} r="5.5" fill="#059669" stroke="#ffffff" strokeWidth="2.2" />
        <text
          x={dPt.x}
          y={dPt.y + destDy}
          textAnchor={destAnchor}
          className="map-label dest"
        >
          {dest.short}
        </text>
      </svg>

      <div className="route-map-overlay">
        {(km != null || hasDestCoords) ? (
          <span className="map-chip mono">
            {km != null
              ? `${km.toFixed(1)} km · ~${mins} ${t('minUnit', lang)}`
              : `${dest.lat.toFixed(3)}°N, ${dest.lng.toFixed(3)}°E`}
          </span>
        ) : <span />}
        <a className="map-chip link" href={mapsUrl} target="_blank" rel="noreferrer">
          {t('openOsmMaps', lang)}
        </a>
      </div>
    </div>
  );
}

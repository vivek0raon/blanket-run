import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const PRESETS = [
  { label: 'Ranchi Station', lat: 23.3556, lng: 85.3340 },
  { label: 'Bariatu', lat: 23.3965, lng: 85.3490 },
  { label: 'BIT Mesra', lat: 23.4123, lng: 85.4399 },
  { label: 'Lalpur', lat: 23.3700, lng: 85.3372 },
  { label: 'Doranda', lat: 23.3390, lng: 85.3245 },
  { label: 'Kanke', lat: 23.4140, lng: 85.3180 },
];

const pinIcon = L.divIcon({
  className: 'osm-pin-wrap',
  html: '<div class="osm-pin-dot"></div>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

export default function MapLocationPicker({ location, lat, lng, onChange }) {
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [mapErr, setMapErr] = useState('');

  const curLat = Number.isFinite(Number(lat)) ? Number(lat) : 23.3700;
  const curLng = Number.isFinite(Number(lng)) ? Number(lng) : 85.3372;

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const map = L.map(mapEl.current, { zoomControl: true, attributionControl: true }).setView([curLat, curLng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const marker = L.marker([curLat, curLng], { icon: pinIcon, draggable: true }).addTo(map);
    const commitPoint = async (nextLat, nextLng) => {
      const rLat = Math.round(nextLat * 10000) / 10000;
      const rLng = Math.round(nextLng * 10000) / 10000;
      onChange({ location, lat: rLat, lng: rLng });
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${rLat}&lon=${rLng}`,
          { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(4000) }
        );
        if (res.ok) {
          const data = await res.json();
          const addr = data?.address || {};
          const short = addr.suburb || addr.neighbourhood || addr.road || addr.city || data?.display_name?.split(',')[0];
          if (short) onChange({ location: short, lat: rLat, lng: rLng });
        }
      } catch {
        // Keep manual location text if reverse geocoding is unavailable
      }
    };

    map.on('click', e => {
      marker.setLatLng(e.latlng);
      commitPoint(e.latlng.lat, e.latlng.lng);
    });
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      commitPoint(p.lat, p.lng);
    });

    mapRef.current = map;
    markerRef.current = marker;
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (mapRef.current && markerRef.current && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      markerRef.current.setLatLng([Number(lat), Number(lng)]);
      mapRef.current.panTo([Number(lat), Number(lng)], { animate: true });
    }
  }, [lat, lng]);

  const searchAddress = async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setMapErr('');
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) }
      );
      const list = res.ok ? await res.json() : [];
      if (list.length > 0) {
        const hit = list[0];
        const nextLat = Math.round(Number(hit.lat) * 10000) / 10000;
        const nextLng = Math.round(Number(hit.lon) * 10000) / 10000;
        onChange({ location: q, lat: nextLat, lng: nextLng });
      } else {
        setMapErr('Place not found on OpenStreetMap — click map or choose a quick pin.');
      }
    } catch {
      setMapErr('OpenStreetMap search offline — click map or pick a preset pin.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="osm-picker">
      <div className="osm-search-row">
        <input
          placeholder="Search OpenStreetMap (e.g. Khelgaon, Ranchi)"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); searchAddress(); } }}
        />
        <button type="button" className="secondary" onClick={searchAddress} disabled={searching}>
          {searching ? 'Finding...' : 'Find on map'}
        </button>
      </div>
      <div className="btn-group" style={{ marginBottom: 8 }}>
        {PRESETS.map(p => (
          <button
            key={p.label}
            type="button"
            className="chip-btn"
            onClick={() => onChange({ location: p.label, lat: p.lat, lng: p.lng })}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div ref={mapEl} className="osm-map-box" />
      <div className="row" style={{ marginTop: 6 }}>
        <span className="muted">Click map or drag pin · Area: <b>{location || 'Ranchi'}</b></span>
        <span className="muted mono">{curLat.toFixed(4)}°N, {curLng.toFixed(4)}°E</span>
      </div>
      {mapErr && <p className="muted" style={{ color: 'var(--warn)', marginTop: 4 }}>{mapErr}</p>}
    </div>
  );
}

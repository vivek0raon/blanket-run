import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { calcDistanceEta } from './RouteMap.jsx';
import { t } from './i18n.js';

function isValidCoord(obj) {
  if (!obj || obj.lat == null || obj.lng == null || obj.lat === '' || obj.lng === '') return false;
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const shelterIcon = urgency =>
  L.divIcon({
    className: 'vmap-pin-wrap',
    html: `<div class="vmap-pin ${urgency === 'high' ? 'shelter-high' : 'shelter'}"></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -10],
  });

const hubIcon = L.divIcon({
  className: 'vmap-pin-wrap',
  html: '<div class="vmap-pin hub"></div>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
  popupAnchor: [0, -9],
});

const userIcon = L.divIcon({
  className: 'vmap-pin-wrap',
  html: '<div class="vmap-pin user-loc"></div>',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
  popupAnchor: [0, -10],
});

export default function VolunteerMap({ needs = [], stock = [], matchMap = {}, selectedHubs = {}, lang = 'en' }) {
  const [expanded, setExpanded] = useState(true);
  const [userPos, setUserPos] = useState(null);
  const [locating, setLocating] = useState(false);
  const [geoErr, setGeoErr] = useState('');
  const mapEl = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const userMarkerRef = useRef(null);

  const openNeeds = needs.filter(n => n.status === 'open' && isValidCoord(n));
  const availStock = stock.filter(s => s.qtyAvailable > 0 && isValidCoord(s));
  const hasAnyPins = openNeeds.length > 0 || availStock.length > 0 || Boolean(userPos);

  const locateMe = () => {
    setGeoErr('');
    if (!navigator.geolocation) {
      setGeoErr(t('geoUnavailable', lang));
      return;
    }
    setExpanded(true);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const next = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.min(2000, Math.round(pos.coords.accuracy || 60)),
        };
        setUserPos(next);
        setLocating(false);
        setTimeout(() => {
          if (mapRef.current) {
            mapRef.current.invalidateSize();
            mapRef.current.setView([next.lat, next.lng], Math.max(mapRef.current.getZoom(), 13), { animate: true });
            userMarkerRef.current?.openPopup();
          }
        }, 160);
      },
      () => {
        setLocating(false);
        setGeoErr(t('geoUnavailable', lang));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  useEffect(() => {
    if (!expanded || !mapEl.current || mapRef.current) return;
    const map = L.map(mapEl.current, { zoomControl: true, attributionControl: true }).setView([23.37, 85.34], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;
    setTimeout(() => map.invalidateSize(), 120);
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      userMarkerRef.current = null;
    };
  }, [expanded]);

  useEffect(() => {
    if (!expanded || !mapRef.current || !layerRef.current) return;
    const map = mapRef.current;
    const layer = layerRef.current;
    layer.clearLayers();
    userMarkerRef.current = null;

    const bounds = [];
    const hubById = new Map(availStock.map(s => [s.id, s]));

    for (const s of availStock) {
      const lat = Number(s.lat);
      const lng = Number(s.lng);
      bounds.push([lat, lng]);
      const itemLabel = t(`item.${s.item}`, lang);
      const fromUser = userPos ? calcDistanceEta(userPos, { lat, lng }) : null;
      L.marker([lat, lng], { icon: hubIcon })
        .bindPopup(
          `<div class="vmap-popup">
            <div class="vmap-pop-kind hub">${escapeHtml(t('role.hub', lang))}</div>
            <strong>${escapeHtml(s.point)}</strong>
            <div>${escapeHtml(String(s.qtyAvailable))} ${escapeHtml(itemLabel)} · ${escapeHtml(t(`warmth.${s.warmth || 'medium'}`, lang))}</div>
            ${s.location ? `<div class="vmap-pop-muted">${escapeHtml(s.location)}</div>` : ''}
            ${fromUser ? `<div class="vmap-pop-you">${escapeHtml(t('fromYouLine', lang, { km: fromUser.km, eta: fromUser.etaMin }))}</div>` : ''}
          </div>`
        )
        .addTo(layer);
    }

    for (const n of openNeeds) {
      const lat = Number(n.lat);
      const lng = Number(n.lng);
      bounds.push([lat, lng]);
      const m = matchMap[n.id];
      const candidates = m?.candidates || [];
      const chosen = candidates.find(c => c.stock.id === selectedHubs[n.id]) || m?.match || null;
      const hub = chosen?.stock && hubById.has(chosen.stock.id) ? hubById.get(chosen.stock.id) : null;
      const itemLabel = t(`item.${n.item}`, lang);
      const tempNote = n.forecast?.minTemp24hC != null ? ` · 24h low ${n.forecast.minTemp24hC}°C` : '';
      const fromUser = userPos ? calcDistanceEta(userPos, { lat, lng }) : null;

      if (hub) {
        const dist = calcDistanceEta(hub, n);
        L.polyline(
          [
            [Number(hub.lat), Number(hub.lng)],
            [lat, lng],
          ],
          { color: '#f97316', weight: 2.5, dashArray: '6 5', opacity: 0.78 }
        )
          .bindTooltip(
            dist ? `${dist.km} km · ~${dist.etaMin} ${t('minUnit', lang)}` : `${hub.point} → ${n.shelter}`,
            { sticky: true }
          )
          .addTo(layer);
      }

      L.marker([lat, lng], { icon: shelterIcon(n.urgency) })
        .bindPopup(
          `<div class="vmap-popup">
            <div class="vmap-pop-kind ${n.urgency === 'high' ? 'high' : 'shelter'}">${escapeHtml(t('role.shelter', lang))} · ${escapeHtml(t(`urgency.${n.urgency}`, lang))}</div>
            <strong>${escapeHtml(n.shelter)}</strong>
            <div>${escapeHtml(String(n.qtyDelivered))}/${escapeHtml(String(n.qtyNeeded))} ${escapeHtml(itemLabel)} · ${escapeHtml(t('priorityLabel', lang))} ${escapeHtml(String(m?.priority ?? '—'))}</div>
            <div class="vmap-pop-muted">${escapeHtml(n.location || '')}${escapeHtml(tempNote)}</div>
            ${hub && chosen?.distanceKm != null ? `<div class="vmap-pop-route">→ ${escapeHtml(hub.point)} · ${chosen.distanceKm} km · ~${chosen.etaMin} ${escapeHtml(t('minUnit', lang))}</div>` : ''}
            ${fromUser ? `<div class="vmap-pop-you">${escapeHtml(t('fromYouLine', lang, { km: fromUser.km, eta: fromUser.etaMin }))}</div>` : ''}
          </div>`
        )
        .addTo(layer);
    }

    if (userPos) {
      bounds.push([userPos.lat, userPos.lng]);
      L.circle([userPos.lat, userPos.lng], {
        radius: userPos.accuracy || 60,
        color: '#2563eb',
        weight: 1,
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
      }).addTo(layer);
      userMarkerRef.current = L.marker([userPos.lat, userPos.lng], { icon: userIcon, zIndexOffset: 1000 })
        .bindPopup(`<div class="vmap-popup"><div class="vmap-pop-kind you">${escapeHtml(t('legendYou', lang))}</div><strong>${escapeHtml(t('yourLocationPopup', lang))}</strong></div>`)
        .addTo(layer);
    }

    if (bounds.length === 1) {
      map.setView(bounds[0], 13);
    } else if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    }
  }, [expanded, needs, stock, matchMap, selectedHubs, userPos, lang]);

  if (!hasAnyPins) return null;

  return (
    <section className="card vmap-card">
      <div className="vmap-head">
        <div>
          <h3 style={{ margin: 0 }}>{t('volunteerMapTitle', lang)}</h3>
          <div className="vmap-legend">
            <span><i className="vmap-dot shelter-high" /> {t('legendHighShelter', lang)}</span>
            <span><i className="vmap-dot shelter" /> {t('legendShelter', lang)}</span>
            <span><i className="vmap-dot hub" /> {t('legendHub', lang)}</span>
            {userPos && <span><i className="vmap-dot user-loc" /> {t('legendYou', lang)}</span>}
          </div>
        </div>
        <div className="btn-group vmap-actions">
          <button
            type="button"
            className={`secondary vmap-loc-btn ${userPos ? 'active' : ''}`}
            onClick={locateMe}
            disabled={locating}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <line x1="12" y1="2" x2="12" y2="6" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="2" y1="12" x2="6" y2="12" />
              <line x1="18" y1="12" x2="22" y2="12" />
            </svg>
            {locating ? t('locating', lang) : t('btnYourLocation', lang)}
          </button>
          <button type="button" className="secondary" onClick={() => setExpanded(e => !e)}>
            {expanded ? t('hideMap', lang) : t('showMap', lang)}
          </button>
        </div>
      </div>
      {geoErr && <p className="muted" style={{ color: 'var(--danger)', marginTop: 8 }}>{geoErr}</p>}
      {expanded && <div ref={mapEl} className="vmap-canvas" aria-label={t('volunteerMapTitle', lang)} />}
    </section>
  );
}

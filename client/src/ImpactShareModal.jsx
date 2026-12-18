import React, { useState } from 'react';
import { t } from './i18n.js';

const LIVE_URL = 'https://blanket-run.52.200.26.66.sslip.io';

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function renderImpactCanvas({
  city,
  weatherText,
  dateLabel,
  headline,
  stats,
  footerBrand,
  brandShort,
  liveUrl,
  coldWave,
}) {
  const W = 1080;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Deep winter night background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070f1e');
  bg.addColorStop(0.55, '#0e1d36');
  bg.addColorStop(1, '#142a47');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient coral + frost radial glows
  const glowFrost = ctx.createRadialGradient(880, 180, 20, 880, 180, 420);
  glowFrost.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
  glowFrost.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glowFrost;
  ctx.fillRect(0, 0, W, H);

  const glowWarm = ctx.createRadialGradient(180, 920, 20, 180, 920, 440);
  glowWarm.addColorStop(0, 'rgba(249, 115, 22, 0.20)');
  glowWarm.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = glowWarm;
  ctx.fillRect(0, 0, W, H);

  // Subtle snow/star particles
  const dots = [
    [130, 140, 2], [290, 90, 1.5], [760, 110, 2.5], [940, 260, 2],
    [870, 410, 1.5], [100, 520, 2], [970, 740, 2], [190, 830, 1.5],
    [620, 160, 1.5], [460, 70, 2], [910, 900, 2],
  ];
  ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
  for (const [dx, dy, dr] of dots) {
    ctx.beginPath();
    ctx.arc(dx, dy, dr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Outer frame card
  roundRectPath(ctx, 56, 56, W - 112, H - 112, 42);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  const fontStack = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";

  // Top brand badge [R] + Raahat + Date
  roundRectPath(ctx, 108, 108, 64, 64, 18);
  const badgeGrad = ctx.createLinearGradient(108, 108, 172, 172);
  badgeGrad.addColorStop(0, '#ff7e29');
  badgeGrad.addColorStop(1, '#ef4444');
  ctx.fillStyle = badgeGrad;
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 34px ${fontStack}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText('R', 140, 141);

  ctx.textAlign = 'left';
  ctx.font = `700 34px ${fontStack}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(brandShort, 192, 130);

  ctx.font = `500 22px ${fontStack}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(dateLabel, 192, 162);

  // Weather + cold-wave pill top-right
  ctx.font = `600 22px ${fontStack}`;
  const pillPad = 24;
  const pillW = Math.min(400, ctx.measureText(weatherText).width + pillPad * 2);
  const pillX = W - 108 - pillW;
  roundRectPath(ctx, pillX, 114, pillW, 50, 25);
  ctx.fillStyle = coldWave ? 'rgba(56, 189, 248, 0.18)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = coldWave ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = coldWave ? '#7dd3fc' : '#e2e8f0';
  ctx.textAlign = 'center';
  ctx.fillText(weatherText, pillX + pillW / 2, 140);

  // Headline: "Tonight in Ranchi"
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 58px ${fontStack}`;
  ctx.fillText(headline, 108, 258);

  // Accent bar under headline
  const barGrad = ctx.createLinearGradient(108, 304, 248, 304);
  barGrad.addColorStop(0, '#ff7e29');
  barGrad.addColorStop(1, '#38bdf8');
  roundRectPath(ctx, 108, 304, 140, 6, 3);
  ctx.fillStyle = barGrad;
  ctx.fill();

  // 2x2 KPI Grid
  const cardW = 416;
  const cardH = 236;
  const gap = 32;
  const startX = 108;
  const startY = 358;

  stats.forEach((st, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const cx = startX + col * (cardW + gap);
    const cy = startY + row * (cardH + gap);

    roundRectPath(ctx, cx, cy, cardW, cardH, 28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = idx === 0 ? 'rgba(249, 115, 22, 0.45)' : 'rgba(255, 255, 255, 0.12)';
    ctx.stroke();

    ctx.fillStyle = st.accent;
    ctx.font = `700 84px ${fontStack}`;
    ctx.textAlign = 'left';
    ctx.fillText(String(st.value), cx + 34, cy + 96);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 26px ${fontStack}`;
    ctx.fillText(st.label, cx + 34, cy + 178);
  });

  // Footer divider + branding + live URL
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(108, 898);
  ctx.lineTo(W - 108, 898);
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 28px ${fontStack}`;
  ctx.fillText(footerBrand, 108, 946);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = `500 23px ${fontStack}`;
  ctx.fillText(liveUrl, 108, 984);

  return canvas.toDataURL('image/png');
}

export default function ImpactShareModal({ open, onClose, state, lang = 'en' }) {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  if (!open) return null;

  const city = state.weather?.city || 'Ranchi';
  const tempC = state.weather?.tempC ?? 12;
  const coldWave = tempC <= (state.weather?.coldWaveThresholdC ?? 8);
  const itemsDelivered = (state.needs || []).reduce((a, n) => a + (Number(n.qtyDelivered) || 0), 0);
  const sheltersServed = new Set(
    (state.needs || []).filter(n => (Number(n.qtyDelivered) || 0) > 0).map(n => n.shelter)
  ).size;
  const claimsBlocked = state.metrics?.claimsBlocked ?? 0;
  const claimsAutoReleased = state.metrics?.claimsAutoReleased ?? 0;
  const dateLabel = new Date().toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const weatherText = coldWave
    ? t('coldWaveActive', lang, { temp: tempC })
    : t('impactWinterNight', lang, { temp: tempC });
  const headline = t('impactTonightIn', lang, { city });
  const footerBrand = t('impactFooterBrand', lang);
  const brandShort = t('brandName', lang);

  const stats = [
    { value: itemsDelivered, label: t('impactItemsDelivered', lang), accent: '#fb923c' },
    { value: sheltersServed, label: t('impactSheltersServed', lang), accent: '#34d399' },
    { value: claimsBlocked, label: t('impactDoubleBlocked', lang), accent: '#38bdf8' },
    { value: claimsAutoReleased, label: t('impactAutoReleased', lang), accent: '#fbbf24' },
  ];

  const shelterWord = sheltersServed === 1 ? t('impactShelterOne', lang) : t('impactShelterMany', lang);
  const summaryText = t('impactSummary', lang, {
    items: itemsDelivered,
    shelters: sheltersServed,
    shelterWord,
    city,
    blocked: claimsBlocked,
    released: claimsAutoReleased,
    url: LIVE_URL,
  });

  const handleDownloadPng = () => {
    const dataUrl = renderImpactCanvas({
      city,
      weatherText,
      dateLabel,
      headline,
      stats,
      footerBrand,
      brandShort,
      liveUrl: LIVE_URL,
      coldWave,
    });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `raahat-impact-${new Date().toISOString().slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2500);
  };

  const handleCopyText = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summaryText);
      } else {
        throw new Error('fallback');
      }
    } catch {
      const ta = document.createElement('textarea');
      ta.value = summaryText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const waUrl = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;

  return (
    <div
      className="cam-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('shareImpact', lang)}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card impact-modal">
        <div className="impact-card-preview">
          <div className="impact-card-head">
            <div className="impact-brand-row">
              <div className="rail-logo" style={{ width: 34, height: 34, margin: 0, fontSize: 15 }}>R</div>
              <div>
                <div className="impact-brand-name">{brandShort}</div>
                <div className="impact-date">{dateLabel}</div>
              </div>
            </div>
            <span className={`impact-temp-pill ${coldWave ? 'cold' : ''}`}>{weatherText}</span>
          </div>

          <h2 className="impact-headline">{headline}</h2>
          <div className="impact-accent-bar" />

          <div className="impact-grid">
            {stats.map(st => (
              <div key={st.label} className="impact-stat">
                <div className="impact-stat-val" style={{ color: st.accent }}>{st.value}</div>
                <div className="impact-stat-lbl">{st.label}</div>
              </div>
            ))}
          </div>

          <div className="impact-card-footer">
            <div className="impact-footer-title">{footerBrand}</div>
            <div className="impact-footer-url">{LIVE_URL}</div>
          </div>
        </div>

        <p className="impact-summary-preview muted">{summaryText}</p>

        <div className="impact-actions">
          <button type="button" onClick={handleDownloadPng}>
            {downloaded ? t('btnPngSaved', lang) : t('btnDownloadPng', lang)}
          </button>
          <button type="button" className="secondary" onClick={handleCopyText}>
            {copied ? t('btnSummaryCopied', lang) : t('btnCopySummary', lang)}
          </button>
          <a className="impact-wa-btn" href={waUrl} target="_blank" rel="noreferrer">
            {t('btnShareWhatsapp', lang)}
          </a>
          <button type="button" className="ghost" onClick={onClose}>
            {t('close', lang)}
          </button>
        </div>
      </div>
    </div>
  );
}

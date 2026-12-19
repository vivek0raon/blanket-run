import React, { useEffect, useState } from 'react';
import { t } from './i18n.js';

export default function DemoControlsModal({
  open,
  onClose,
  state,
  tempC,
  ttlMs,
  onSimulateWeather,
  onLiveWeather,
  onSetTtl,
  onResetScope,
  lang = 'en',
}) {
  const [target, setTarget] = useState('all');
  const [draftTemp, setDraftTemp] = useState(tempC);
  const [confirmScope, setConfirmScope] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!open) {
      setConfirmScope(null);
      setFeedback('');
      return;
    }
    if (target === 'all') {
      setDraftTemp(tempC);
    } else {
      const n = (state.needs || []).find(x => x.id === target);
      if (n) setDraftTemp(Math.round(n.forecast?.minTemp24hC ?? tempC));
      else setTarget('all');
    }
  }, [open, target, tempC, state.needs]);

  if (!open) return null;

  const openNeeds = (state.needs || []).filter(n => n.status === 'open');

  const runAction = async (fn, okText) => {
    setBusy(true);
    setFeedback('');
    try {
      await fn();
      if (okText) setFeedback(okText);
    } finally {
      setBusy(false);
    }
  };

  const applyTemp = value => {
    const num = Number(value);
    setDraftTemp(num);
    const body = target === 'all' ? { tempC: num } : { tempC: num, needId: target };
    const chosenName = target === 'all'
      ? (state.weather?.city || 'Ranchi')
      : (openNeeds.find(n => n.id === target)?.shelter || 'Shelter');
    runAction(
      () => onSimulateWeather(body),
      t('demoTempApplied', lang, { place: chosenName, temp: num })
    );
  };

  const resetOptions = [
    {
      scope: 'runs',
      title: t('resetRunsTitle', lang),
      desc: t('resetRunsDesc', lang),
      tone: 'warn',
    },
    {
      scope: 'needs',
      title: t('resetNeedsTitle', lang),
      desc: t('resetNeedsDesc', lang),
      tone: 'warn',
    },
    {
      scope: 'stock',
      title: t('resetStockTitle', lang),
      desc: t('resetStockDesc', lang),
      tone: 'warn',
    },
    {
      scope: 'all',
      title: t('resetAllTitle', lang),
      desc: t('resetAllDesc', lang),
      tone: 'danger',
    },
  ];

  const handleConfirmReset = scope => {
    setConfirmScope(null);
    runAction(() => onResetScope(scope), t('demoResetDone', lang));
  };

  return (
    <div
      className="cam-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('demoControls', lang)}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card demo-modal">
        <div className="row" style={{ marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0 }}>{t('demoControls', lang)}</h3>
            <p className="muted">{t('demoModalSubtitle', lang)}</p>
          </div>
          <button type="button" className="ghost" onClick={onClose}>{t('close', lang)}</button>
        </div>

        {feedback && <p className="notice success" style={{ marginBottom: 12 }}>✓ {feedback}</p>}

        {/* Section 1: City-wide or Per-shelter Temperature Simulation */}
        <div className="demo-section">
          <div className="demo-sec-title">{t('demoTempSection', lang)}</div>
          <label className="demo-label" htmlFor="demo-weather-target">{t('demoTargetLabel', lang)}</label>
          <select
            id="demo-weather-target"
            className="hub-select"
            value={target}
            onChange={e => setTarget(e.target.value)}
          >
            <option value="all">{t('demoAllShelters', lang, { city: state.weather?.city || 'Ranchi' })}</option>
            {openNeeds.map(n => (
              <option key={n.id} value={n.id}>
                {n.shelter}{n.location ? ` (${n.location})` : ''}
              </option>
            ))}
          </select>

          <div className="demo-slider-row">
            <input
              type="range"
              min="-2"
              max="20"
              step="1"
              value={draftTemp}
              onChange={e => setDraftTemp(Number(e.target.value))}
            />
            <span className="demo-temp-readout mono">{draftTemp}°C</span>
          </div>

          <div className="btn-group">
            <button type="button" disabled={busy} onClick={() => applyTemp(draftTemp)}>
              {t('demoApplyTemp', lang)}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => applyTemp(20)}>{t('mild20', lang)}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => applyTemp(4)}>{t('coldWave4', lang)}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => applyTemp(0)}>{t('freeze0', lang)}</button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => runAction(() => onLiveWeather(), t('demoLiveSynced', lang))}
            >
              {t('liveRanchi', lang)}
            </button>
          </div>
        </div>

        {/* Section 2: Pickup Expiry Window */}
        <div className="demo-section">
          <div className="demo-sec-title">
            {t('expiryWindowLabel', lang, { window: ttlMs >= 60000 ? `${Math.round(ttlMs / 60000)}m` : `${Math.round(ttlMs / 1000)}s` })}
          </div>
          <div className="btn-group">
            <button type="button" className={ttlMs === 900000 ? 'dark' : 'secondary'} disabled={busy} onClick={() => runAction(() => onSetTtl(900000), t('demoTtlUpdated', lang))}>{t('win15m', lang)}</button>
            <button type="button" className={ttlMs === 30000 ? 'dark' : 'secondary'} disabled={busy} onClick={() => runAction(() => onSetTtl(30000), t('demoTtlUpdated', lang))}>{t('win30s', lang)}</button>
            <button type="button" className={ttlMs === 10000 ? 'dark' : 'secondary'} disabled={busy} onClick={() => runAction(() => onSetTtl(10000), t('demoTtlUpdated', lang))}>{t('win10s', lang)}</button>
          </div>
        </div>

        {/* Section 3: Scoped Safe Resets with inline 2-step confirmation */}
        <div className="demo-section">
          <div className="demo-sec-title">{t('demoResetSection', lang)}</div>
          <div className="demo-reset-grid">
            {resetOptions.map(opt => {
              const isConfirming = confirmScope === opt.scope;
              return (
                <div key={opt.scope} className={`demo-reset-row ${opt.tone}`}>
                  <div className="demo-reset-info">
                    <strong>{opt.title}</strong>
                    <span className="muted">{opt.desc}</span>
                  </div>
                  {isConfirming ? (
                    <div className="btn-group" style={{ flexWrap: 'nowrap' }}>
                      <button
                        type="button"
                        className={opt.tone === 'danger' ? 'demo-danger-btn' : 'dark'}
                        disabled={busy}
                        onClick={() => handleConfirmReset(opt.scope)}
                      >
                        {t('demoConfirm', lang)}
                      </button>
                      <button type="button" className="ghost" disabled={busy} onClick={() => setConfirmScope(null)}>
                        {t('demoCancel', lang)}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={opt.tone === 'danger' ? 'demo-danger-outline' : 'secondary'}
                      disabled={busy}
                      onClick={() => setConfirmScope(opt.scope)}
                    >
                      {t('demoResetBtn', lang)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

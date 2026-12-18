import React, { useEffect, useRef, useState } from 'react';
import { t } from './i18n.js';

const CameraIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
    <circle cx="12" cy="13" r="4" />
  </svg>
);

const UploadIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);

function fileToDataUrl(file, onDataUrl) {
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    const raw = r.result;
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      onDataUrl(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => onDataUrl(raw);
    img.src = raw;
  };
  r.readAsDataURL(file);
}

export default function CameraButton({ onCapture, cameraLabel, uploadLabel, disabled = false, lang = 'en' }) {
  const camText = cameraLabel || t('cameraProof', lang);
  const upText = uploadLabel || t('uploadPhoto', lang);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [facing, setFacing] = useState('environment');
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const nativeCamRef = useRef(null);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    let cancelled = false;
    setErr('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setOpen(false);
      nativeCamRef.current?.click();
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false })
      .then(stream => {
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
      })
      .catch(() => {
        setErr(t('camBlockedErr', lang));
      });
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [open, facing]);

  const handleCameraClick = () => {
    if (disabled) return;
    // On mobile over plain HTTP, navigator.mediaDevices is undefined -> trigger native capture input
    if (!navigator.mediaDevices?.getUserMedia) {
      nativeCamRef.current?.click();
      return;
    }
    setOpen(true);
  };

  const snapPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const maxW = 1280;
    const scale = Math.min(1, maxW / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    setOpen(false);
    stopStream();
    onCapture(dataUrl);
  };

  return (
    <>
      <div className="media-actions">
        <button type="button" className="upload-link btn-like" onClick={handleCameraClick} disabled={disabled}>
          <CameraIcon /> {camText}
        </button>
        <label className="upload-link">
          <UploadIcon /> {upText}
          <input
            type="file"
            accept="image/*"
            disabled={disabled}
            onChange={e => {
              fileToDataUrl(e.target.files[0], onCapture);
              e.target.value = '';
            }}
          />
        </label>
        <input
          ref={nativeCamRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={e => {
            fileToDataUrl(e.target.files[0], onCapture);
            e.target.value = '';
          }}
        />
      </div>

      {open && (
        <div className="cam-backdrop" role="dialog" aria-modal="true" aria-label="Camera capture">
          <div className="card cam-modal">
            <div className="row" style={{ marginBottom: 10 }}>
              <h3>{t('takePhoto', lang)}</h3>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>{t('close', lang)}</button>
            </div>
            {err ? (
              <div className="stack">
                <p className="muted" style={{ color: 'var(--danger)' }}>{err}</p>
                <button type="button" className="secondary" onClick={() => { setOpen(false); nativeCamRef.current?.click(); }}>
                  {t('openDeviceCam', lang)}
                </button>
              </div>
            ) : (
              <>
                <video ref={videoRef} autoPlay playsInline muted className="cam-video" />
                <div className="row" style={{ marginTop: 12 }}>
                  <button type="button" className="secondary" onClick={() => setFacing(f => (f === 'environment' ? 'user' : 'environment'))}>
                    {t('flipCamera', lang)}
                  </button>
                  <button type="button" onClick={snapPhoto}>{t('capturePhoto', lang)}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

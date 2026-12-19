import React, { useId } from 'react';

export default function RaahatLogo({ size = 38, className = '' }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role="img"
      aria-label="Raahat logo"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fb923c" />
          <stop offset="52%" stopColor="#ea580c" />
          <stop offset="100%" stopColor="#dc2626" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill={`url(#${gradId})`} />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="17.25" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />

      {/* Folded warm blanket mark */}
      <g>
        <rect x="14" y="18" width="36" height="12" rx="6" fill="#fffaf5" />
        <rect x="14" y="34" width="36" height="12" rx="6" fill="#fffaf5" />
        <rect x="14" y="18" width="12" height="28" rx="6" fill="#fffaf5" />
        {/* Warm inner fold crease */}
        <rect x="26" y="30" width="24" height="4" rx="2" fill="#ea580c" opacity="0.9" />
      </g>

      {/* Crisp winter snowflake star on top-right */}
      <g stroke="#ea580c" strokeWidth="2.1" strokeLinecap="round">
        <line x1="40.5" y1="20.4" x2="40.5" y2="27.6" />
        <line x1="37.4" y1="22.2" x2="43.6" y2="25.8" />
        <line x1="43.6" y1="22.2" x2="37.4" y2="25.8" />
      </g>
    </svg>
  );
}

import { useId } from "react";

/* Hand-built geometric folk-art ornaments (truck-art / block-print inspired)
   used across the auth pages and workspace shell. Everything inherits
   currentColor so each context can tint the motif. */

export function FolkMandala({ className = "" }) {
  return (
    <svg className={className} viewBox="0 0 440 440" fill="none" aria-hidden="true">
      <circle cx="220" cy="220" r="212" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
      <circle cx="220" cy="220" r="202" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="3 8" />
      <circle cx="220" cy="220" r="182" stroke="currentColor" strokeOpacity="0.35" />
      {Array.from({ length: 16 }).map((_, index) => (
        <g key={`petal-${index}`} transform={`rotate(${index * 22.5} 220 220)`}>
          <path
            d="M220 30 C234 58 234 86 220 108 C206 86 206 58 220 30Z"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path d="M220 118 L229 132 L220 146 L211 132 Z" fill="currentColor" fillOpacity="0.28" />
        </g>
      ))}
      {Array.from({ length: 8 }).map((_, index) => (
        <g key={`leaf-${index}`} transform={`rotate(${index * 45} 220 220)`}>
          <path
            d="M220 132 C246 154 250 182 220 204 C190 182 194 154 220 132Z"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeOpacity="0.6"
            strokeWidth="1.5"
          />
          <path d="M220 146 V194" stroke="currentColor" strokeOpacity="0.5" />
        </g>
      ))}
      <circle cx="220" cy="220" r="84" stroke="currentColor" strokeOpacity="0.55" />
      <circle cx="220" cy="220" r="72" stroke="currentColor" strokeOpacity="0.35" strokeDasharray="2 7" />
      {Array.from({ length: 8 }).map((_, index) => (
        <g key={`inner-${index}`} transform={`rotate(${index * 45} 220 220)`}>
          <path d="M220 168 L229 192 L220 216 L211 192 Z" stroke="currentColor" strokeOpacity="0.65" />
        </g>
      ))}
      <circle cx="220" cy="220" r="30" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.7" />
      <circle cx="220" cy="220" r="11" fill="currentColor" fillOpacity="0.65" />
    </svg>
  );
}

export function FolkTrim({ className = "", height = 16 }) {
  const rawId = useId();
  const patternId = `folk-trim-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      className={className}
      width="100%"
      height={height}
      aria-hidden="true"
      style={{ display: "block" }}
      focusable="false"
    >
      <defs>
        <pattern id={patternId} width="40" height="16" patternUnits="userSpaceOnUse">
          <path d="M0 8 H8 M32 8 H40" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M20 2 L28 8 L20 14 L12 8 Z" stroke="currentColor" strokeWidth="1.4" fill="none" />
          <circle cx="20" cy="8" r="2" fill="currentColor" />
          <circle cx="6" cy="8" r="1.3" fill="currentColor" />
          <circle cx="34" cy="8" r="1.3" fill="currentColor" />
        </pattern>
      </defs>
      <rect width="100%" height={height} fill={`url(#${patternId})`} />
    </svg>
  );
}

export function FolkStar({ size = 22, className = "" }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M12 1.5 L14.6 8.2 L21.5 6.5 L16.9 12 L21.5 17.5 L14.6 15.8 L12 22.5 L9.4 15.8 L2.5 17.5 L7.1 12 L2.5 6.5 L9.4 8.2 Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.1" fill="currentColor" />
    </svg>
  );
}

export function AforeInverterGlyph({
  x,
  y,
  scale = 1,
  statusColor,
}: {
  x: number;
  y: number;
  scale?: number;
  statusColor: string;
}) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} aria-hidden="true">
      {/* Main Afore chassis */}
      <rect x="2" y="1" width="44" height="48" rx="5" fill="#e6edf5" stroke="rgba(0, 240, 255, 0.45)" strokeWidth="1.2" />
      {/* Top red Afore sunburst */}
      <g fill="#e11d48">
        <rect x="23" y="4.5" width="1.8" height="4.2" rx="0.9" />
        <rect x="19.5" y="5.4" width="1.7" height="4" rx="0.8" transform="rotate(-24 20.3 7.4)" />
        <rect x="26.8" y="5.4" width="1.7" height="4" rx="0.8" transform="rotate(24 27.6 7.4)" />
        <rect x="16.5" y="7.4" width="1.6" height="3.8" rx="0.8" transform="rotate(-48 17.3 9.3)" />
        <rect x="29.9" y="7.4" width="1.6" height="3.8" rx="0.8" transform="rotate(48 30.7 9.3)" />
      </g>
      {/* Afore wordmark */}
      <text x="24" y="16.5" textAnchor="middle" fill="#0f172a" fontSize="6.5" fontWeight="900" letterSpacing="0.02em">
        Afore
      </text>
      {/* Dark control bezel + live status LCD */}
      <rect x="13.5" y="21" width="21" height="10" rx="2" fill="#0b111a" />
      <rect x="18" y="24.2" width="12" height="3.6" rx="0.7" fill={statusColor} opacity="0.92" />
      {/* Lower cover seam */}
      <line x1="2.5" y1="36.5" x2="45.5" y2="36.5" stroke="#94a3b8" strokeWidth="0.9" />
      {/* 4 bottom cable glands */}
      <rect x="8.5" y="49" width="4.2" height="4" rx="1" fill="#1e293b" />
      <rect x="16.5" y="49" width="4.2" height="4" rx="1" fill="#1e293b" />
      <rect x="27.3" y="49" width="4.2" height="4" rx="1" fill="#1e293b" />
      <rect x="35.3" y="49" width="4.2" height="4" rx="1" fill="#1e293b" />
    </g>
  );
}

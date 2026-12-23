/** The Velis: two tanks side by side behind one front. Water glows when it is heated and stays lit when it is hot. */
export function HeaterTank({ heating, full, on, height = 230 }: { heating: boolean; full: boolean; on: boolean | null; height?: number }) {
  const lit = heating || full;
  return (
    <svg
      className={`wh-tank ${heating ? "wh-tank-heating" : ""}`}
      viewBox="0 0 120 230"
      height={height}
      role="img"
      aria-label={`Scaldabagno ${on == null ? "non raggiungibile" : heating ? "in riscaldamento" : full ? "con acqua calda" : on ? "acceso, fermo" : "spento"}`}
    >
      <defs>
        <linearGradient id="wh-water" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="var(--heat-color)" stopOpacity={lit ? 0.95 : 0.16} />
          <stop offset="100%" stopColor="var(--heat-color)" stopOpacity={full ? 0.75 : lit ? 0.3 : 0.06} />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="112" height="222" rx="13" fill="var(--bg-inset)" stroke={lit ? "var(--heat-color)" : "var(--border-strong)"} strokeWidth="2" />
      {[16, 64].map((x) => (
        <g key={x}>
          <rect x={x} y="18" width="40" height="164" rx="17" fill="url(#wh-water)" stroke="var(--heat-color)" strokeOpacity={lit ? 0.8 : 0.3} strokeWidth="1.5" />
          <path d={`M${x + 20} 176V130`} stroke="var(--heat-color)" strokeOpacity={heating ? 1 : 0.35} strokeWidth="4" strokeLinecap="round" className="wh-element" />
          {heating && [0, 1, 2].map((i) => (
            <circle key={i} cx={x + 11 + i * 9} cy="168" r={2 + (i % 2)} fill="white" fillOpacity=".7" className="wh-bubble" style={{ animationDelay: `${i * 0.7 + (x > 20 ? 0.35 : 0)}s` }} />
          ))}
        </g>
      ))}
      <rect x="16" y="194" width="88" height="20" rx="6" fill="var(--bg-canvas)" stroke="var(--border-strong)" />
      <circle cx="27" cy="204" r="3.5" fill={on ? "var(--battery-color)" : on == null ? "var(--missing-grey)" : "var(--text-muted)"} />
      <path d="M38 204H96" stroke={lit ? "var(--heat-color)" : "var(--missing-grey)"} strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

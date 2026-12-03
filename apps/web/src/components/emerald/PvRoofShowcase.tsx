import type { TelemetryLive } from "../PowerFlow";
import { fmtNum } from "../../lib/format";
import { AnimatedNumber } from "./AnimatedNumber";

interface Props {
  telemetry: TelemetryLive | null;
  pvTodayKwh?: number | null;
  deadbandW?: number;
}

function fmtPowerCompact(w: number | null | undefined, deadband = 20): { num: string; unit: string } {
  if (w == null || !Number.isFinite(w)) return { num: "N/D", unit: "" };
  const abs = Math.abs(w);
  if (abs <= deadband) return { num: "0", unit: "W" };
  if (abs >= 1000) {
    return {
      num: new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs / 1000),
      unit: "kW",
    };
  }
  return { num: String(Math.round(abs)), unit: "W" };
}

function SolarPanelColumn({
  points,
  rows = 6,
  glow,
  gradId,
}: {
  // Quad corners: topLeft, topRight, bottomRight, bottomLeft
  points: [[number, number], [number, number], [number, number], [number, number]];
  rows?: number;
  glow: number;
  gradId: string;
}) {
  const [tl, tr, br, bl] = points;
  const poly = `${tl[0]},${tl[1]} ${tr[0]},${tr[1]} ${br[0]},${br[1]} ${bl[0]},${bl[1]}`;

  const lerp = (a: [number, number], b: [number, number], t: number): [number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
  ];

  // Center vertical divider line (2 cells wide per column)
  const midTop = lerp(tl, tr, 0.5);
  const midBot = lerp(bl, br, 0.5);

  const rowLines = Array.from({ length: rows - 1 }, (_, i) => {
    const t = (i + 1) / rows;
    return [lerp(tl, bl, t), lerp(tr, br, t)] as const;
  });

  const borderColor = glow > 0.08 ? `rgba(251, 191, 36, ${(0.35 + glow * 0.6).toFixed(2)})` : "rgba(148, 163, 184, 0.35)";
  const gridColor = glow > 0.08 ? `rgba(254, 243, 199, ${(0.18 + glow * 0.28).toFixed(2)})` : "rgba(148, 163, 184, 0.16)";

  return (
    <g>
      {/* Base photovoltaic dark glass */}
      <polygon points={poly} fill={`url(#${gradId})`} stroke={borderColor} strokeWidth={glow > 0.08 ? 1.5 : 1.1} />
      {/* Active golden sunlight sheen proportional to string output */}
      {glow > 0.04 && (
        <polygon
          points={poly}
          fill="#fbbf24"
          opacity={Number((0.08 + glow * 0.34).toFixed(2))}
        />
      )}
      {/* Cell grid */}
      <line x1={midTop[0]} y1={midTop[1]} x2={midBot[0]} y2={midBot[1]} stroke={gridColor} strokeWidth="0.7" />
      {rowLines.map(([a, b], idx) => (
        <line key={idx} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={gridColor} strokeWidth="0.85" />
      ))}
    </g>
  );
}

export function PvRoofShowcase({ telemetry, pvTodayKwh, deadbandW = 20 }: Props) {
  const isStale = Boolean(telemetry?.stale);
  const pvTotal = !isStale ? (telemetry?.pv_w ?? null) : null;
  // PV1 = West slope (left in roof view), PV2 = East slope (right in roof view)
  const westW = !isStale ? (telemetry?.pv1_w ?? null) : null;
  const westV = !isStale ? (telemetry?.pv1_v ?? null) : null;
  const westA = !isStale ? (telemetry?.pv1_a ?? null) : null;
  const eastW = !isStale ? (telemetry?.pv2_w ?? null) : null;
  const eastV = !isStale ? (telemetry?.pv2_v ?? null) : null;
  const eastA = !isStale ? (telemetry?.pv2_a ?? null) : null;

  const stringDeadbandW = Math.min(deadbandW, 2);
  const westPos = Math.max(0, westW ?? 0);
  const eastPos = Math.max(0, eastW ?? 0);
  const sumStrings = westPos + eastPos;
  const westPct = sumStrings > stringDeadbandW ? Math.round((westPos / sumStrings) * 100) : 0;
  const eastPct = sumStrings > stringDeadbandW ? 100 - westPct : 0;

  const westGlow = westPos > stringDeadbandW ? Math.min(1, 0.16 + westPos / 2200) : 0;
  const eastGlow = eastPos > stringDeadbandW ? Math.min(1, 0.16 + eastPos / 2200) : 0;

  const totalFmt = fmtPowerCompact(pvTotal, deadbandW);
  const westFmt = fmtPowerCompact(westW, stringDeadbandW);
  const eastFmt = fmtPowerCompact(eastW, stringDeadbandW);

  const renderAnimatedPower = (w: number | null, fmt: { num: string; unit: string }, db: number) => {
    if (w == null || !Number.isFinite(w)) return <>{fmt.num}</>;
    const abs = Math.abs(w);
    if (abs <= db) return <>0</>;
    if (abs >= 1000) return <AnimatedNumber value={abs / 1000} decimals={2} />;
    return <AnimatedNumber value={Math.round(abs)} decimals={0} />;
  };

  return (
    <div className="em-pv-showcase">
      {/* Compact total hero bar */}
      <div className="em-pv-hero-bar">
        <div className="em-pv-hero-left">
          <span className="em-pv-sun-badge" aria-hidden="true">☀</span>
          <div>
            <div className="em-pv-hero-k">Produzione Fotovoltaica</div>
            <div className="em-pv-hero-v em-num-tech">
              {renderAnimatedPower(pvTotal, totalFmt, deadbandW)}
              {totalFmt.unit && <span className="em-pv-hero-unit"> {totalFmt.unit}</span>}
            </div>
          </div>
        </div>
        {pvTodayKwh != null && Number.isFinite(pvTodayKwh) && (
          <div className="em-pv-today-chip">
            <span className="em-pv-today-k">Oggi</span>
            <strong className="em-num-tech">
              {new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(pvTodayKwh)} kWh
            </strong>
          </div>
        )}
      </div>

      {/* Isometric Stylized Roof Scene + Glassmorphism Callouts */}
      <div className="em-pv-stage">
        {/* West Slope Callout (Left -> PV1) */}
        <div className={`em-pv-callout em-pv-callout-west ${westGlow > 0 ? "active" : ""}`}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill">OVEST · PV1</span>
            {sumStrings > stringDeadbandW && <span className="em-pv-share mono">{westPct}%</span>}
          </div>
          <div className="em-pv-callout-val em-num-tech">
            {renderAnimatedPower(westW, westFmt, stringDeadbandW)}
            {westFmt.unit && <span className="em-pv-callout-unit"> {westFmt.unit}</span>}
          </div>
          <div className="em-pv-callout-meta mono">
            {fmtNum(westV, "V", 1)} · {fmtNum(westA, "A", 2)}
          </div>
          <div className="em-pv-mini-bar">
            <div className="em-pv-mini-fill" style={{ width: `${Math.round(westGlow * 100)}%` }} />
          </div>
        </div>

        {/* East Slope Callout (Right -> PV2) */}
        <div className={`em-pv-callout em-pv-callout-east ${eastGlow > 0 ? "active" : ""}`}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill">EST · PV2</span>
            {sumStrings > stringDeadbandW && <span className="em-pv-share mono">{eastPct}%</span>}
          </div>
          <div className="em-pv-callout-val em-num-tech">
            {renderAnimatedPower(eastW, eastFmt, stringDeadbandW)}
            {eastFmt.unit && <span className="em-pv-callout-unit"> {eastFmt.unit}</span>}
          </div>
          <div className="em-pv-callout-meta mono">
            {fmtNum(eastV, "V", 1)} · {fmtNum(eastA, "A", 2)}
          </div>
          <div className="em-pv-mini-bar">
            <div className="em-pv-mini-fill" style={{ width: `${Math.round(eastGlow * 100)}%` }} />
          </div>
        </div>

        {/* Stylized Emerald Isometric Roof SVG (2 columns West, 2 columns East) */}
        <svg
          className="em-pv-roof-svg"
          viewBox="0 0 520 330"
          role="img"
          aria-label={`Tetto fotovoltaico: Falda Ovest ${westFmt.num} ${westFmt.unit}, Falda Est ${eastFmt.num} ${eastFmt.unit}`}
        >
          <defs>
            <radialGradient id="em-pv-sky-glow" cx="50%" cy="35%" r="58%">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity={Number((0.05 + Math.max(westGlow, eastGlow) * 0.14).toFixed(2))} />
              <stop offset="55%" stopColor="#00f0ff" stopOpacity="0.05" />
              <stop offset="100%" stopColor="#06090e" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="em-pv-west-aura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity={Number((westGlow * 0.45).toFixed(2))} />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="em-pv-east-aura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity={Number((eastGlow * 0.45).toFixed(2))} />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </radialGradient>

            <linearGradient id="em-pv-roof-west" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1b2638" />
              <stop offset="100%" stopColor="#101826" />
            </linearGradient>

            <linearGradient id="em-pv-roof-east" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#172233" />
              <stop offset="100%" stopColor="#0d1420" />
            </linearGradient>

            <linearGradient id="em-pv-wall" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#131d2c" />
              <stop offset="100%" stopColor="#0a1019" />
            </linearGradient>

            <linearGradient id="em-pv-panel-west" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={westGlow > 0.08 ? "#284c78" : "#13263e"} />
              <stop offset="100%" stopColor={westGlow > 0.08 ? "#173152" : "#0b1726"} />
            </linearGradient>

            <linearGradient id="em-pv-panel-east" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={eastGlow > 0.08 ? "#284c78" : "#13263e"} />
              <stop offset="100%" stopColor={eastGlow > 0.08 ? "#173152" : "#0b1726"} />
            </linearGradient>

            <filter id="em-pv-dot-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle ambient dome glow */}
          <rect x="0" y="0" width="520" height="330" fill="url(#em-pv-sky-glow)" />

          {/* Architectural ground shadow */}
          <ellipse cx="260" cy="306" rx="185" ry="16" fill="#000000" opacity="0.45" />

          {/* Stylized TV antenna behind roof ridge */}
          <g stroke="rgba(148, 163, 184, 0.4)" strokeWidth="1.2" strokeLinecap="round">
            <line x1="278" y1="92" x2="278" y2="56" />
            <line x1="268" y1="64" x2="288" y2="62" />
            <line x1="271" y1="72" x2="285" y2="70" />
          </g>

          {/* House front gable wall */}
          <polygon
            points="106,232 260,192 414,244 404,304 116,296"
            fill="url(#em-pv-wall)"
            stroke="rgba(0, 240, 255, 0.16)"
            strokeWidth="1.1"
          />
          {/* Subtle architectural horizontal courses on gable wall */}
          <g stroke="rgba(148, 163, 184, 0.07)" strokeWidth="1">
            <line x1="112" y1="252" x2="408" y2="262" />
            <line x1="114" y1="272" x2="406" y2="282" />
          </g>

          {/* Downspout accent on right corner (matching user's house) */}
          <polyline
            points="358,228 352,240 350,300"
            fill="none"
            stroke="rgba(148, 163, 184, 0.32)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* WEST ROOF SLOPE (Left) */}
          <polygon
            points="274,94 156,120 82,232 260,192"
            fill="url(#em-pv-roof-west)"
            stroke="rgba(0, 240, 255, 0.28)"
            strokeWidth="1.3"
          />
          {/* EAST ROOF SLOPE (Right) */}
          <polygon
            points="274,94 388,128 438,248 260,192"
            fill="url(#em-pv-roof-east)"
            stroke="rgba(0, 240, 255, 0.24)"
            strokeWidth="1.3"
          />

          {/* Roof ridge beam */}
          <line x1="274" y1="94" x2="260" y2="192" stroke="rgba(251, 191, 36, 0.42)" strokeWidth="2.4" strokeLinecap="round" />

          {/* Small left vent + right brick chimney (stylized) */}
          <g>
            <polygon points="175,112 183,110 183,119 175,121" fill="#1e293b" stroke="rgba(148,163,184,0.35)" strokeWidth="0.9" />
            <polygon points="315,98 331,102 331,122 315,117" fill="#1e293b" stroke="rgba(0,240,255,0.28)" strokeWidth="1" />
            <polygon points="312,96 334,101 331,104 315,100" fill="#334155" stroke="rgba(251,191,36,0.35)" strokeWidth="0.9" />
          </g>

          {/* Soft golden solar glow over active roof slopes */}
          {westGlow > 0.04 && <ellipse cx="185" cy="166" rx="76" ry="48" fill="url(#em-pv-west-aura)" pointerEvents="none" />}
          {eastGlow > 0.04 && <ellipse cx="342" cy="176" rx="76" ry="48" fill="url(#em-pv-east-aura)" pointerEvents="none" />}

          {/* WEST SLOPE PANELS (PV1 — 2 columns of 6 panels, matching photo) */}
          <SolarPanelColumn
            points={[
              [174, 126],
              [206, 118],
              [162, 200],
              [122, 210],
            ]}
            glow={westGlow}
            gradId="em-pv-panel-west"
          />
          <SolarPanelColumn
            points={[
              [218, 115],
              [254, 106],
              [228, 185],
              [184, 195],
            ]}
            glow={westGlow}
            gradId="em-pv-panel-west"
          />

          {/* EAST SLOPE PANELS (PV2 — 2 columns of 6 panels, matching photo) */}
          <SolarPanelColumn
            points={[
              [286, 112],
              [322, 122],
              [332, 204],
              [284, 189],
            ]}
            glow={eastGlow}
            gradId="em-pv-panel-east"
          />
          <SolarPanelColumn
            points={[
              [334, 126],
              [368, 136],
              [396, 224],
              [350, 210],
            ]}
            glow={eastGlow}
            gradId="em-pv-panel-east"
          />

          {/* Leader callout line: West callout (top-left) -> West roof panels */}
          <g>
            <polyline
              points="132,72 162,72 192,148"
              fill="none"
              stroke={westGlow > 0 ? "#fbbf24" : "rgba(148, 163, 184, 0.45)"}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle
              cx="192"
              cy="148"
              r="5"
              fill={westGlow > 0 ? "#fbbf24" : "#64748b"}
              stroke="#06090e"
              strokeWidth="1.8"
              filter={westGlow > 0 ? "url(#em-pv-dot-glow)" : undefined}
            />
          </g>

          {/* Leader callout line: East callout (top-right) -> East roof panels */}
          <g>
            <polyline
              points="388,72 358,72 334,154"
              fill="none"
              stroke={eastGlow > 0 ? "#fbbf24" : "rgba(148, 163, 184, 0.45)"}
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle
              cx="334"
              cy="154"
              r="5"
              fill={eastGlow > 0 ? "#fbbf24" : "#64748b"}
              stroke="#06090e"
              strokeWidth="1.8"
              filter={eastGlow > 0 ? "url(#em-pv-dot-glow)" : undefined}
            />
          </g>

          {/* Subtle compass badges at roof bottom corners */}
          <text x="90" y="256" fill="var(--text-muted)" fontSize="10" fontWeight="700" letterSpacing="0.08em">
            OVEST
          </text>
          <text x="404" y="268" fill="var(--text-muted)" fontSize="10" fontWeight="700" letterSpacing="0.08em">
            EST
          </text>
        </svg>
      </div>
    </div>
  );
}

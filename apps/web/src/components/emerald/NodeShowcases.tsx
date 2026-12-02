import { useQuery } from "@tanstack/react-query";
import {
  Coffee,
  Droplets,
  Flame,
  FlaskConical,
  Gamepad2,
  Ghost,
  Lightbulb,
  Plug,
  Printer,
  Refrigerator,
  Server,
  Thermometer,
  Tv,
  Utensils,
  Waves,
  Wind,
  type LucideIcon,
} from "lucide-react";
import type { TelemetryLive } from "../PowerFlow";
import { apiFetch } from "../../lib/api";
import { fmtNum, fmtPct } from "../../lib/format";

export interface HomeLoadsPayload {
  status?: string;
  recorded_at?: string | null;
  detail?: Record<string, any> | null;
}

export interface HomeApplianceConfig {
  key: string;
  label: string;
  icon: string;
  thresholds: [number, number, number]; // [yellow, orange, red]
  wide?: boolean;
  enabled?: boolean;
}

export const HOME_APPLIANCE_ICONS: Record<string, { label: string; icon: LucideIcon }> = {
  gamepad: { label: "Console / PC", icon: Gamepad2 },
  printer: { label: "Stampante 3D", icon: Printer },
  wind: { label: "Clima / Aria", icon: Wind },
  lightbulb: { label: "Luci", icon: Lightbulb },
  plug: { label: "Prese / Generico", icon: Plug },
  refrigerator: { label: "Frigorifero", icon: Refrigerator },
  utensils: { label: "Lavastoviglie", icon: Utensils },
  flame: { label: "Forno / Induzione", icon: Flame },
  coffee: { label: "Caffettiera", icon: Coffee },
  waves: { label: "Lavatrice", icon: Waves },
  flask: { label: "Laboratorio", icon: FlaskConical },
  server: { label: "Server / NAS", icon: Server },
  droplets: { label: "Pompa / Acqua", icon: Droplets },
  tv: { label: "TV / Media", icon: Tv },
  ghost: { label: "Standby / Ghost", icon: Ghost },
  thermometer: { label: "Boiler / ACS", icon: Thermometer },
};

export const DEFAULT_HOME_APPLIANCES: HomeApplianceConfig[] = [
  { key: "gstation", label: "G-Station", icon: "gamepad", thresholds: [100, 250, 400], wide: false, enabled: true },
  { key: "bambulab", label: "BambuLab", icon: "printer", thresholds: [100, 300, 500], wide: false, enabled: true },
  { key: "condizionatori", label: "Condizionatori", icon: "wind", thresholds: [300, 800, 1500], wide: false, enabled: true },
  { key: "luci", label: "Luci", icon: "lightbulb", thresholds: [100, 300, 500], wide: false, enabled: true },
  { key: "prese", label: "Prese", icon: "plug", thresholds: [500, 800, 1600], wide: false, enabled: true },
  { key: "frigo", label: "Frigo", icon: "refrigerator", thresholds: [50, 100, 150], wide: false, enabled: true },
  { key: "lavastoviglie", label: "Lavastoviglie", icon: "utensils", thresholds: [500, 1000, 1500], wide: false, enabled: true },
  { key: "forni", label: "Forni", icon: "flame", thresholds: [500, 1000, 2000], wide: false, enabled: true },
  { key: "caffettiera", label: "Caffettiera", icon: "coffee", thresholds: [100, 400, 800], wide: false, enabled: true },
  { key: "lavatrice", label: "Lavatrice", icon: "waves", thresholds: [300, 800, 1500], wide: false, enabled: true },
  { key: "lab", label: "Lab", icon: "flask", thresholds: [150, 400, 800], wide: false, enabled: true },
  { key: "g_server", label: "G-Server", icon: "server", thresholds: [50, 100, 150], wide: false, enabled: true },
  { key: "pompa", label: "Pompa", icon: "droplets", thresholds: [50, 120, 150], wide: false, enabled: true },
  { key: "playstation", label: "PlayStation", icon: "tv", thresholds: [50, 100, 150], wide: false, enabled: true },
  { key: "ghost_load", label: "Ghost Load", icon: "ghost", thresholds: [50, 100, 150], wide: false, enabled: true },
  { key: "hotwater", label: "HotWater", icon: "thermometer", thresholds: [100, 800, 2000], wide: true, enabled: true },
];

function applianceColor(w: number | null, thresholds: [number, number, number]): string {
  if (w == null || !Number.isFinite(w)) return "var(--text-muted)";
  if (w > thresholds[2]) return "#f43f5e"; // red
  if (w > thresholds[1]) return "#fb923c"; // orange
  if (w > thresholds[0]) return "#fbbf24"; // yellow
  return "#10f5a0"; // green
}

function fmtPowerCompact(w: number | null | undefined, deadband = 35): { num: string; unit: string } {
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

function fmtKwhShort(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return "—";
  return `${new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(val)} kWh`;
}

/* ============================================================================
   1. GRID SHOWCASE — Stylized Italian MT/BT Electrical Tower Substation
   ============================================================================ */
export function GridShowcase({
  telemetry,
  gridImportKwh,
  gridExportKwh,
  deadbandW = 35,
}: {
  telemetry: TelemetryLive | null;
  gridImportKwh?: number | null;
  gridExportKwh?: number | null;
  deadbandW?: number;
}) {
  const isStale = Boolean(telemetry?.stale);
  const gridW = !isStale ? (telemetry?.grid_w ?? null) : null;
  const gridV = !isStale ? (telemetry?.grid_v ?? null) : null;
  const hz = !isStale ? (telemetry?.hz ?? null) : null;

  const isImport = gridW != null && gridW > deadbandW;
  const isExport = gridW != null && gridW < -deadbandW;
  const isActive = isImport || isExport;
  const pFmt = fmtPowerCompact(gridW, deadbandW);

  const flowColor = isExport ? "#10f5a0" : isImport ? "#d94662" : "#38bdf8";
  const stateText = gridW == null ? "Non disp." : isExport ? "↑ Immissione" : isImport ? "↓ Prelievo" : "Equilibrio";
  const stateColor = isExport ? "var(--battery-color)" : isImport ? "var(--drain-crimson)" : "var(--text-muted)";

  const imp = Math.max(0, gridImportKwh ?? 0);
  const exp = Math.max(0, gridExportKwh ?? 0);
  const totExchange = imp + exp;
  const expRatio = totExchange > 0 ? Math.round((exp / totExchange) * 100) : 0;

  return (
    <div className="em-node-showcase">
      <div className="em-showcase-hero-bar" style={{ borderColor: isExport ? "rgba(16,245,160,0.34)" : isImport ? "rgba(217,70,98,0.38)" : "rgba(56,189,248,0.32)" }}>
        <div className="em-pv-hero-left">
          <span
            className="em-showcase-icon-badge"
            style={{
              color: isExport ? "var(--battery-color)" : isImport ? "var(--drain-crimson)" : "var(--grid-color)",
              background: isExport ? "rgba(16,245,160,0.12)" : isImport ? "rgba(217,70,98,0.14)" : "rgba(56,189,248,0.12)",
              borderColor: isExport ? "rgba(16,245,160,0.36)" : isImport ? "rgba(217,70,98,0.4)" : "rgba(56,189,248,0.36)",
            }}
            aria-hidden="true"
          >
            ⚡
          </span>
          <div>
            <div className="em-pv-hero-k">Scambio Rete Elettrica</div>
            <div className="em-pv-hero-v em-num-tech" style={{ color: isActive ? "var(--grid-color)" : "var(--text-muted)" }}>
              {pFmt.num}
              {pFmt.unit && <span className="em-pv-hero-unit"> {pFmt.unit}</span>}
            </div>
          </div>
        </div>
        <div className="em-pv-today-chip">
          <span className="em-pv-today-k">Stato</span>
          <strong style={{ color: stateColor, fontSize: 13 }}>{stateText}</strong>
        </div>
      </div>

      <div className="em-pv-stage">
        {/* Left Callout: Live Grid Exchange */}
        <div className={`em-pv-callout em-pv-callout-west ${isActive ? "active" : ""}`} style={{ borderColor: isActive ? `${flowColor}66` : undefined }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: isActive ? flowColor : undefined }}>RETE AC</span>
            <span className="em-pv-share mono" style={{ color: stateColor, background: "rgba(148,163,184,0.12)" }}>
              {isExport ? "ESP" : isImport ? "IMP" : "0 W"}
            </span>
          </div>
          <div className="em-pv-callout-val em-num-tech" style={{ color: isActive ? "var(--grid-color)" : "var(--text-primary)" }}>
            {pFmt.num}
            {pFmt.unit && <span className="em-pv-callout-unit"> {pFmt.unit}</span>}
          </div>
          <div className="em-pv-callout-meta mono">
            {fmtNum(gridV, "V", 1)} · {fmtNum(hz, "Hz", 2)}
          </div>
        </div>

        {/* Right Callout: Today's Grid Balance */}
        <div className="em-pv-callout em-pv-callout-east active" style={{ borderColor: "rgba(56,189,248,0.38)" }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: "var(--grid-color)" }}>OGGI</span>
            {totExchange > 0 && (
              <span className="em-pv-share mono" style={{ color: "var(--battery-color)", background: "rgba(16,245,160,0.12)" }}>
                {expRatio}% esp
              </span>
            )}
          </div>
          <div className="em-showcase-dual-line mono">
            <span style={{ color: "var(--drain-crimson)" }}>↓ {fmtKwhShort(gridImportKwh)}</span>
          </div>
          <div className="em-showcase-dual-line mono" style={{ marginTop: 2 }}>
            <span style={{ color: "var(--battery-color)" }}>↑ {fmtKwhShort(gridExportKwh)}</span>
          </div>
        </div>

        {/* Stylized Italian Electrical Substation Tower SVG */}
        <svg className="em-pv-roof-svg" viewBox="0 0 520 330" role="img" aria-label={`Cabina elettrica di rete: ${pFmt.num} ${pFmt.unit} (${stateText})`}>
          <defs>
            <radialGradient id="em-grid-sky" cx="50%" cy="32%" r="60%">
              <stop offset="0%" stopColor={flowColor} stopOpacity={isActive ? 0.16 : 0.06} />
              <stop offset="60%" stopColor="#38bdf8" stopOpacity="0.04" />
              <stop offset="100%" stopColor="#06090e" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="em-tower-front" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1c2738" />
              <stop offset="100%" stopColor="#0d1522" />
            </linearGradient>
            <linearGradient id="em-tower-side" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#131c2a" />
              <stop offset="100%" stopColor="#090f18" />
            </linearGradient>
            <filter id="em-grid-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <rect x="0" y="0" width="520" height="330" fill="url(#em-grid-sky)" />
          <ellipse cx="262" cy="306" rx="140" ry="14" fill="#000000" opacity="0.48" />

          {/* Overhead high/medium-voltage power lines entering/exiting tower */}
          <g fill="none" strokeWidth="1.4" opacity={isActive ? 0.85 : 0.35}>
            <path id="em-grid-wire-l1" d="M 10 132 Q 110 144 212 104" stroke={flowColor} />
            <path id="em-grid-wire-l2" d="M 10 162 Q 112 170 212 134" stroke={flowColor} />
            <path id="em-grid-wire-r1" d="M 314 108 Q 410 100 510 86" stroke={flowColor} />
            <path id="em-grid-wire-r2" d="M 314 134 Q 414 128 510 116" stroke={flowColor} />
          </g>

          {/* Animated energy pulses along overhead lines */}
          {isActive && (
            <g className="flow-motion">
              {["em-grid-wire-l1", "em-grid-wire-r1"].map((wid, idx) => (
                <circle key={wid} r="3.4" fill={flowColor} filter="url(#em-grid-glow)">
                  <animateMotion
                    dur="1.5s"
                    begin={`-${idx * 0.7}s`}
                    repeatCount="indefinite"
                    keyPoints={isExport ? "0;1" : "1;0"}
                    keyTimes="0;1"
                    calcMode="linear"
                  >
                    <mpath href={`#${wid}`} />
                  </animateMotion>
                </circle>
              ))}
            </g>
          )}

          {/* Tower concrete plinth */}
          <polygon points="184,300 288,300 326,288 220,288" fill="#152031" stroke="rgba(56,189,248,0.2)" strokeWidth="1" />

          {/* Tower Front Face (matching photo's vertical concrete cabin) */}
          <polygon
            points="204,96 286,92 286,296 204,296"
            fill="url(#em-tower-front)"
            stroke="rgba(56,189,248,0.34)"
            strokeWidth="1.3"
          />
          {/* Tower Right Side Face */}
          <polygon
            points="286,92 318,108 318,288 286,296"
            fill="url(#em-tower-side)"
            stroke="rgba(56,189,248,0.24)"
            strokeWidth="1.2"
          />
          {/* Concrete horizontal panel seams */}
          <g stroke="rgba(148,163,184,0.14)" strokeWidth="1">
            <line x1="205" y1="168" x2="285" y2="166" />
            <line x1="205" y1="234" x2="285" y2="232" />
            <line x1="286" y1="166" x2="318" y2="176" />
            <line x1="286" y1="232" x2="318" y2="238" />
          </g>

          {/* Roof eaves / cornice */}
          <polygon
            points="196,94 288,88 326,106 318,112 286,96 204,100"
            fill="#223146"
            stroke="rgba(56,189,248,0.45)"
            strokeWidth="1.2"
          />

          {/* 3 Top ceramic insulators under cornice */}
          {[220, 245, 270].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy="99" r="5" fill="#0b121e" stroke={flowColor} strokeWidth="1.3" />
              <circle cx={cx} cy="99" r="1.8" fill={flowColor} opacity={isActive ? 0.9 : 0.35} />
            </g>
          ))}

          {/* 3 Circular wall bushings on front face */}
          {[222, 245, 268].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy="122" r="6.5" fill="#0b121e" stroke="rgba(148,163,184,0.48)" strokeWidth="1.2" />
              <circle cx={cx} cy="122" r="2.2" fill={flowColor} opacity={isActive ? 0.85 : 0.3} />
            </g>
          ))}

          {/* Lower horizontal insulator rack + 3 vertical drop jumpers */}
          <line x1="216" y1="150" x2="274" y2="148" stroke="#64748b" strokeWidth="2.4" strokeLinecap="round" />
          {[222, 245, 268].map((cx) => (
            <g key={cx}>
              <line x1={cx} y1="128" x2={cx} y2="149" stroke={flowColor} strokeWidth="1.2" opacity="0.7" />
              <rect x={cx - 2.5} y="141" width="5" height="8" rx="1.5" fill="#1e293b" stroke={flowColor} strokeWidth="0.9" />
            </g>
          ))}

          {/* Side wall 3 insulators + bottom ventilation louver */}
          {[295, 304, 313].map((cx, i) => (
            <circle key={cx} cx={cx} cy={126 + i * 3} r="3.2" fill="#0b121e" stroke="rgba(148,163,184,0.45)" strokeWidth="1" />
          ))}
          <rect x="295" y="258" width="16" height="20" rx="2" fill="#0a1019" stroke="rgba(148,163,184,0.32)" strokeWidth="1" />
          <g stroke="rgba(148,163,184,0.28)" strokeWidth="0.9">
            <line x1="297" y1="263" x2="309" y2="263" />
            <line x1="297" y1="268" x2="309" y2="268" />
            <line x1="297" y1="273" x2="309" y2="273" />
          </g>

          {/* Leader callout lines */}
          <g>
            <polyline points="140,86 174,86 218,122" fill="none" stroke={flowColor} strokeWidth="1.4" opacity="0.85" />
            <circle cx="218" cy="122" r="4.5" fill={flowColor} stroke="#06090e" strokeWidth="1.6" filter={isActive ? "url(#em-grid-glow)" : undefined} />
          </g>
          <g>
            <polyline points="380,86 346,86 306,129" fill="none" stroke="#38bdf8" strokeWidth="1.4" opacity="0.75" />
            <circle cx="306" cy="129" r="4.5" fill="#38bdf8" stroke="#06090e" strokeWidth="1.6" />
          </g>
        </svg>
      </div>
    </div>
  );
}

/* ============================================================================
   2. BATTERY SHOWCASE — Dual Wall-Mounted Battery Modules (No Logo)
   ============================================================================ */
function BatteryModuleSvg({
  x,
  y,
  socPct,
  isCharging,
  isDischarging,
}: {
  x: number;
  y: number;
  socPct: number;
  isCharging: boolean;
  isDischarging: boolean;
}) {
  const litBars = socPct <= 5 ? 0 : socPct <= 25 ? 1 : socPct <= 50 ? 2 : socPct <= 75 ? 3 : 4;
  const ledColor = isDischarging ? "#10f5a0" : isCharging ? "#34d399" : "#10f5a0";
  const accentBorder = isCharging
    ? "rgba(16, 245, 160, 0.52)"
    : isDischarging
    ? "rgba(217, 70, 98, 0.48)"
    : "rgba(148, 163, 184, 0.34)";

  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Subtle 3D right depth edge */}
      <polygon points="184,4 196,10 196,100 184,96" fill="#182232" stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
      {/* Main sleek white/silver matte wall-mounted chassis (clean, NO logo) */}
      <rect
        x="0"
        y="0"
        width="184"
        height="96"
        rx="10"
        fill="url(#em-batt-chassis)"
        stroke={accentBorder}
        strokeWidth="1.4"
      />
      {/* Glossy black vertical status stripe on right-center (matching user's photo) */}
      <rect x="112" y="1" width="32" height="94" fill="#070b11" />
      <line x1="112" y1="1" x2="112" y2="95" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      <line x1="144" y1="1" x2="144" y2="95" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />

      {/* Battery icon outline with 4 dynamic green LED bars */}
      <rect x="124" y="34" width="8" height="3" rx="1" fill="#64748b" />
      <rect x="120" y="37" width="16" height="28" rx="3" fill="#0d1520" stroke="#94a3b8" strokeWidth="1.2" />
      {[0, 1, 2, 3].map((idx) => {
        const barIndexFromBottom = 3 - idx;
        const lit = barIndexFromBottom < litBars;
        return (
          <rect
            key={idx}
            x="122.5"
            y={40 + idx * 6}
            width="11"
            height="4"
            rx="1"
            fill={lit ? ledColor : "#1e293b"}
            filter={lit ? "url(#em-batt-led-glow)" : undefined}
          />
        );
      })}

      {/* RUN / ALM micro LEDs */}
      <circle cx="122" cy="74" r="1.8" fill="#10f5a0" filter="url(#em-batt-led-glow)" />
      <text x="127" y="76.5" fill="#94a3b8" fontSize="5.5" fontWeight="700">RUN</text>
      <circle cx="122" cy="83" r="1.6" fill="#334155" />
      <text x="127" y="85.5" fill="#64748b" fontSize="5.5" fontWeight="700">ALM</text>
    </g>
  );
}

export function BatteryShowcase({
  telemetry,
  battChargeKwh,
  battDischargeKwh,
  deadbandW = 35,
}: {
  telemetry: TelemetryLive | null;
  battChargeKwh?: number | null;
  battDischargeKwh?: number | null;
  deadbandW?: number;
}) {
  const isStale = Boolean(telemetry?.stale);
  const battW = !isStale ? (telemetry?.battery_w ?? null) : null;
  const soc = !isStale ? (telemetry?.soc ?? null) : null;
  const battV = !isStale ? (telemetry?.battery_v ?? null) : null;
  const battA = !isStale ? (telemetry?.battery_a ?? null) : null;

  const isCharging = battW != null && battW > deadbandW;
  const isDischarging = battW != null && battW < -deadbandW;
  const isActive = isCharging || isDischarging;
  const pFmt = fmtPowerCompact(battW, deadbandW);
  const socClamped = soc != null && Number.isFinite(soc) ? Math.max(0, Math.min(100, soc)) : 0;

  const stateText = battW == null ? "Non disp." : isCharging ? "↑ In carica" : isDischarging ? "↓ In scarica" : "In standby";
  const stateColor = isCharging ? "var(--battery-color)" : isDischarging ? "var(--drain-crimson)" : "var(--text-muted)";
  const accentColor = isDischarging ? "#d94662" : "#10f5a0";

  return (
    <div className="em-node-showcase">
      <div className="em-showcase-hero-bar" style={{ borderColor: isDischarging ? "rgba(217,70,98,0.36)" : "rgba(16,245,160,0.32)" }}>
        <div className="em-pv-hero-left">
          <span
            className="em-showcase-icon-badge"
            style={{
              color: isDischarging ? "var(--drain-crimson)" : "var(--battery-color)",
              background: isDischarging ? "rgba(217,70,98,0.14)" : "rgba(16,245,160,0.12)",
              borderColor: isDischarging ? "rgba(217,70,98,0.4)" : "rgba(16,245,160,0.36)",
            }}
            aria-hidden="true"
          >
            🔋
          </span>
          <div>
            <div className="em-pv-hero-k">Pacco Batteria LFP (2 Moduli)</div>
            <div className="em-pv-hero-v em-num-tech" style={{ color: "var(--battery-color)" }}>
              {soc != null ? `${Math.round(socClamped)}%` : "N/D"}
              <span className="em-pv-hero-unit"> SOC · {pFmt.num} {pFmt.unit}</span>
            </div>
          </div>
        </div>
        <div className="em-pv-today-chip">
          <span className="em-pv-today-k">Stato</span>
          <strong style={{ color: stateColor, fontSize: 13 }}>{stateText}</strong>
        </div>
      </div>

      <div className="em-pv-stage">
        {/* Left Callout: Live Power & Electrical */}
        <div className={`em-pv-callout em-pv-callout-west ${isActive ? "active" : ""}`} style={{ borderColor: isActive ? `${accentColor}66` : undefined }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: stateColor }}>POTENZA DC</span>
            <span className="em-pv-share mono" style={{ color: "var(--battery-color)", background: "rgba(16,245,160,0.12)" }}>
              {soc != null ? `${Math.round(socClamped)}%` : "—"}
            </span>
          </div>
          <div className="em-pv-callout-val em-num-tech" style={{ color: isActive ? stateColor : "var(--text-primary)" }}>
            {pFmt.num}
            {pFmt.unit && <span className="em-pv-callout-unit"> {pFmt.unit}</span>}
          </div>
          <div className="em-pv-callout-meta mono">
            {fmtNum(battV, "V", 1)} · {fmtNum(battA, "A", 1)}
          </div>
        </div>

        {/* Right Callout: Today's Charge / Discharge */}
        <div className="em-pv-callout em-pv-callout-east active" style={{ borderColor: "rgba(16,245,160,0.34)" }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: "var(--battery-color)" }}>CICLO OGGI</span>
            <span className="em-pv-share mono" style={{ color: "var(--text-secondary)", background: "rgba(148,163,184,0.12)" }}>
              10,2 kWh
            </span>
          </div>
          <div className="em-showcase-dual-line mono">
            <span style={{ color: "var(--battery-color)" }}>↑ +{fmtKwhShort(battChargeKwh)}</span>
          </div>
          <div className="em-showcase-dual-line mono" style={{ marginTop: 2 }}>
            <span style={{ color: "var(--drain-crimson)" }}>↓ −{fmtKwhShort(battDischargeKwh)}</span>
          </div>
        </div>

        {/* Dual Wall-Mounted Battery Modules SVG (clean, NO Me logo) */}
        <svg className="em-pv-roof-svg" viewBox="0 0 520 330" role="img" aria-label={`Batteria LFP 2 moduli: SOC ${Math.round(socClamped)}%, ${pFmt.num} ${pFmt.unit}`}>
          <defs>
            <radialGradient id="em-batt-bg-glow" cx="50%" cy="55%" r="55%">
              <stop offset="0%" stopColor={accentColor} stopOpacity={isActive ? 0.16 : 0.08} />
              <stop offset="100%" stopColor="#06090e" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="em-batt-chassis" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#e2e8f0" />
              <stop offset="60%" stopColor="#cbd5e1" />
              <stop offset="100%" stopColor="#94a3b8" />
            </linearGradient>
            <filter id="em-batt-led-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <rect x="0" y="0" width="520" height="330" fill="url(#em-batt-bg-glow)" />
          <ellipse cx="260" cy="316" rx="135" ry="10" fill="#000000" opacity="0.45" />

          {/* DC interconnect bus cables between Module 1 (top) and Module 2 (bottom) */}
          <g strokeWidth="3" strokeLinecap="round">
            <line x1="204" y1="192" x2="204" y2="210" stroke="#ef4444" opacity="0.75" />
            <line x1="214" y1="192" x2="214" y2="210" stroke="#334155" />
            <line x1="316" y1="192" x2="316" y2="210" stroke={accentColor} opacity="0.7" />
          </g>

          {/* Module 1 (Top) */}
          <BatteryModuleSvg x={164} y={96} socPct={socClamped} isCharging={isCharging} isDischarging={isDischarging} />
          {/* Module 2 (Bottom) */}
          <BatteryModuleSvg x={164} y={206} socPct={socClamped} isCharging={isCharging} isDischarging={isDischarging} />

          {/* Leader lines from callouts to battery status stripes */}
          <g>
            <polyline points="134,86 156,86 190,136" fill="none" stroke={accentColor} strokeWidth="1.4" opacity="0.85" />
            <circle cx="190" cy="136" r="4.5" fill={accentColor} stroke="#06090e" strokeWidth="1.6" />
          </g>
          <g>
            <polyline points="386,86 360,86 306,144" fill="none" stroke="#10f5a0" strokeWidth="1.4" opacity="0.85" />
            <circle cx="306" cy="144" r="4.5" fill="#10f5a0" stroke="#06090e" strokeWidth="1.6" filter="url(#em-batt-led-glow)" />
          </g>
        </svg>
      </div>
    </div>
  );
}

/* ============================================================================
   3. HOME SHOWCASE — Futuristic Smart Home Cutaway Infographic
   ============================================================================ */
export function HomeShowcase({
  telemetry,
  loadKwh,
  selfConsumptionPct,
  selfSufficiencyPct,
  homeLoads,
  deadbandW = 35,
}: {
  telemetry: TelemetryLive | null;
  loadKwh?: number | null;
  selfConsumptionPct?: number | null;
  selfSufficiencyPct?: number | null;
  homeLoads?: HomeLoadsPayload | null;
  deadbandW?: number;
}) {
  const isStale = Boolean(telemetry?.stale);
  const loadW = !isStale ? (telemetry?.load_w ?? null) : null;
  const pvW = !isStale ? Math.max(0, telemetry?.pv_w ?? 0) : 0;
  const battDisW = !isStale && (telemetry?.battery_w ?? 0) < -deadbandW ? Math.abs(telemetry?.battery_w ?? 0) : 0;
  const gridImpW = !isStale && (telemetry?.grid_w ?? 0) > deadbandW ? (telemetry?.grid_w ?? 0) : 0;

  const pvSup = pvW > deadbandW ? pvW : 0;
  const totalSup = pvSup + battDisW + gridImpW;
  const pvShare = totalSup > 0 ? Math.round((pvSup / totalSup) * 100) : 0;
  const battShare = totalSup > 0 ? Math.round((battDisW / totalSup) * 100) : 0;
  const gridShare = totalSup > 0 ? Math.max(0, 100 - pvShare - battShare) : 0;

  const dominantColor =
    pvShare >= battShare && pvShare >= gridShare && pvShare > 0
      ? "#fbbf24"
      : battShare >= gridShare && battShare > 0
      ? "#10f5a0"
      : gridShare > 0
      ? "#38bdf8"
      : "#c084fc";

  const pFmt = fmtPowerCompact(loadW, deadbandW);
  const isActive = loadW != null && loadW > deadbandW;

  return (
    <div className="em-node-showcase">
      <div className="em-showcase-hero-bar" style={{ borderColor: "rgba(192,132,252,0.34)" }}>
        <div className="em-pv-hero-left">
          <span
            className="em-showcase-icon-badge"
            style={{
              color: "var(--home-color)",
              background: "rgba(192,132,252,0.14)",
              borderColor: "rgba(192,132,252,0.38)",
            }}
            aria-hidden="true"
          >
            ⌂
          </span>
          <div>
            <div className="em-pv-hero-k">Consumo Utenze Casa</div>
            <div className="em-pv-hero-v em-num-tech" style={{ color: "var(--home-color)" }}>
              {pFmt.num}
              {pFmt.unit && <span className="em-pv-hero-unit"> {pFmt.unit}</span>}
            </div>
          </div>
        </div>
        <div className="em-pv-today-chip">
          <span className="em-pv-today-k">Oggi</span>
          <strong className="em-num-tech">{fmtKwhShort(loadKwh)}</strong>
        </div>
      </div>

      <div className="em-pv-stage">
        {/* Left Callout: Live Load & Autarchy */}
        <div className="em-pv-callout em-pv-callout-west active" style={{ borderColor: "rgba(192,132,252,0.42)" }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: "var(--home-color)" }}>CARICO AC</span>
            {selfSufficiencyPct != null && (
              <span className="em-pv-share mono" style={{ color: "var(--home-color)", background: "rgba(192,132,252,0.14)" }}>
                {fmtPct(selfSufficiencyPct)} ind.
              </span>
            )}
          </div>
          <div className="em-pv-callout-val em-num-tech" style={{ color: "var(--home-color)" }}>
            {pFmt.num}
            {pFmt.unit && <span className="em-pv-callout-unit"> {pFmt.unit}</span>}
          </div>
          <div className="em-pv-callout-meta mono">
            Autoconsumo: {fmtPct(selfConsumptionPct)}
          </div>
        </div>

        {/* Right Callout: Live Source Mix */}
        <div className="em-pv-callout em-pv-callout-east active" style={{ borderColor: `${dominantColor}55` }}>
          <div className="em-pv-callout-head">
            <span className="em-pv-dir-pill" style={{ color: dominantColor }}>MIX SORGENTI</span>
          </div>
          <div className="em-showcase-mix-row mono">
            <span style={{ color: "var(--pv-color)" }}>FV {pvShare}%</span>
            <span style={{ color: "var(--battery-color)" }}>Bat {battShare}%</span>
            <span style={{ color: "var(--grid-color)" }}>Rete {gridShare}%</span>
          </div>
          <div className="em-showcase-mix-bar">
            {pvShare > 0 && <div style={{ width: `${pvShare}%`, background: "var(--pv-color)" }} />}
            {battShare > 0 && <div style={{ width: `${battShare}%`, background: "var(--battery-color)" }} />}
            {gridShare > 0 && <div style={{ width: `${gridShare}%`, background: "var(--grid-color)" }} />}
          </div>
        </div>

        {/* Futuristic Smart Home Cutaway SVG */}
        <svg className="em-pv-roof-svg" viewBox="0 0 520 330" role="img" aria-label={`Infografica Casa: consumo ${pFmt.num} ${pFmt.unit}`}>
          <defs>
            <radialGradient id="em-home-aura" cx="50%" cy="58%" r="52%">
              <stop offset="0%" stopColor={dominantColor} stopOpacity={isActive ? 0.24 : 0.08} />
              <stop offset="55%" stopColor="#c084fc" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#06090e" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="em-home-shell" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#162133" />
              <stop offset="100%" stopColor="#0b111b" />
            </linearGradient>
            <filter id="em-home-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <rect x="0" y="0" width="520" height="330" fill="url(#em-home-aura)" />
          <ellipse cx="260" cy="304" rx="170" ry="14" fill="#000000" opacity="0.48" />

          {/* Smart Home House Outline + Roof */}
          <polygon
            points="126,184 260,104 394,184 378,194 378,296 142,296 142,194"
            fill="url(#em-home-shell)"
            stroke="rgba(192,132,252,0.42)"
            strokeWidth="1.5"
          />
          {/* Roof glowing ridge */}
          <polyline
            points="118,186 260,100 402,186"
            fill="none"
            stroke={dominantColor}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter={isActive ? "url(#em-home-glow)" : undefined}
          />

          {/* Interior cutaway floor divider & rooms */}
          <line x1="144" y1="234" x2="376" y2="234" stroke="rgba(148,163,184,0.22)" strokeWidth="1.4" />
          <line x1="260" y1="176" x2="260" y2="294" stroke="rgba(148,163,184,0.18)" strokeWidth="1.2" />

          {/* Room 1 (Top-Left): Lighting / Smart Living */}
          <g opacity={isActive ? 0.92 : 0.45}>
            <line x1="202" y1="178" x2="202" y2="194" stroke="#94a3b8" strokeWidth="1.3" />
            <circle cx="202" cy="199" r="6" fill={dominantColor} opacity="0.85" filter="url(#em-home-glow)" />
            <rect x="166" y="214" width="38" height="14" rx="3" fill="#1e293b" stroke="rgba(192,132,252,0.35)" strokeWidth="1" />
            <rect x="212" y="208" width="28" height="20" rx="2" fill="#131e2e" stroke="rgba(0,240,255,0.35)" strokeWidth="1" />
          </g>

          {/* Room 2 (Top-Right): Climate / Heat Pump */}
          <g opacity={isActive ? 0.92 : 0.45}>
            <rect x="282" y="190" width="66" height="16" rx="4" fill="#1e293b" stroke="rgba(56,189,248,0.45)" strokeWidth="1.1" />
            <line x1="290" y1="201" x2="340" y2="201" stroke="#38bdf8" strokeWidth="1.2" strokeDasharray="4 3" />
            <path d="M 294 214 Q 300 220 294 226 M 315 214 Q 321 220 315 226 M 336 214 Q 342 220 336 226" fill="none" stroke="#38bdf8" strokeWidth="1.2" opacity="0.7" />
          </g>

          {/* Room 3 (Bottom-Left): Kitchen / Appliances */}
          <g opacity={isActive ? 0.92 : 0.45}>
            <rect x="162" y="252" width="32" height="40" rx="3" fill="#1a2538" stroke="rgba(192,132,252,0.35)" strokeWidth="1.1" />
            <circle cx="178" cy="272" r="9" fill="#0b111a" stroke="#c084fc" strokeWidth="1.2" />
            <rect x="204" y="262" width="38" height="30" rx="3" fill="#1a2538" stroke="rgba(148,163,184,0.3)" strokeWidth="1" />
            <circle cx="215" cy="268" r="2.2" fill={dominantColor} />
            <circle cx="229" cy="268" r="2.2" fill={dominantColor} />
          </g>

          {/* Room 4 (Bottom-Right): Smart Electrical Panel / Home Bus */}
          <g opacity={isActive ? 0.95 : 0.5}>
            <rect x="288" y="248" width="58" height="44" rx="5" fill="#0d1522" stroke={dominantColor} strokeWidth="1.3" />
            <path d="M 319 257 L 311 271 H 317 L 314 283 L 325 268 H 318 Z" fill={dominantColor} filter={isActive ? "url(#em-home-glow)" : undefined} />
          </g>

          {/* Leader callout lines */}
          <g>
            <polyline points="140,86 174,86 202,140" fill="none" stroke="#c084fc" strokeWidth="1.4" opacity="0.85" />
            <circle cx="202" cy="140" r="4.5" fill="#c084fc" stroke="#06090e" strokeWidth="1.6" />
          </g>
          <g>
            <polyline points="380,86 346,86 318,140" fill="none" stroke={dominantColor} strokeWidth="1.4" opacity="0.85" />
            <circle cx="318" cy="140" r="4.5" fill={dominantColor} stroke="#06090e" strokeWidth="1.6" filter={isActive ? "url(#em-home-glow)" : undefined} />
          </g>
        </svg>
      </div>

      {/* Consumi per Utenza (Home Assistant loads via MQTT, configurabili da Impostazioni -> Utenze Casa) */}
      <HomeAppliancesGrid homeLoads={homeLoads} />
    </div>
  );
}

function HomeAppliancesGrid({ homeLoads }: { homeLoads?: HomeLoadsPayload | null }) {
  const cfgQuery = useQuery({
    queryKey: ["settings-home-loads"],
    queryFn: () => apiFetch<{ items: HomeApplianceConfig[] }>("/api/v1/settings/home-loads"),
    staleTime: 60000,
    retry: false,
  });

  const appliances = (cfgQuery.data?.items ?? DEFAULT_HOME_APPLIANCES).filter((item) => item.enabled !== false);

  return (
    <div className="em-appliances-section">
      <div className="em-appliances-header">
        <span>🔌 CONSUMI PER UTENZA</span>
        <span className="em-appliances-status mono">
          {homeLoads?.detail && Object.keys(homeLoads.detail).length > 0 ? "MQTT Live" : "In attesa MQTT HA"}
        </span>
      </div>
      <div className="em-appliances-grid">
        {appliances.map((item) => {
          const Icon = HOME_APPLIANCE_ICONS[item.icon]?.icon ?? Plug;
          const rawVal = homeLoads?.detail?.[item.key];
          const val = typeof rawVal === "number" && Number.isFinite(rawVal) ? rawVal : null;
          const rawKwh = homeLoads?.detail?.daily_kwh?.[item.key];
          const dayKwh = typeof rawKwh === "number" && Number.isFinite(rawKwh) && rawKwh >= 0.005 ? rawKwh : null;
          const thresholds: [number, number, number] =
            Array.isArray(item.thresholds) && item.thresholds.length === 3
              ? [Number(item.thresholds[0]), Number(item.thresholds[1]), Number(item.thresholds[2])]
              : [100, 300, 600];
          const color = applianceColor(val, thresholds);
          const isHot = val != null && val > thresholds[1];
          return (
            <div
              key={item.key}
              className={`em-appliance-card ${item.wide ? "em-appliance-wide" : ""} ${isHot ? "em-appliance-hot" : ""}`}
              style={{ borderColor: val != null && val > thresholds[0] ? `${color}44` : undefined }}
            >
              <span className="em-appliance-ico" style={{ color, background: `${color}1a` }}>
                <Icon size={15} aria-hidden={true} />
              </span>
              <div className="em-appliance-info">
                <span className="em-appliance-name">{item.label}</span>
                <span className="em-appliance-val em-num-tech" style={{ color: val != null ? color : "var(--text-muted)" }}>
                  {val != null ? `${Math.round(val)} W` : "—"}
                  {dayKwh != null && (
                    <span style={{ fontSize: 10, opacity: 0.7, marginLeft: 5, fontWeight: 500 }}>
                      · {dayKwh.toFixed(2).replace(".", ",")} kWh
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Animated pieces of the power flow drawings, shared by the standard monitor and the Reattore dial. */
import type { DerivedEnergyFlow } from "../shared/energyFlowModel";

function flowStrokeWidth(watts: number | null | undefined, deadband: number): number {
  if (watts == null) return 2.2;
  const abs = Math.abs(watts);
  if (abs <= deadband) return 2.2;
  return Number(Math.min(5.2, 2.4 + (abs / 3500) * 2.8).toFixed(2));
}

function flowSpeedSeconds(watts: number | null | undefined, deadband: number): string {
  const abs = Math.abs(watts ?? 0);
  if (abs <= deadband) return "1.9s";
  const dur = Math.max(0.7, Math.min(2.1, 2.1 - (abs / 3500) * 1.4));
  return `${dur.toFixed(2)}s`;
}

export interface SourceShare {
  id: "pv" | "batt" | "grid";
  color: string;
  share: number;
}

function normalizeSourceMix(raw: Array<{ id: "pv" | "batt" | "grid"; color: string; w: number }>): SourceShare[] {
  const positive = raw.filter((s) => s.w > 0);
  if (positive.length === 0) return [];
  const total = positive.reduce((acc, s) => acc + s.w, 0);
  if (total <= 0) return [];
  let filtered = positive
    .map((s) => ({ id: s.id, color: s.color, share: s.w / total }))
    .filter((s) => s.share >= 0.05);
  if (filtered.length === 0) {
    const top = positive.reduce((a, b) => (b.w > a.w ? b : a));
    return [{ id: top.id, color: top.color, share: 1 }];
  }
  const sum = filtered.reduce((acc, s) => acc + s.share, 0);
  filtered = filtered.map((s) => ({ ...s, share: s.share / sum }));
  return filtered;
}

function buildParticleColors(sources: SourceShare[], fallback: string): string[] {
  if (sources.length === 0) return [fallback, fallback, fallback];
  if (sources.length === 1) return [sources[0].color, sources[0].color, sources[0].color];
  if (sources.length === 2) {
    const [a, b] = sources[0].share >= sources[1].share ? [sources[0], sources[1]] : [sources[1], sources[0]];
    if (a.share >= 0.68) return [a.color, b.color, a.color, a.color];
    return [a.color, b.color, a.color, b.color];
  }
  // 3 active sources: cycle all three
  return sources.map((s) => s.color);
}

function buildGradientStops(sources: SourceShare[]): Array<{ offset: string; color: string }> {
  if (sources.length === 0) return [];
  if (sources.length === 1) {
    return [
      { offset: "0%", color: sources[0].color },
      { offset: "100%", color: sources[0].color },
    ];
  }
  if (sources.length === 2) {
    const splitPct = Math.round(sources[0].share * 100);
    const lo = Math.max(15, splitPct - 18);
    const hi = Math.min(85, splitPct + 18);
    return [
      { offset: "0%", color: sources[0].color },
      { offset: `${lo}%`, color: sources[0].color },
      { offset: `${hi}%`, color: sources[1].color },
      { offset: "100%", color: sources[1].color },
    ];
  }
  const p1 = Math.round(sources[0].share * 100);
  const p2 = Math.min(92, p1 + Math.round(sources[1].share * 100));
  return [
    { offset: "0%", color: sources[0].color },
    { offset: `${Math.max(12, p1)}%`, color: sources[1].color },
    { offset: `${Math.max(p1 + 12, p2)}%`, color: sources[2].color },
    { offset: "100%", color: sources[2].color },
  ];
}

export interface FlowPaint {
  sources: SourceShare[];
  color: string;
  multi: boolean;
  particles: string[] | undefined;
  stops: Array<{ offset: string; color: string }>;
}

/** Colors each branch by where its energy comes from: the mix of active sources, or the branch's own color. */
export function buildFlowPaint(flow: DerivedEnergyFlow, deadband: number): Record<"home" | "grid" | "battery", FlowPaint> {
  const supply = (w: number) => (!flow.isStale && w > deadband ? w : 0);
  const pv = { id: "pv" as const, color: "var(--pv-color)", w: supply(flow.pv ?? 0) };
  const batt = { id: "batt" as const, color: "var(--battery-color)", w: supply(-(flow.batt ?? 0)) };
  const grid = { id: "grid" as const, color: "var(--grid-color)", w: supply(flow.grid ?? 0) };

  const paint = (sources: SourceShare[], color: string, mixed: boolean): FlowPaint => ({
    sources,
    color,
    multi: sources.length >= 2,
    particles: mixed ? buildParticleColors(sources, color) : undefined,
    stops: buildGradientStops(sources),
  });

  // House: every active source. Grid: import is grid blue, export takes the exporting source. Battery: same for charge.
  const home = flow.loadActive ? normalizeSourceMix([pv, batt, grid]) : [];
  const exported = flow.gridExport ? normalizeSourceMix([pv, batt]) : [];
  const charge = flow.battCharge ? normalizeSourceMix([pv, grid]) : [];
  return {
    home: paint(home, home.length === 1 ? home[0].color : flow.loadColor, true),
    grid: paint(exported, flow.gridExport ? (exported[0]?.color ?? "var(--pv-color)") : flow.gridColor, flow.gridExport),
    battery: paint(charge, charge[0]?.color ?? flow.battColor, flow.battCharge),
  };
}

/** How lively the field around the inverter looks, from the power moving through the plant. */
export function flowIntensity(flow: DerivedEnergyFlow): number {
  const total = Math.abs(flow.pv ?? 0) + Math.abs(flow.load ?? 0) + Math.abs(flow.batt ?? 0) + Math.abs(flow.grid ?? 0);
  return Math.min(1, 0.48 + (total / 4500) * 0.52);
}

export function NodeSourceAura({
  cx,
  cy,
  r,
  sources,
  active,
  scale = 1,
}: {
  cx: number;
  cy: number;
  r: number;
  sources: SourceShare[];
  active: boolean;
  scale?: number;
}) {
  if (!active || sources.length === 0) return null;

  const box = Math.round(r * 2 + 80 * scale);
  const coreSize = Math.round(r * 2 + 12 * scale);
  const haloSize = Math.round(r * 2 + 34 * scale);
  const haloBlur = Number((14 * scale).toFixed(1));

  let haloBg: string;
  let coreBg: string;
  if (sources.length === 1) {
    const c1 = sources[0].color;
    haloBg = `radial-gradient(circle, ${c1} 0%, ${c1} 36%, transparent 72%)`;
    coreBg = `linear-gradient(135deg, ${c1}, color-mix(in srgb, ${c1} 72%, #ffffff), ${c1})`;
  } else if (sources.length === 2) {
    const [s1, s2] = sources;
    const deg1 = Math.max(70, Math.min(290, Math.round(s1.share * 360)));
    haloBg = `conic-gradient(from -45deg, ${s1.color} 0deg, ${s1.color} ${Math.round(deg1 * 0.72)}deg, ${s2.color} ${deg1}deg, ${s2.color} 315deg, ${s1.color} 360deg)`;
    coreBg = `linear-gradient(135deg, ${s1.color} 0%, ${s2.color} 50%, ${s1.color} 100%)`;
  } else {
    const [s1, s2, s3] = sources;
    const d1 = Math.max(60, Math.round(s1.share * 360));
    const d2 = Math.min(300, d1 + Math.max(60, Math.round(s2.share * 360)));
    haloBg = `conic-gradient(from -45deg, ${s1.color} 0deg, ${s2.color} ${d1}deg, ${s3.color} ${d2}deg, ${s1.color} 360deg)`;
    coreBg = `linear-gradient(135deg, ${s1.color} 0%, ${s2.color} 38%, ${s3.color} 72%, ${s1.color} 100%)`;
  }

  return (
    <foreignObject
      x={cx - box / 2}
      y={cy - box / 2}
      width={box}
      height={box}
      overflow="visible"
      pointerEvents="none"
      aria-hidden="true"
    >
      <div className="em-house-orb-wrap">
        <div
          className="em-house-orb-halo"
          style={{
            width: `${haloSize}px`,
            height: `${haloSize}px`,
            background: haloBg,
            filter: `blur(${haloBlur}px)`,
          }}
        />
        <div
          className="em-house-orb-core"
          style={{
            width: `${coreSize}px`,
            height: `${coreSize}px`,
            backgroundImage: coreBg,
          }}
        />
      </div>
    </foreignObject>
  );
}

type PulsePhase = "source" | "hub" | "sink";

export function PulseRing({ x, y, radius, color, phase }: {
  x: number; y: number; radius: number; color: string; phase: PulsePhase;
}) {
  return (
    <g transform={`translate(${x} ${y})`} className={`em-pulse em-pulse-${phase}`}
      fill="none" stroke={color} color={color} pointerEvents="none" aria-hidden="true">
      <circle className="em-wave" r={radius} strokeWidth="2" />
      <circle className="em-wave em-wave-echo" r={radius} strokeWidth="1" />
      <circle className="em-orbit" r={radius + 5} strokeWidth="3" strokeLinecap="round"
        pathLength="120" strokeDasharray="17 4 2 7" />
      <circle className="em-orbit em-orbit-outer" r={radius + 10} strokeWidth="1.5"
        pathLength="120" strokeDasharray="1 3" />
    </g>
  );
}

export function RadialFlowTrack({
  pulse,
  incoming,
  id,
  path,
  active,
  reverse,
  color,
  gradientId,
  particleColors,
  glowFilterId = "em-particle-glow",
  watts,
  deadband,
  dashed = false,
}: {
  pulse: number | null;
  incoming: boolean;
  id: string;
  path: string;
  active: boolean;
  reverse?: boolean;
  color: string;
  gradientId?: string;
  particleColors?: string[];
  glowFilterId?: string;
  watts: number | null;
  deadband: number;
  dashed?: boolean;
}) {
  const width = flowStrokeWidth(watts, deadband);
  const dur = flowSpeedSeconds(watts, deadband);
  const durNum = parseFloat(dur);
  const strokePaint = gradientId ? `url(#${gradientId})` : color;
  const pColors = particleColors && particleColors.length > 0 ? particleColors : [color, color, color];
  const pCount = pColors.length;

  return (
    <g>
      {/* Subtle base conduit */}
      <path d={path} fill="none" stroke="var(--border-subtle)" strokeWidth="2" strokeLinecap="round" opacity="0.35" />

      {/* Outer neon energy aura when active */}
      {active && (
        <path
          d={path}
          fill="none"
          stroke={strokePaint}
          strokeWidth={width + 4.5}
          strokeLinecap="round"
          opacity="0.16"
        />
      )}

      {/* Core track */}
      <path
        id={id}
        d={path}
        fill="none"
        stroke={active ? strokePaint : "var(--missing-grey)"}
        strokeWidth={active ? 1.8 : 1.5}
        strokeLinecap="round"
        strokeDasharray={dashed ? "5 5" : undefined}
        opacity={active ? 0.58 : 0.25}
      />

      {/* Animated energy pulse stream along track */}
      {active && !dashed && (
        <path
          d={path}
          fill="none"
          stroke={strokePaint}
          strokeWidth={Math.max(2, width * 0.65)}
          strokeLinecap="round"
          strokeDasharray="6 14"
          opacity="0.72"
          className={`flow-motion ${reverse ? "em-stream-rev" : "em-stream-fwd"}`}
          style={{ animationDuration: `${Math.max(0.45, durNum * 0.6).toFixed(2)}s` }}
        />
      )}

      {active && pulse !== null && (
        <g key={pulse} className={`em-beam ${incoming ? "incoming" : "outgoing"} ${reverse ? "reversed" : ""}`}
          fill="none" strokeLinecap="round" pointerEvents="none" aria-hidden="true">
          <path d={path} pathLength="100" stroke={strokePaint} strokeWidth="9" strokeDasharray="38 162"
            filter={`url(#${glowFilterId})`} />
          <path d={path} pathLength="100" stroke={strokePaint} strokeWidth="5" strokeDasharray="30 170" />
          <path d={path} pathLength="100" stroke="white" strokeWidth="2.5" strokeDasharray="22 178" />
        </g>
      )}

      {/* Glowing plasma particles with white-hot core */}
      {active && (
        <g className="flow-motion">
          {pColors.map((pColor, idx) => (
            <g key={idx}>
              <circle r={idx === 0 ? 4.6 : 3.7} fill={pColor} opacity={idx === 0 ? 0.82 : 0.64} filter={`url(#${glowFilterId})`}>
                <animateMotion
                  dur={dur}
                  begin={`-${((durNum * idx) / pCount).toFixed(2)}s`}
                  repeatCount="indefinite"
                  keyPoints={reverse ? "1;0" : "0;1"}
                  keyTimes="0;1"
                  calcMode="linear"
                >
                  <mpath href={`#${id}`} />
                </animateMotion>
              </circle>
              <circle r={idx === 0 ? 2.1 : 1.6} fill="#ffffff" opacity="0.95">
                <animateMotion
                  dur={dur}
                  begin={`-${((durNum * idx) / pCount).toFixed(2)}s`}
                  repeatCount="indefinite"
                  keyPoints={reverse ? "1;0" : "0;1"}
                  keyTimes="0;1"
                  calcMode="linear"
                >
                  <mpath href={`#${id}`} />
                </animateMotion>
              </circle>
            </g>
          ))}
        </g>
      )}
    </g>
  );
}

const JARVIS_PARTICLES = [
  { r: 64, angle: 18, size: 1.9, dur: 11.3, dir: 1, delay: -2.1, kind: "cyan" as const },
  { r: 74, angle: 112, size: 1.5, dur: 14.9, dir: -1, delay: -6.4, kind: "teal" as const },
  { r: 82, angle: 205, size: 2.3, dur: 17.3, dir: 1, delay: -4.8, kind: "pv" as const },
  { r: 89, angle: 302, size: 1.3, dur: 9.7, dir: -1, delay: -1.5, kind: "cyan" as const },
  { r: 96, angle: 54, size: 2.1, dur: 19.1, dir: 1, delay: -11.2, kind: "teal" as const },
  { r: 104, angle: 158, size: 1.6, dur: 13.1, dir: -1, delay: -8.3, kind: "pv" as const },
  { r: 112, angle: 248, size: 2.4, dur: 23.3, dir: 1, delay: -5.9, kind: "cyan" as const },
  { r: 118, angle: 334, size: 1.4, dur: 16.7, dir: -1, delay: -9.7, kind: "teal" as const },
  { r: 126, angle: 82, size: 2.0, dur: 21.1, dir: 1, delay: -14.1, kind: "cyan" as const },
  { r: 132, angle: 188, size: 1.5, dur: 15.7, dir: -1, delay: -3.2, kind: "pv" as const },
  { r: 138, angle: 274, size: 1.8, dur: 27.1, dir: 1, delay: -18.5, kind: "teal" as const },
  { r: 145, angle: 26, size: 2.2, dur: 29.3, dir: -1, delay: -7.4, kind: "cyan" as const },
  { r: 150, angle: 138, size: 1.3, dur: 18.7, dir: 1, delay: -12.6, kind: "teal" as const },
  { r: 70, angle: 256, size: 1.4, dur: 10.7, dir: 1, delay: -4.1, kind: "pv" as const },
  { r: 108, angle: 12, size: 1.7, dur: 24.7, dir: -1, delay: -16.2, kind: "cyan" as const },
  { r: 142, angle: 318, size: 1.5, dur: 20.3, dir: 1, delay: -2.8, kind: "pv" as const },
];

const JARVIS_TRAILS = [
  { r: 78, dash: "36 454", dur: 7.9, dir: 1, delay: -1.2, width: 1.5, opacity: 0.52, color: "var(--accent-cyan, #00f0ff)" },
  { r: 106, dash: "58 608", dur: 11.7, dir: -1, delay: -5.4, width: 1.4, opacity: 0.44, color: "var(--accent-teal)" },
  { r: 132, dash: "74 756", dur: 15.3, dir: 1, delay: -8.8, width: 1.2, opacity: 0.36, color: "var(--accent-cyan, #00f0ff)" },
  { r: 148, dash: "44 886", dur: 19.7, dir: -1, delay: -3.6, width: 1.1, opacity: 0.3, color: "var(--accent-teal)" },
];

export function JarvisCoreBackdrop({
  cx,
  cy,
  scale = 1,
  intensity = 0.7,
  pvActive = false,
  glowFilterId,
  auraGradId,
}: {
  cx: number;
  cy: number;
  scale?: number;
  intensity?: number;
  pvActive?: boolean;
  glowFilterId: string;
  auraGradId: string;
}) {
  const clamped = Math.max(0.35, Math.min(1, intensity));
  return (
    <g
      transform={`translate(${cx}, ${cy}) scale(${scale})`}
      pointerEvents="none"
      className="em-jarvis-field"
      style={{ opacity: clamped }}
    >
      {/* Breathing core energy aura */}
      <circle cx="0" cy="0" r="118" fill={`url(#${auraGradId})`} className="em-jarvis-pulse" />

      {/* Outer Arc-Reactor segmented ring (counter-clockwise) */}
      <g className="em-jarvis-ring-ccw-slow">
        <circle
          cx="0"
          cy="0"
          r="128"
          fill="none"
          stroke="var(--accent-cyan, #00f0ff)"
          strokeWidth="1.2"
          strokeDasharray="46 220 34 220 52 232"
          strokeLinecap="round"
          opacity="0.34"
          filter={`url(#${glowFilterId})`}
        />
        <circle
          cx="0"
          cy="0"
          r="122"
          fill="none"
          stroke="var(--accent-teal)"
          strokeWidth="0.9"
          strokeDasharray="2 11"
          opacity="0.28"
        />
      </g>

      {/* Mid holographic telemetry ring (clockwise) */}
      <g className="em-jarvis-ring-cw-med">
        <circle
          cx="0"
          cy="0"
          r="94"
          fill="none"
          stroke="var(--accent-teal)"
          strokeWidth="1.35"
          strokeDasharray="68 128 24 128 54 188"
          strokeLinecap="round"
          opacity="0.38"
          filter={`url(#${glowFilterId})`}
        />
        <circle
          cx="0"
          cy="0"
          r="88"
          fill="none"
          stroke="var(--accent-cyan, #00f0ff)"
          strokeWidth="0.8"
          strokeDasharray="1.5 9"
          opacity="0.26"
        />
      </g>

      {/* Inner fast scanner ring around Afore hub */}
      <g className="em-jarvis-ring-ccw-fast">
        <circle
          cx="0"
          cy="0"
          r="64"
          fill="none"
          stroke="var(--accent-cyan, #00f0ff)"
          strokeWidth="1.4"
          strokeDasharray="26 74 18 74 26 74 18 92"
          strokeLinecap="round"
          opacity="0.46"
          filter={`url(#${glowFilterId})`}
        />
      </g>

      {/* Sweeping plasma energy trails on staggered orbits */}
      {JARVIS_TRAILS.map((tr, idx) => (
        <circle
          key={idx}
          cx="0"
          cy="0"
          r={tr.r}
          fill="none"
          stroke={tr.color}
          strokeWidth={tr.width}
          strokeDasharray={tr.dash}
          strokeLinecap="round"
          opacity={tr.opacity}
          filter={`url(#${glowFilterId})`}
          className={tr.dir > 0 ? "em-jarvis-spin-cw" : "em-jarvis-spin-ccw"}
          style={{ animationDuration: `${tr.dur}s`, animationDelay: `${tr.delay}s` }}
        />
      ))}

      {/* Pseudo-random orbital particle field */}
      {JARVIS_PARTICLES.map((p, idx) => {
        const rad = (p.angle * Math.PI) / 180;
        const px = +(Math.cos(rad) * p.r).toFixed(1);
        const py = +(Math.sin(rad) * p.r).toFixed(1);
        const fill =
          p.kind === "pv" && pvActive
            ? "var(--pv-amber, #f59e0b)"
            : p.kind === "teal"
              ? "var(--accent-teal)"
              : "var(--accent-cyan, #00f0ff)";
        return (
          <g
            key={idx}
            className={p.dir > 0 ? "em-jarvis-spin-cw" : "em-jarvis-spin-ccw"}
            style={{ animationDuration: `${p.dur}s`, animationDelay: `${p.delay}s` }}
          >
            <circle
              cx={px}
              cy={py}
              r={p.size}
              fill={fill}
              filter={`url(#${glowFilterId})`}
              className="em-jarvis-twinkle"
              style={{ animationDelay: `${(idx * -0.73).toFixed(2)}s` }}
            />
          </g>
        );
      })}
    </g>
  );
}

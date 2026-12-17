import { useEffect, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Coins, Orbit, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { apiFetch } from "../../lib/api";
import { fmtAbsKw, fmtPct } from "../../lib/format";
import { springSheet, springSnappy, tactileHover, tactileTap } from "../../lib/motionPresets";
import { buildEnergyFlowModel, type NodeId, type QualityKind } from "../shared/energyFlowModel";
import type { TelemetryLive } from "../PowerFlow";
import { ActivityRingsCard } from "./ActivityRingsCard";
import { AnimatedNumber } from "./AnimatedNumber";
import { EmeraldDetailDrawer, EmeraldStatusPill } from "./EmeraldChrome";
import { PvRoofShowcase } from "./PvRoofShowcase";
import { BatteryShowcase, GridShowcase, HomeShowcase, type HomeLoadsPayload } from "./NodeShowcases";

interface Props {
  telemetry: TelemetryLive | null;
  safetyMinW?: number | null;
  safetyMaxW?: number | null;
  selfConsumptionPct?: number | null;
  selfSufficiencyPct?: number | null;
  pvTodayKwh?: number | null;
  loadTodayKwh?: number | null;
  gridImportKwh?: number | null;
  gridExportKwh?: number | null;
  battChargeKwh?: number | null;
  battDischargeKwh?: number | null;
  homeLoads?: HomeLoadsPayload | null;
  deadbandW?: number;
}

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

function shortPvState(pv: number | null, active: boolean): string {
  if (pv == null) return "Non disp.";
  return active ? "Produzione" : "Inattivo";
}

function shortGridState(grid: number | null, imp: boolean, exp: boolean): { text: string; color: string } {
  if (grid == null) return { text: "Non disp.", color: "var(--text-muted)" };
  if (exp) return { text: "↑ Immissione", color: "var(--battery-color)" };
  if (imp) return { text: "↓ Prelievo", color: "var(--drain-crimson)" };
  return { text: "Equilibrio", color: "var(--text-muted)" };
}

function shortHomeState(load: number | null, active: boolean): string {
  if (load == null) return "Non disp.";
  return active ? "Consumo" : "Standby";
}

function shortBattState(batt: number | null, chg: boolean, dis: boolean): { text: string; color: string } {
  if (batt == null) return { text: "Non disp.", color: "var(--text-muted)" };
  if (chg) return { text: "↑ In carica", color: "var(--battery-color)" };
  if (dis) return { text: "↓ In scarica", color: "var(--drain-crimson)" };
  return { text: "In standby", color: "var(--text-muted)" };
}

function formatSplitPower(val: number | null, deadband = 0): { num: string; unit: string } {
  if (val == null || !Number.isFinite(val)) return { num: "N/D", unit: "" };
  const abs = Math.abs(val);
  if (deadband > 0 && abs <= deadband) return { num: "0", unit: "W" };
  if (abs >= 1000) {
    return {
      num: new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs / 1000),
      unit: "kW",
    };
  }
  return { num: String(Math.round(abs)), unit: "W" };
}

function QualityMicroGlyph({ cx, cy, kind }: { cx: number; cy: number; kind: QualityKind }) {
  const palette = {
    measured: { bg: "rgba(52, 214, 160, 0.2)", fg: "var(--battery-color)", glyph: "✓", title: "Dato misurato" },
    derived: { bg: "rgba(167, 139, 250, 0.22)", fg: "var(--home-color)", glyph: "≈", title: "Dato derivato" },
    stale: { bg: "rgba(245, 158, 11, 0.22)", fg: "var(--safety-amber)", glyph: "!", title: "Dato non aggiornato" },
    unavailable: { bg: "rgba(100, 116, 139, 0.22)", fg: "var(--missing-grey)", glyph: "○", title: "Dato assente" },
  }[kind];

  return (
    <g aria-hidden="true">
      <title>{palette.title}</title>
      <circle cx={cx} cy={cy} r="9" fill={palette.bg} stroke={palette.fg} strokeWidth="1" />
      <text x={cx} y={cy + 4} textAnchor="middle" fill={palette.fg} fontSize="12" fontWeight="800">
        {palette.glyph}
      </text>
    </g>
  );
}

interface SourceShare {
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

function NodeSourceAura({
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

function PulseRing({ x, y, radius, color, phase }: {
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

function RadialFlowTrack({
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

function AforeInverterGlyph({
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

function JarvisCoreBackdrop({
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

export function EmeraldEnergyMonitor({
  telemetry,
  safetyMinW,
  safetyMaxW,
  selfConsumptionPct,
  selfSufficiencyPct,
  pvTodayKwh,
  loadTodayKwh,
  gridImportKwh,
  gridExportKwh,
  battChargeKwh,
  battDischargeKwh,
  homeLoads,
  deadbandW = 35,
}: Props) {
  const [pulseId, replayPulse] = useState(0);
  const [selectedNode, setSelectedNode] = useState<NodeId | null>(null);

  const flow = buildEnergyFlowModel(
    telemetry,
    deadbandW,
    safetyMinW,
    safetyMaxW,
    selfConsumptionPct,
  );

  // Real physical heatsink temperature of the Afore inverter (never inflated by DC MPPT sensor offset)
  const invTempLabel =
    telemetry?.temp_c != null && Number.isFinite(telemetry.temp_c)
      ? `${Number(telemetry.temp_c).toFixed(1).replace(".", ",")} °C`
      : null;

  const totalFlowW =
    Math.abs(flow.pv ?? 0) + Math.abs(flow.load ?? 0) + Math.abs(flow.batt ?? 0) + Math.abs(flow.grid ?? 0);
  const jarvisIntensity = Math.min(1, 0.48 + (totalFlowW / 4500) * 0.52);

  // Source-colored flows & dynamic node auras aligned to display deadband (35 W filters BMS/grid micro-jitter)
  const pulse = !telemetry || telemetry.fault || flow.isStale ||
    !(flow.pvActive || flow.gridActive || flow.battActive || flow.loadActive) ? null : pulseId;
  const sourceDeadband = deadbandW;
  const pvSupply = !flow.isStale && (flow.pv ?? 0) > sourceDeadband ? (flow.pv ?? 0) : 0;
  const battSupply = !flow.isStale && (flow.batt ?? 0) < -sourceDeadband ? Math.abs(flow.batt ?? 0) : 0;
  const gridSupply = !flow.isStale && (flow.grid ?? 0) > sourceDeadband ? (flow.grid ?? 0) : 0;

  // House branch: mix of all active energy sources feeding the AC bus
  const homeSources = flow.loadActive
    ? normalizeSourceMix([
        { id: "pv", color: "var(--pv-color)", w: pvSupply },
        { id: "batt", color: "var(--battery-color)", w: battSupply },
        { id: "grid", color: "var(--grid-color)", w: gridSupply },
      ])
    : [];
  const homeFlowColor = homeSources.length === 1 ? homeSources[0].color : flow.loadColor;
  const homeFlowMulti = homeSources.length >= 2;
  const homeParticleColors = buildParticleColors(homeSources, homeFlowColor);
  const homeGradStops = buildGradientStops(homeSources);

  // Grid branch: Import = Grid blue; Export = source exporting (PV yellow, or Battery green, or mix)
  const gridExportSources = flow.gridExport
    ? normalizeSourceMix([
        { id: "pv", color: "var(--pv-color)", w: pvSupply },
        { id: "batt", color: "var(--battery-color)", w: battSupply },
      ])
    : [];
  const gridFlowColor = flow.gridExport
    ? gridExportSources.length >= 1
      ? gridExportSources[0].color
      : "var(--pv-color)"
    : flow.gridColor;
  const gridFlowMulti = flow.gridExport && gridExportSources.length >= 2;
  const gridParticleColors = flow.gridExport
    ? buildParticleColors(gridExportSources, gridFlowColor)
    : undefined;
  const gridGradStops = buildGradientStops(gridExportSources);

  // Battery branch: Discharge = Battery green; Charge = source charging (PV yellow, Grid blue, or mix)
  const battChargeSources = flow.battCharge
    ? normalizeSourceMix([
        { id: "pv", color: "var(--pv-color)", w: pvSupply },
        { id: "grid", color: "var(--grid-color)", w: gridSupply },
      ])
    : [];
  const battFlowColor = flow.battCharge
    ? battChargeSources.length >= 1
      ? battChargeSources[0].color
      : flow.battColor
    : flow.battColor;
  const battFlowMulti = flow.battCharge && battChargeSources.length >= 2;
  const battParticleColors = flow.battCharge
    ? buildParticleColors(battChargeSources, battFlowColor)
    : undefined;
  const battGradStops = buildGradientStops(battChargeSources);

  const onNodeKey = (node: NodeId) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelectedNode((cur) => (cur === node ? null : node));
    }
  };

  const pvSplit = formatSplitPower(flow.pv, deadbandW);
  const gridSplit = formatSplitPower(flow.grid, deadbandW);
  const homeSplit = formatSplitPower(flow.load, deadbandW);
  const battSplit = formatSplitPower(flow.batt, deadbandW);
  const gridState = shortGridState(flow.grid, flow.gridImport, flow.gridExport);
  const battState = shortBattState(flow.batt, flow.battCharge, flow.battDischarge);

  const socClamped = flow.soc != null && Number.isFinite(flow.soc) ? Math.max(0, Math.min(100, flow.soc)) : 0;
  const battRingR = 39;
  const battRingCirc = 2 * Math.PI * battRingR;
  const battRingDash = (socClamped / 100) * battRingCirc;

  const activeSpec = selectedNode ? flow.specs[selectedNode] : null;
  const statusPillTone = !telemetry
    ? "warn"
    : flow.isStale
    ? "warn"
    : telemetry.fault
    ? "err"
    : "ok";
  const statusPillLabel = !telemetry
    ? "In attesa di telemetria"
    : flow.isStale
    ? "Dati non aggiornati"
    : telemetry.fault
    ? "Anomalia inverter"
    : "Flusso attivo";

  const [econOpen, setEconOpen] = useState(false);
  const [tariffs, setTariffs] = useState<{ import_eur_kwh: number; export_eur_kwh: number }>({
    import_eur_kwh: 0.28,
    export_eur_kwh: 0.10,
  });
  const [econPeriod, setEconPeriod] = useState<"today" | "month" | "year">("today");
  const [econSummary, setEconSummary] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    if (!econOpen) return;
    let active = true;
    apiFetch<Record<string, any>>("/api/v1/economics")
      .then((res) => {
        if (active && res) setEconSummary(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [econOpen]);

  useEffect(() => {
    let active = true;
    apiFetch<{ import_eur_kwh?: number; export_eur_kwh?: number }>("/api/v1/settings/tariffs")
      .then((res) => {
        if (!active || !res) return;
        setTariffs({
          import_eur_kwh: Number(res.import_eur_kwh ?? 0.28),
          export_eur_kwh: Number(res.export_eur_kwh ?? 0.10),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!econOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setEconOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [econOpen]);

  const selfProducedKwh =
    loadTodayKwh != null && gridImportKwh != null ? Math.max(0, loadTodayKwh - gridImportKwh) : null;
  const importEur = tariffs.import_eur_kwh;
  const exportEur = tariffs.export_eur_kwh;
  const todaySavingsEur =
    selfProducedKwh != null
      ? selfProducedKwh * importEur + Math.max(0, gridExportKwh ?? 0) * exportEur
      : null;
  const avoidedCostEur = selfProducedKwh != null ? selfProducedKwh * importEur : null;
  const exportRevenueEur = gridExportKwh != null ? Math.max(0, gridExportKwh) * exportEur : null;
  const gridCostEur = gridImportKwh != null ? Math.max(0, gridImportKwh) * importEur : null;
  const fmtEur = (val: number | null, sign = "") =>
    val == null || !Number.isFinite(val) ? "—" : `${sign}${val.toFixed(2).replace(".", ",")} €`;

  return (
    <div className="em-card em-monitor-card">
      <div className="em-monitor-header">
        <div>
          <h2 className="em-card-title">Flussi di potenza</h2>
          <p className="em-card-sub"><span className="sr-only">Flussi radiali istantanei. </span>Seleziona un nodo per i dettagli</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <motion.button
            type="button"
            className="em-econ-trigger-btn"
            onClick={() => setEconOpen(true)}
            title="Apri Bilancio Economico Oggi"
            whileHover={tactileHover}
            whileTap={tactileTap}
          >
            <Coins size={14} aria-hidden="true" />
            <span>Bilancio</span>
            {todaySavingsEur != null && (
              <strong className="mono">
                <AnimatedNumber value={todaySavingsEur} decimals={2} prefix="+" suffix=" €" />
              </strong>
            )}
          </motion.button>
          {pulse !== null && (
            <button type="button" className="em-replay" onClick={() => replayPulse(id => id + 1)}
              title="Riproduci il percorso dell’energia" aria-label="Riproduci il percorso dell’energia">
              <Orbit size={18} aria-hidden="true" />
            </button>
          )}
          <EmeraldStatusPill tone={statusPillTone} label={statusPillLabel} />
        </div>
      </div>

      <p className="sr-only">{flow.accessibleSummary}</p>

      {/* DESKTOP RADIAL SEGMENTED RING + 4 ICONIC CIRCULAR NODES (NO RECTANGLES) */}
      <div className="em-monitor-desktop-wrap">
        <svg
          className="em-radial-svg"
          viewBox="0 0 660 410"
          role="group"
          aria-label="Diagramma radiale flussi energetici Emerald"
        >
          <defs>
            <radialGradient id="em-center-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent-cyan, #00f0ff)" stopOpacity="0.16" />
              <stop offset="52%" stopColor="var(--accent-teal)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0" />
            </radialGradient>
            <filter id="em-particle-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {homeFlowMulti && (
              <linearGradient id="em-d-home-grad" gradientUnits="userSpaceOnUse" x1="382" y1="205" x2="496" y2="205">
                {homeGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {gridFlowMulti && (
              <linearGradient id="em-d-grid-grad" gradientUnits="userSpaceOnUse" x1="278" y1="205" x2="164" y2="205">
                {gridGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {battFlowMulti && (
              <linearGradient id="em-d-batt-grad" gradientUnits="userSpaceOnUse" x1="330" y1="254" x2="330" y2="308">
                {battGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
          </defs>

          {/* Outer segmented structural guide ring connecting the 4 quadrant arcs */}
          <circle
            cx="330"
            cy="205"
            r="156"
            fill="none"
            stroke="var(--accent-teal)"
            strokeWidth="1"
            strokeDasharray="2 10"
            opacity="0.32"
            className="em-hud-orbit"
          />
          <circle
            cx="330"
            cy="205"
            r="142"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="1.2"
            strokeDasharray="6 7"
            opacity="0.75"
          />

          {/* J.A.R.V.I.S. holographic rings, sweeping energy trails & orbital particles */}
          <JarvisCoreBackdrop
            cx={330}
            cy={205}
            scale={1}
            intensity={jarvisIntensity}
            pvActive={flow.pvActive}
            glowFilterId="em-particle-glow"
            auraGradId="em-center-glow"
          />

          {/* Four clean radial arcs from iconic circular nodes toward center hub */}
          <RadialFlowTrack
            id="em-d-pv"
            pulse={pulse}
            incoming={true}
            path="M 330 98 C 330 124 330 140 330 156"
            active={flow.pvActive}
            color={flow.pvColor}
            watts={flow.pv}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-d-grid"
            pulse={pulse}
            incoming={flow.gridImport}
            path="M 164 205 C 210 205 244 205 278 205"
            active={flow.gridActive}
            reverse={flow.gridExport}
            color={gridFlowColor}
            gradientId={gridFlowMulti ? "em-d-grid-grad" : undefined}
            particleColors={gridParticleColors}
            watts={flow.grid}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-d-home"
            pulse={pulse}
            incoming={false}
            path="M 382 205 C 418 205 452 205 496 205"
            active={flow.loadActive}
            color={homeFlowColor}
            gradientId={homeFlowMulti ? "em-d-home-grad" : undefined}
            particleColors={homeParticleColors}
            watts={flow.load}
            deadband={deadbandW}
            dashed={flow.loadQualityKind === "derived"}
          />
          <RadialFlowTrack
            id="em-d-batt"
            pulse={pulse}
            incoming={flow.battDischarge}
            path="M 330 254 C 330 272 330 288 330 308"
            active={flow.battActive}
            reverse={flow.battDischarge}
            color={battFlowColor}
            gradientId={battFlowMulti ? "em-d-batt-grad" : undefined}
            particleColors={battParticleColors}
            watts={flow.batt}
            deadband={deadbandW}
          />

          {/* TOP ICONIC CIRCULAR NODE: FOTOVOLTAICO */}
          {pulse !== null && (
            <g key={pulse} aria-hidden="true">
              {flow.pvActive && <PulseRing x={330} y={62} radius={36} color={flow.pvColor} phase="source" />}
              {flow.gridActive && <PulseRing x={126} y={205} radius={36} color={gridFlowColor} phase={flow.gridImport ? "source" : "sink"} />}
              {flow.loadActive && <PulseRing x={534} y={205} radius={36} color={homeFlowColor} phase="sink" />}
              {flow.battActive && <PulseRing x={330} y={348} radius={39} color={battFlowColor} phase={flow.battDischarge ? "source" : "sink"} />}
              <PulseRing x={330} y={205} radius={54} color={"var(--accent-teal)"} phase="hub" />
            </g>
          )}

          <g
            className={`em-circle-node ${selectedNode === "pv" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Fotovoltaico: ${fmtAbsKw(flow.pv)}`}
            onClick={() => setSelectedNode((c) => (c === "pv" ? null : "pv"))}
            onKeyDown={onNodeKey("pv")}
          >
            <rect x="290" y="22" width="195" height="80" rx="14" fill="transparent" />
            <circle cx="330" cy="62" r="36" fill="var(--bg-surface-2)" stroke={flow.pvColor} strokeWidth="2.2" />
            <circle cx="330" cy="62" r="29" fill="var(--pv-soft)" stroke="none" />
            <g transform="translate(318, 50)" stroke={flow.pvColor} strokeWidth="1.9" fill="none" strokeLinecap="round">
              <circle cx="12" cy="12" r="4.5" fill={flow.pvColor} opacity="0.88" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" />
            </g>
            <QualityMicroGlyph cx={366} cy={26} kind={flow.pvQualityKind} />
            <text x="380" y="45" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Fotovoltaico
            </text>
            <text x="380" y="72" fill={flow.pvColor} fontSize="21" fontWeight="500" className="em-num-tech">
              {pvSplit.num}
              {pvSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {pvSplit.unit}
                </tspan>
              )}
            </text>
            <text x="380" y="90" fill="var(--text-muted)" fontSize="12" fontWeight="600">
              {shortPvState(flow.pv, flow.pvActive)}
            </text>
          </g>

          {/* LEFT ICONIC CIRCULAR NODE: RETE */}
          <NodeSourceAura
            cx={126}
            cy={205}
            r={36}
            sources={gridExportSources}
            active={flow.gridExport}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "grid" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Rete elettrica: ${fmtAbsKw(flow.grid)}`}
            onClick={() => setSelectedNode((c) => (c === "grid" ? null : "grid"))}
            onKeyDown={onNodeKey("grid")}
          >
            <rect x="76" y="165" width="100" height="145" rx="14" fill="transparent" />
            <circle cx="126" cy="205" r="36" fill="var(--bg-surface-2)" stroke={flow.gridColor} strokeWidth="2.2" />
            <circle cx="126" cy="205" r="29" fill="var(--grid-soft)" stroke="none" />
            <g transform="translate(114, 192)" stroke={flow.gridColor} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2v20M7 22l5-16 5 16M5 9h14M6.5 14h11" />
            </g>
            <QualityMicroGlyph cx={162} cy={169} kind={flow.gridQualityKind} />
            <text x="126" y="259" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Rete
            </text>
            <text x="126" y="285" textAnchor="middle" fill={flow.gridColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {gridSplit.num}
              {gridSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {gridSplit.unit}
                </tspan>
              )}
            </text>
            <text x="126" y="303" textAnchor="middle" fill={gridState.color} fontSize="12" fontWeight="600">
              {gridState.text}
            </text>
          </g>

          {/* RIGHT ICONIC CIRCULAR NODE: CASA */}
          <NodeSourceAura
            cx={534}
            cy={205}
            r={36}
            sources={homeSources}
            active={flow.loadActive}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "home" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Casa: ${fmtAbsKw(flow.load)}`}
            onClick={() => setSelectedNode((c) => (c === "home" ? null : "home"))}
            onKeyDown={onNodeKey("home")}
          >
            <rect x="484" y="165" width="100" height="145" rx="14" fill="transparent" />
            <circle cx="534" cy="205" r="36" fill="var(--bg-surface-2)" stroke={flow.loadColor} strokeWidth="2.2" />
            <circle cx="534" cy="205" r="29" fill="var(--home-soft)" stroke="none" />
            <g transform="translate(522, 193)" stroke={flow.loadColor} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </g>
            <QualityMicroGlyph cx={570} cy={169} kind={flow.loadQualityKind} />
            <text x="534" y="259" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Casa
            </text>
            <text x="534" y="285" textAnchor="middle" fill={flow.loadColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {homeSplit.num}
              {homeSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {homeSplit.unit}
                </tspan>
              )}
            </text>
            <text x="534" y="303" textAnchor="middle" fill="var(--text-muted)" fontSize="12" fontWeight="600">
              {shortHomeState(flow.load, flow.loadActive)}
            </text>
          </g>

          {/* BOTTOM ICONIC CIRCULAR NODE: BATTERIA WITH SOC PROGRESS RING */}
          <NodeSourceAura
            cx={330}
            cy={348}
            r={39}
            sources={battChargeSources}
            active={flow.battCharge}
            scale={1}
          />
          <g
            className={`em-circle-node ${selectedNode === "battery" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Batteria: SOC ${fmtPct(flow.soc)}, potenza ${fmtAbsKw(flow.batt)}`}
            onClick={() => setSelectedNode((c) => (c === "battery" ? null : "battery"))}
            onKeyDown={onNodeKey("battery")}
          >
            <rect x="288" y="306" width="195" height="84" rx="14" fill="transparent" />
            <circle cx="330" cy="348" r="39" fill="none" stroke="var(--border-subtle)" strokeWidth="4.5" />
            {flow.soc != null && (
              <circle
                cx="330"
                cy="348"
                r={battRingR}
                fill="none"
                stroke={flow.battColor}
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={`${battRingDash.toFixed(1)} ${battRingCirc.toFixed(1)}`}
                transform="rotate(-90 330 348)"
              />
            )}
            <circle cx="330" cy="348" r="33" fill="var(--bg-surface-2)" stroke="none" />
            <circle cx="330" cy="348" r="27" fill="var(--battery-soft)" stroke="none" />
            <text x="330" y="346" textAnchor="middle" fill={flow.battColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {flow.soc != null ? `${Math.round(flow.soc)}%` : "N/D"}
            </text>
            <text x="330" y="362" textAnchor="middle" fill="var(--text-muted)" fontSize="11.5" fontWeight="600">
              SOC
            </text>
            <QualityMicroGlyph cx={369} cy={309} kind={flow.battQualityKind} />

            <text x="382" y="330" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Batteria
            </text>
            <text x="382" y="356" fill={flow.battColor} fontSize="20" fontWeight="500" className="em-num-tech">
              {battSplit.num}
              {battSplit.unit && (
                <tspan fill="var(--text-muted)" fontSize="12" fontWeight="500">
                  {" "}
                  {battSplit.unit}
                </tspan>
              )}
            </text>
            <text x="382" y="374" fill={battState.color} fontSize="12" fontWeight="600">
              {battState.text}
            </text>
          </g>

          {/* CENTER HUB: AFORE INVERTER CIRCLE */}
          <g
            className={`em-circle-node ${selectedNode === "inverter" ? "selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Inverter Afore: ${flow.invStatusLabel}`}
            onClick={() => setSelectedNode((c) => (c === "inverter" ? null : "inverter"))}
            onKeyDown={onNodeKey("inverter")}
          >
            <circle
              cx="330"
              cy="205"
              r="54"
              fill="var(--bg-surface)"
              stroke={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
              strokeWidth="2.4"
            />
            <circle cx="330" cy="205" r="46" fill="none" stroke="var(--border-subtle)" strokeWidth="1.2" strokeDasharray="3 4" />
            <AforeInverterGlyph
              x={306}
              y={162}
              scale={1}
              statusColor={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
            />
            <text
              x="330"
              y={invTempLabel != null ? "230" : "235"}
              textAnchor="middle"
              fill={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
              fontSize="11.5"
              fontWeight="700"
            >
              {flow.invStatusLabel}
            </text>
            {invTempLabel != null && (
              <text x="330" y="244" textAnchor="middle" fill="var(--text-muted)" fontSize="9.5" fontWeight="500" className="em-num-tech">
                {invTempLabel}
              </text>
            )}
          </g>
        </svg>
      </div>

      {/* MOBILE DEDICATED SIMPLIFIED SVG: 3 TOP CIRCULAR NODES (FV / RETE / CASA) + BATTERIA BELOW */}
      <div className="em-monitor-mobile-wrap">
        <svg
          className="em-radial-svg"
          viewBox="0 0 360 326"
          role="group"
          aria-label="Diagramma flussi energetici mobile Emerald"
        >
          <defs>
            <radialGradient id="em-m-center-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--accent-cyan, #00f0ff)" stopOpacity="0.16" />
              <stop offset="55%" stopColor="var(--accent-teal)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0" />
            </radialGradient>
            <filter id="em-m-particle-glow" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {homeFlowMulti && (
              <linearGradient id="em-m-home-grad" gradientUnits="userSpaceOnUse" x1="220" y1="180" x2="300" y2="100">
                {homeGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {gridFlowMulti && (
              <linearGradient id="em-m-grid-grad" gradientUnits="userSpaceOnUse" x1="180" y1="140" x2="180" y2="100">
                {gridGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
            {battFlowMulti && (
              <linearGradient id="em-m-batt-grad" gradientUnits="userSpaceOnUse" x1="180" y1="220" x2="144" y2="252">
                {battGradStops.map((s, i) => (
                  <stop key={i} offset={s.offset} stopColor={s.color} />
                ))}
              </linearGradient>
            )}
          </defs>

          <JarvisCoreBackdrop
            cx={180}
            cy={180}
            scale={0.68}
            intensity={jarvisIntensity}
            pvActive={flow.pvActive}
            glowFilterId="em-m-particle-glow"
            auraGradId="em-m-center-glow"
          />

          <RadialFlowTrack
            id="em-m-pv"
            pulse={pulse}
            incoming={true}
            path="M 60 100 C 60 152 108 180 140 180"
            active={flow.pvActive}
            color={flow.pvColor}
            glowFilterId="em-m-particle-glow"
            watts={flow.pv}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-m-grid"
            pulse={pulse}
            incoming={flow.gridImport}
            path="M 180 100 L 180 140"
            active={flow.gridActive}
            reverse={flow.gridExport}
            color={gridFlowColor}
            gradientId={gridFlowMulti ? "em-m-grid-grad" : undefined}
            particleColors={gridParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.grid}
            deadband={deadbandW}
          />
          <RadialFlowTrack
            id="em-m-home"
            pulse={pulse}
            incoming={false}
            path="M 300 100 C 300 152 252 180 220 180"
            active={flow.loadActive}
            reverse={true}
            color={homeFlowColor}
            gradientId={homeFlowMulti ? "em-m-home-grad" : undefined}
            particleColors={homeParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.load}
            deadband={deadbandW}
            dashed={flow.loadQualityKind === "derived"}
          />
          <RadialFlowTrack
            id="em-m-batt"
            pulse={pulse}
            incoming={flow.battDischarge}
            path="M 180 220 C 180 236 144 238 144 252"
            active={flow.battActive}
            reverse={flow.battDischarge}
            color={battFlowColor}
            gradientId={battFlowMulti ? "em-m-batt-grad" : undefined}
            particleColors={battParticleColors}
            glowFilterId="em-m-particle-glow"
            watts={flow.batt}
            deadband={deadbandW}
          />

          {/* Top Left: PV Circle (Labels cleanly above circle) */}
          {pulse !== null && (
            <g key={pulse} aria-hidden="true">
              {flow.pvActive && <PulseRing x={60} y={72} radius={25} color={flow.pvColor} phase="source" />}
              {flow.gridActive && <PulseRing x={180} y={72} radius={25} color={gridFlowColor} phase={flow.gridImport ? "source" : "sink"} />}
              {flow.loadActive && <PulseRing x={300} y={72} radius={25} color={homeFlowColor} phase="sink" />}
              {flow.battActive && <PulseRing x={144} y={282} radius={30} color={battFlowColor} phase={flow.battDischarge ? "source" : "sink"} />}
              <PulseRing x={180} y={180} radius={42} color={"var(--accent-teal)"} phase="hub" />
            </g>
          )}

          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Fotovoltaico: ${fmtAbsKw(flow.pv)}`}
            onClick={() => setSelectedNode("pv")}
            onKeyDown={onNodeKey("pv")}
          >
            <rect x="24" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="60" cy="72" r="30" fill="transparent" />
            <text x="60" y="16" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              FV
            </text>
            <text x="60" y="34" textAnchor="middle" fill={flow.pvColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {pvSplit.num} {pvSplit.unit}
            </text>
            <circle cx="60" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.pvColor} strokeWidth="2.2" />
            <g transform="translate(48, 60)" stroke={flow.pvColor} strokeWidth="1.8" fill="none">
              <circle cx="12" cy="12" r="4" fill={flow.pvColor} />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </g>
            <QualityMicroGlyph cx={94} cy={55} kind={flow.pvQualityKind} />
          </g>

          {/* Top Center: Grid Circle */}
          <NodeSourceAura
            cx={180}
            cy={72}
            r={25}
            sources={gridExportSources}
            active={flow.gridExport}
            scale={0.72}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Rete: ${fmtAbsKw(flow.grid)}`}
            onClick={() => setSelectedNode("grid")}
            onKeyDown={onNodeKey("grid")}
          >
            <rect x="144" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="180" cy="72" r="30" fill="transparent" />
            <text x="180" y="16" textAnchor="middle" fill={flow.gridActive ? gridState.color : "var(--text-secondary)"} fontSize="11.5" fontWeight="700">
              {flow.gridExport ? "↑ Rete" : flow.gridImport ? "↓ Rete" : "Rete"}
            </text>
            <text x="180" y="34" textAnchor="middle" fill={flow.gridColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {gridSplit.num} {gridSplit.unit}
            </text>
            <circle cx="180" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.gridColor} strokeWidth="2.2" />
            <g transform="translate(168, 60)" stroke={flow.gridColor} strokeWidth="1.8" fill="none">
              <path d="M12 2v20M7 22l5-16 5 16M5 9h14" />
            </g>
            <QualityMicroGlyph cx={214} cy={55} kind={flow.gridQualityKind} />
          </g>

          {/* Top Right: Home Circle */}
          <NodeSourceAura
            cx={300}
            cy={72}
            r={25}
            sources={homeSources}
            active={flow.loadActive}
            scale={0.72}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Casa: ${fmtAbsKw(flow.load)}`}
            onClick={() => setSelectedNode("home")}
            onKeyDown={onNodeKey("home")}
          >
            <rect x="264" y="4" width="72" height="96" rx="12" fill="transparent" />
            <circle cx="300" cy="72" r="30" fill="transparent" />
            <text x="300" y="16" textAnchor="middle" fill="var(--text-secondary)" fontSize="12" fontWeight="700">
              Casa
            </text>
            <text x="300" y="34" textAnchor="middle" fill={flow.loadColor} fontSize="13" fontWeight="500" className="em-num-tech">
              {homeSplit.num} {homeSplit.unit}
            </text>
            <circle cx="300" cy="72" r="25" fill="var(--bg-surface-2)" stroke={flow.loadColor} strokeWidth="2.2" />
            <g transform="translate(288, 60)" stroke={flow.loadColor} strokeWidth="1.8" fill="none">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </g>
            <QualityMicroGlyph cx={334} cy={55} kind={flow.loadQualityKind} />
          </g>

          {/* Center Afore Circle */}
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Inverter Afore: ${flow.invStatusLabel}`}
            onClick={() => setSelectedNode("inverter")}
            onKeyDown={onNodeKey("inverter")}
          >
            <circle cx="180" cy="180" r="42" fill="var(--bg-surface)" stroke="var(--accent-teal)" strokeWidth="2.2" />
            <AforeInverterGlyph
              x={162}
              y={146}
              scale={0.76}
              statusColor={telemetry?.fault ? "var(--fault-red)" : flow.isStale ? "var(--safety-amber)" : "var(--accent-teal)"}
            />
            <text x="180" y={invTempLabel != null ? "200" : "205"} textAnchor="middle" fill="var(--accent-teal)" fontSize="10.5" fontWeight="700">
              {flow.invStatusLabel}
            </text>
            {invTempLabel != null && (
              <text x="180" y="212" textAnchor="middle" fill="var(--text-muted)" fontSize="9" fontWeight="500" className="em-num-tech">
                {invTempLabel}
              </text>
            )}
          </g>

          {/* Bottom Battery Circle with SOC ring */}
          <NodeSourceAura
            cx={144}
            cy={282}
            r={30}
            sources={battChargeSources}
            active={flow.battCharge}
            scale={0.78}
          />
          <g
            className="em-circle-node"
            role="button"
            tabIndex={0}
            aria-label={`Batteria: SOC ${fmtPct(flow.soc)}, ${fmtAbsKw(flow.batt)}`}
            onClick={() => setSelectedNode("battery")}
            onKeyDown={onNodeKey("battery")}
          >
            <rect x="108" y="248" width="172" height="70" rx="14" fill="transparent" />
            <circle cx="144" cy="282" r="34" fill="transparent" />
            <circle cx="144" cy="282" r="30" fill="none" stroke="var(--border-subtle)" strokeWidth="4" />
            {flow.soc != null && (
              <circle
                cx="144"
                cy="282"
                r="30"
                fill="none"
                stroke={flow.battColor}
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={`${((socClamped / 100) * 2 * Math.PI * 30).toFixed(1)} ${(2 * Math.PI * 30).toFixed(1)}`}
                transform="rotate(-90 144 282)"
              />
            )}
            <circle cx="144" cy="282" r="24" fill="var(--bg-surface-2)" />
            <text x="144" y="287" textAnchor="middle" fill={flow.battColor} fontSize="12.5" fontWeight="500" className="em-num-tech">
              {flow.soc != null ? `${Math.round(flow.soc)}%` : "N/D"}
            </text>
            <QualityMicroGlyph cx={179} cy={253} kind={flow.battQualityKind} />
            <text x="192" y="278" fill={flow.battColor} fontSize="15" fontWeight="500" className="em-num-tech">
              {battSplit.num} {battSplit.unit}
            </text>
            <text x="192" y="297" fill={battState.color} fontSize="12" fontWeight="600">
              {battState.text}
            </text>
          </g>
        </svg>
      </div>

      {/* Node Detail Drawer (Desktop slide-over, Mobile full-screen overlay) */}
      <EmeraldDetailDrawer
        open={Boolean(activeSpec)}
        title={activeSpec?.title ?? ""}
        subtitle={
          selectedNode === "pv"
            ? "Produzione in tempo reale per falda (Ovest / Est)"
            : selectedNode === "grid"
            ? "Scambio istantaneo e bilancio giornaliero con la rete"
            : selectedNode === "battery"
            ? "Stato dei moduli LFP, potenza DC e ciclo giornaliero"
            : selectedNode === "home"
            ? "Consumo domestico istantaneo e mix delle sorgenti"
            : "Misure elettriche e provenienza campione"
        }
        accentColor={activeSpec?.accent}
        onClose={() => setSelectedNode(null)}
      >
        {selectedNode === "pv" && (
          <PvRoofShowcase telemetry={telemetry} pvTodayKwh={pvTodayKwh} deadbandW={deadbandW} />
        )}
        {selectedNode === "grid" && (
          <GridShowcase
            telemetry={telemetry}
            gridImportKwh={gridImportKwh}
            gridExportKwh={gridExportKwh}
            deadbandW={deadbandW}
          />
        )}
        {selectedNode === "battery" && (
          <BatteryShowcase
            telemetry={telemetry}
            battChargeKwh={battChargeKwh}
            battDischargeKwh={battDischargeKwh}
            deadbandW={deadbandW}
          />
        )}
        {selectedNode === "home" && (
          <HomeShowcase
            telemetry={telemetry}
            loadKwh={loadTodayKwh}
            selfConsumptionPct={selfConsumptionPct}
            selfSufficiencyPct={selfSufficiencyPct}
            homeLoads={homeLoads}
            deadbandW={deadbandW}
          />
        )}
        {activeSpec && (
          <div className="em-node-detail-list">
            {activeSpec.rows.map(([k, v]) => (
              <div key={k} className="em-node-detail-row">
                <span className="em-node-detail-k">{k}</span>
                <strong className="em-node-detail-v mono">{v}</strong>
              </div>
            ))}
          </div>
        )}
      </EmeraldDetailDrawer>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {econOpen && (
              <motion.div
                key="em-econ-backdrop"
                className="ems-modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-labelledby="em-econ-modal-title"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) setEconOpen(false);
                }}
              >
                <motion.div
                  className="ems-modal-card em-econ-modal"
                  initial={{ opacity: 0, scale: 0.95, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 8 }}
                  transition={springSheet}
                >
                  <div className="em-econ-head" style={{ marginBottom: 16 }}>
                    <div>
                      <h3
                        id="em-econ-modal-title"
                        style={{ margin: 0, display: "flex", alignItems: "center", gap: 8, fontSize: 16 }}
                      >
                        <Coins size={18} style={{ color: "#10f5a0" }} aria-hidden="true" />
                        <span>Bilancio Economico Oggi</span>
                      </h3>
                      <p className="card-sub" style={{ marginTop: 4 }}>
                        Tariffe attive: Acquisto{" "}
                        <strong className="mono">{importEur.toFixed(3).replace(".", ",")} €/kWh</strong> · Immissione{" "}
                        <strong className="mono">{exportEur.toFixed(3).replace(".", ",")} €/kWh</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn"
                      aria-label="Chiudi popup Economics"
                      onClick={() => setEconOpen(false)}
                      style={{ padding: "6px 8px" }}
                    >
                      <X size={16} />
                    </button>
                  </div>

                  <div className="seg-group" style={{ marginBottom: 14 }} role="tablist" aria-label="Periodo bilancio economico">
                    {(
                      [
                        { id: "today", label: "Oggi" },
                        { id: "month", label: "Mese" },
                        { id: "year", label: "Anno" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        role="tab"
                        aria-selected={econPeriod === p.id}
                        className={`seg-btn ${econPeriod === p.id ? "active" : ""}`}
                        style={{ position: "relative" }}
                        onClick={() => setEconPeriod(p.id)}
                      >
                        {econPeriod === p.id && (
                          <motion.span
                            layoutId="econ-period-pill"
                            className="seg-btn-active-bg"
                            transition={springSnappy}
                            aria-hidden="true"
                          />
                        )}
                        <span style={{ position: "relative", zIndex: 1 }}>{p.label}</span>
                      </button>
                    ))}
                  </div>

                  {(() => {
                    const pData = econPeriod !== "today" ? econSummary?.[econPeriod] : null;
                    const pBenefit = pData ? pData.total_benefit_eur : todaySavingsEur;
                    const pAvoided = pData ? pData.avoided_cost_eur : avoidedCostEur;
                    const pExportRev = pData ? pData.export_revenue_eur : exportRevenueEur;
                    const pGridCost = pData ? pData.grid_cost_eur : gridCostEur;
                    const pSelfKwh = pData ? pData.self_produced_kwh : selfProducedKwh;
                    const pExpKwh = pData ? pData.grid_export_kwh : gridExportKwh;
                    const pImpKwh = pData ? pData.grid_import_kwh : gridImportKwh;
                    const pLabel = econPeriod === "today" ? "oggi" : econPeriod === "month" ? "nel mese" : "nell'anno";
                    return (
                  <div className="em-econ-grid em-econ-grid-2">
                    <div className="em-econ-tile em-econ-hero">
                      <span className="em-econ-k">Risparmio totale {pLabel}</span>
                      <strong className="em-econ-v mono" style={{ color: "#10f5a0" }}>
                        {pBenefit != null ? (
                          <AnimatedNumber value={pBenefit} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pBenefit, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">Beneficio FV + Batteria</small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Spesa evitata (Autoconsumo)</span>
                      <strong className="em-econ-v mono" style={{ color: "var(--accent-teal)" }}>
                        {pAvoided != null ? (
                          <AnimatedNumber value={pAvoided} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pAvoided, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pSelfKwh != null ? `${Number(pSelfKwh).toFixed(2).replace(".", ",")} kWh coperti` : "—"}
                      </small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Ricavo immissione (SSP)</span>
                      <strong className="em-econ-v mono" style={{ color: "#38bdf8" }}>
                        {pExportRev != null ? (
                          <AnimatedNumber value={pExportRev} decimals={2} prefix="+" suffix=" €" />
                        ) : (
                          fmtEur(pExportRev, "+")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pExpKwh != null ? `${Number(pExpKwh).toFixed(2).replace(".", ",")} kWh immessi` : "—"}
                      </small>
                    </div>
                    <div className="em-econ-tile">
                      <span className="em-econ-k">Costo prelievo rete</span>
                      <strong className="em-econ-v mono" style={{ color: "#fb7185" }}>
                        {pGridCost != null ? (
                          <AnimatedNumber value={pGridCost} decimals={2} prefix="-" suffix=" €" />
                        ) : (
                          fmtEur(pGridCost, "-")
                        )}
                      </strong>
                      <small className="em-econ-sub">
                        {pImpKwh != null ? `${Number(pImpKwh).toFixed(2).replace(".", ",")} kWh prelevati` : "—"}
                      </small>
                    </div>
                  </div>
                    );
                  })()}

                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border-subtle)" }}>
                    <ActivityRingsCard
                      title="Efficienza energetica oggi"
                      rings={[
                        { label: "Autoconsumo", valuePct: selfConsumptionPct ?? null, color: "var(--pv-color)" },
                        { label: "Autosufficienza", valuePct: selfSufficiencyPct ?? null, color: "var(--accent-teal)" },
                        { label: "SOC Batteria", valuePct: flow.soc ?? null, color: "var(--battery-color)" },
                      ]}
                    />
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

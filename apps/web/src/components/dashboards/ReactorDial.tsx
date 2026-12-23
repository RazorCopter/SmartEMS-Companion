import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { BatteryMedium, Flame, Home, Sun, UtilityPole, type LucideIcon } from "lucide-react";
import { dayPeak, daySegments, niceStep, strategyBands, type DayPoint } from "../../lib/dayProfile";
import { strategyLabel } from "../../lib/format";
import type { WaterHeaterView } from "../../lib/waterHeater";
import type { TodayPlan } from "../../lib/plantStatus";
import { AforeInverterGlyph } from "../emerald/AforeInverterGlyph";
import { JarvisCoreBackdrop, NodeSourceAura, PulseRing, RadialFlowTrack, buildFlowPaint, flowIntensity } from "../emerald/flowMotion";
import type { TelemetryLive } from "../PowerFlow";
import type { DerivedEnergyFlow } from "../shared/energyFlowModel";
import { BUCKET_HOURS, ND, STRATEGY_COLOR, fmtValue, useElementWidth, withUnit } from "./instruments";

const C = 460;
const BASE = 322;
const OUTWARD = 74;
const INWARD = 34;
const NODE = 185;
/** The water heater sits between house and battery and is fed by the house. */
const HEATER = C + 131;
/** From the edge of the house node to the edge of the heater, relative to the heater's center. */
const HEATER_WIRE = [37, -90, 14, -34];
const BARS_PER_HOUR = 6;
const GLOW = "dx-particle-glow";
/** Below this a reading counts as zero, for the drawing and for the colors of the sources. */
export const FLOW_DEADBAND_W = 20;

function polar(r: number, hour: number): [number, number] {
  const a = ((hour / 24) * 360 - 90) * (Math.PI / 180);
  return [C + r * Math.cos(a), C + r * Math.sin(a)];
}

function at(r: number, hour: number): string {
  const [x, y] = polar(r, hour);
  return `${x.toFixed(1)} ${y.toFixed(1)}`;
}

function ray(r0: number, r1: number, hour: number): string {
  return `M${at(r0, hour)}L${at(r1, hour)}`;
}

function arc(r: number, from: number, to: number): string {
  const end = Math.min(to, from + 23.98);
  return `M${at(r, from)}A${r} ${r} 0 ${end - from > 12 ? 1 : 0} 1 ${at(r, end)}`;
}

const socRadius = (soc: number) => 236 + (soc / 100) * 46;

/** Ten-minute averages, drawn as radial bars. */
function bars(points: DayPoint[], key: "pv" | "load"): Array<{ hour: number; value: number }> {
  const bins = new Map<number, { sum: number; n: number }>();
  for (const p of points) {
    const v = p[key];
    if (v == null) continue;
    const bin = Math.floor(p.hour * BARS_PER_HOUR + 1e-6);
    const b = bins.get(bin) ?? { sum: 0, n: 0 };
    bins.set(bin, { sum: b.sum + v, n: b.n + 1 });
  }
  return [...bins].map(([bin, b]) => ({ hour: (bin + 0.5) / BARS_PER_HOUR, value: b.sum / b.n }));
}

function hourLabel(hour: number): string {
  const min = Math.round(hour * 60);
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function split(w: number | null, signed = false): [string, string] {
  if (w == null) return [ND, ""];
  return Math.abs(w) >= 1000 ? [fmtValue(w / 1000, 2, signed), "kW"] : [fmtValue(w, 0, signed), "W"];
}

function Node({
  x,
  y,
  icon: Icon,
  color,
  value,
  note,
  compact,
}: {
  x: number;
  y: number;
  icon: LucideIcon;
  color: string;
  value: [string, string];
  note?: string;
  compact: boolean;
}) {
  const size = compact ? 48 : 22;
  return (
    <g>
      <circle cx={x} cy={y} r="44" fill="var(--bg-canvas)" stroke={color} strokeWidth={compact ? 3 : 2.5} />
      <Icon x={x - size / 2} y={compact ? y - size / 2 : y - 31} width={size} height={size} color={color} strokeWidth={1.7} aria-hidden="true" />
      {!compact && (
        <>
          <text x={x} y={y + 12} className="dx-dial-num" fontSize="18" fill={color}>{value[0]}</text>
          <text x={x} y={y + 29} className="dx-dial-unit" fontSize="13">{note ? `${value[1]}, ${note}` : value[1]}</text>
        </>
      )}
    </g>
  );
}

interface Props {
  telemetry: TelemetryLive | null;
  flow: DerivedEnergyFlow;
  points: DayPoint[];
  nowHour: number;
  plan: TodayPlan | null;
  reservePct: number | null;
  /** Changes to play the whole sequence again: the day drawn from midnight, then the pulse through the plant. */
  replay: number;
  /** False with old data, a fault or nothing moving: then nothing travels along the wires. */
  live: boolean;
  /** Time of the last reading: each new one sends a ping from the hand. */
  readingAt: string;
  heater?: WaterHeaterView | null;
}

/** Live flows around the inverter, inside a 24 h dial of what today has looked like so far. */
export function ReactorDial({ telemetry, flow, points, nowHour, plan, reservePct, replay, live, readingAt, heater }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>(900);
  const compact = width < 560;
  const [cursor, setCursor] = useState<number | null>(null);
  const [drawnReplay, setDrawnReplay] = useState<number | null>(null);

  const day = useMemo(() => {
    const pv = bars(points, "pv").filter((b) => b.value > 10);
    const load = bars(points, "load");
    const pvPeak = dayPeak(points, "pv") ?? 0;
    const loadPeak = dayPeak(points, "load") ?? 0;
    // One scale for both sides, so that a bar outward and one inward can be compared by eye.
    const perWatt = Math.min(OUTWARD / Math.max(pvPeak, 500), INWARD / Math.max(loadPeak, 200));
    return {
      perWatt,
      step: niceStep(OUTWARD / perWatt),
      pv: pv.map((b) => ray(BASE + 2, BASE + 2 + b.value * perWatt, b.hour)).join(""),
      load: load.map((b) => ray(BASE - 3, BASE - 3 - Math.max(0, b.value) * perWatt, b.hour)).join(""),
      soc: daySegments(points, "soc", BUCKET_HOURS).map((seg) => `M${seg.map((p) => at(socRadius(p.value), p.hour)).join("L")}`).join(""),
      bands: strategyBands(points, BUCKET_HOURS),
    };
  }, [points]);

  const near = useMemo(() => {
    if (cursor == null) return null;
    let best: DayPoint | null = null;
    for (const p of points) if (!best || Math.abs(p.hour - cursor) < Math.abs(best.hour - cursor)) best = p;
    return best && Math.abs(best.hour - cursor) <= BUCKET_HOURS * 2 ? best : null;
  }, [cursor, points]);

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width - 0.5;
    const y = (e.clientY - box.top) / box.height - 0.5;
    if (Math.hypot(x, y) < 0.24) {
      setCursor(null);
      return;
    }
    setCursor(((Math.atan2(y, x) / (2 * Math.PI)) * 24 + 30) % 24);
  };

  const { pv, load, grid, batt, soc } = flow;
  const batteryRing = 2 * Math.PI * 50;
  const deadline = plan ? plan.deadlineMinute / 60 : null;
  const paint = buildFlowPaint(flow, FLOW_DEADBAND_W);
  // Wires are drawn in their own units, larger on a phone so that the particles stay visible.
  const zoom = compact ? 2 : 1.35;
  const hubEdge = 88 / zoom;
  const far = 141 / zoom;
  const batteryFar = 135 / zoom;
  const drawing = points.length > 0 && drawnReplay !== replay;
  const nowTurn = { "--dx-now": `${(nowHour / 24) * 360}deg`, "--dx-rest": 1 - nowHour / 24 } as CSSProperties;
  const track = { pulse: live ? replay : null, glowFilterId: GLOW, deadband: FLOW_DEADBAND_W };
  const markers = [
    { key: "soc", r: soc != null ? socRadius(soc) : null, color: "var(--battery-color)", size: 6, title: `SOC adesso ${withUnit(soc, "%")}` },
    { key: "pv", r: flow.pvActive && pv != null ? BASE + 2 + Math.min(OUTWARD, pv * day.perWatt) : null, color: "var(--pv-color)", size: 5, title: `Sole adesso ${withUnit(pv, "W")}` },
    { key: "load", r: flow.loadActive && load != null ? BASE - 3 - Math.min(INWARD, load * day.perWatt) : null, color: "var(--home-color)", size: 5, title: `Casa adesso ${withUnit(load, "W")}` },
  ];
  const stateColor = flow.isStale || !telemetry ? "var(--missing-grey)" : telemetry.fault ? "var(--fault-red)" : "var(--battery-color)";

  return (
    <div ref={ref} className={`dx-dial ${flow.isStale ? "dx-stale" : ""}`}>
      <div className="dx-dial-stage">
        <svg
          viewBox={compact ? "-12 -12 944 944" : "0 0 920 920"}
          role="img"
          aria-label={`Flussi adesso: fotovoltaico ${withUnit(pv, "W")}, casa ${withUnit(load, "W")}, batteria ${withUnit(batt, "W")} al ${withUnit(soc, "%")}, rete ${withUnit(grid, "W")}. Attorno, le 24 ore di oggi: i valori sono anche nella pagina Storico.`}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setCursor(null)}
        >
          <defs>
            <radialGradient id="dx-center-glow">
              <stop offset="0%" stopColor="var(--accent-teal)" stopOpacity=".2" />
              <stop offset="55%" stopColor="var(--accent-teal)" stopOpacity=".07" />
              <stop offset="100%" stopColor="var(--accent-teal)" stopOpacity="0" />
            </radialGradient>
            <filter id={GLOW} x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            {[
              { id: "dx-home-grad", stops: paint.home.stops, x1: hubEdge, y1: 0, x2: far, y2: 0 },
              { id: "dx-grid-grad", stops: paint.grid.stops, x1: -hubEdge, y1: 0, x2: -far, y2: 0 },
              { id: "dx-battery-grad", stops: paint.battery.stops, x1: 0, y1: hubEdge, x2: 0, y2: batteryFar },
            ].map(({ id, stops, ...line }) => (
              <linearGradient key={id} id={id} gradientUnits="userSpaceOnUse" {...line}>
                {stops.map((stop, i) => <stop key={i} offset={stop.offset} stopColor={stop.color} />)}
              </linearGradient>
            ))}
            {drawing && (
              <mask id="dx-day-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="920" height="920">
                <path
                  key={replay}
                  d={arc(322, 0, 24)}
                  pathLength={1}
                  fill="none"
                  stroke="white"
                  strokeWidth="184"
                  className="dx-day-reveal"
                  style={nowTurn}
                  onAnimationEnd={() => setDrawnReplay(replay)}
                />
              </mask>
            )}
          </defs>

          {/* 24 h bezel */}
          {Array.from({ length: 144 }, (_, i) => {
            const major = i % 6 === 0;
            return <path key={i} d={ray(413, major ? 423 : 418, i / 6)} stroke="var(--accent-teal)" strokeOpacity={major ? 0.7 : 0.28} strokeWidth={major ? 1.6 : 1} />;
          })}
          {Array.from({ length: 8 }, (_, i) => {
            const [x, y] = polar(compact ? 444 : 440, i * 3);
            return (
              <text key={i} x={x} y={y + (compact ? 10 : 5)} className="dx-dial-hour" fontSize={compact ? 30 : 14}>
                {String(i * 3).padStart(2, "0")}
              </text>
            );
          })}

          <g mask={drawing ? "url(#dx-day-mask)" : undefined}>
          {/* Strategy ring */}
          {day.bands.map((b) => (
            <path key={b.from} d={arc(406, b.from, b.to)} fill="none" stroke={STRATEGY_COLOR[b.strategy] ?? "var(--missing-grey)"} strokeWidth="6">
              <title>{`${strategyLabel(b.strategy)} dalle ${hourLabel(b.from)} alle ${hourLabel(Math.min(b.to, nowHour))}`}</title>
            </path>
          ))}
          </g>
          {plan?.active && deadline != null && (
            <path d={arc(406, nowHour, deadline)} fill="none" stroke="var(--home-color)" strokeOpacity=".5" strokeWidth="6" strokeDasharray="4 5" className="dx-plan-march" />
          )}

          {/* Power bars: PV outward, house inward, same scale */}
          <path d={arc(BASE + 38, nowHour, 24)} fill="none" stroke="var(--accent-teal)" strokeOpacity=".05" strokeWidth="74" />
          <circle cx={C} cy={C} r={BASE} fill="none" stroke="var(--accent-teal)" strokeOpacity=".45" />
          {Array.from({ length: Math.floor(OUTWARD / (day.step * day.perWatt)) }, (_, i) => (
            <circle key={i} cx={C} cy={C} r={BASE + 2 + (i + 1) * day.step * day.perWatt} fill="none" stroke="var(--accent-teal)" strokeOpacity=".16" />
          ))}
          <g mask={drawing ? "url(#dx-day-mask)" : undefined}>
            <path d={day.pv} stroke="var(--pv-color)" strokeWidth="7.5" />
            <path d={day.load} stroke="var(--home-color)" strokeWidth="6.5" />
          </g>

          {/* State of charge */}
          <circle cx={C} cy={C} r={socRadius(0)} fill="none" stroke="var(--battery-color)" strokeOpacity=".22" />
          <circle cx={C} cy={C} r={socRadius(100)} fill="none" stroke="var(--battery-color)" strokeOpacity=".28" strokeDasharray="2 6" />
          {reservePct != null && (
            <circle cx={C} cy={C} r={socRadius(reservePct)} fill="none" stroke="var(--safety-amber)" strokeOpacity=".55" strokeDasharray="3 6" />
          )}
          <path d={day.soc} fill="none" stroke="var(--battery-color)" strokeWidth="3" mask={drawing ? "url(#dx-day-mask)" : undefined} />
          {live && flow.battActive && !drawing && day.soc && (
            <g className="dx-comet" fill="none" strokeLinecap="round" pointerEvents="none" aria-hidden="true">
              <path d={day.soc} pathLength={100} stroke="var(--battery-color)" strokeOpacity=".35" strokeWidth="11" strokeDasharray="7 193" />
              <path d={day.soc} pathLength={100} stroke="white" strokeWidth="2.5" strokeDasharray="5 195" />
            </g>
          )}

          {/* Hands */}
          <path d={ray(230, 425, nowHour)} stroke="var(--text-primary)" strokeWidth="2" />
          {deadline != null && <path d={ray(BASE, 425, deadline)} stroke="var(--safety-amber)" strokeWidth="2.5" strokeDasharray="4 4" />}
          {markers.map((m) => {
            if (m.r == null) return null;
            const [x, y] = polar(m.r, nowHour);
            return (
              <g key={m.key} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} color={m.color}>
                <title>{m.title}</title>
                {live && <circle key={readingAt} r={m.size} className="dx-ping" />}
                <circle r={m.size} fill="currentColor" stroke="var(--bg-canvas)" strokeWidth="1.5" />
              </g>
            );
          })}
          {drawing && (
            <g key={replay} className="dx-day-head" style={nowTurn} aria-hidden="true">
              <path d={ray(230, 414, 0)} stroke="var(--accent-teal)" strokeOpacity=".3" strokeWidth="14" />
              <path d={ray(230, 414, 0)} stroke="white" strokeWidth="2.5" />
            </g>
          )}
          {near && <path d={ray(230, 425, near.hour + BUCKET_HOURS / 2)} stroke="var(--accent-teal)" strokeWidth="2" />}

          {/* Core */}
          {!flow.isStale && telemetry && (
            <JarvisCoreBackdrop cx={C} cy={C} scale={1.5} intensity={flowIntensity(flow)} pvActive={flow.pvActive} glowFilterId={GLOW} auraGradId="dx-center-glow" />
          )}
          <g className="dx-spin">
            <circle cx={C} cy={C} r="104" fill="none" stroke="var(--accent-teal)" strokeWidth="3" strokeDasharray="70 26 18 26 120 40" />
          </g>
          <g className="dx-spin dx-spin-rev">
            <circle cx={C} cy={C} r="116" fill="none" stroke="var(--battery-color)" strokeOpacity=".6" strokeWidth="1.5" strokeDasharray="3 9" />
            <circle cx={C} cy={C} r="126" fill="none" stroke="var(--accent-teal)" strokeOpacity=".45" strokeWidth="2" strokeDasharray="90 60 30 80" />
          </g>
          <g transform={`translate(${C} ${C}) scale(${zoom})`}>
            <RadialFlowTrack id="dx-pv" path={`M0 ${-far}V${-hubEdge}`} incoming active={flow.pvActive} color={flow.pvColor} watts={pv} {...track} />
            <RadialFlowTrack
              id="dx-grid"
              path={`M${-far} 0H${-hubEdge}`}
              incoming={flow.gridImport}
              active={flow.gridActive}
              reverse={flow.gridExport}
              color={paint.grid.color}
              gradientId={paint.grid.multi ? "dx-grid-grad" : undefined}
              particleColors={paint.grid.particles}
              watts={grid}
              {...track}
            />
            <RadialFlowTrack
              id="dx-home"
              path={`M${hubEdge} 0H${far}`}
              incoming={false}
              active={flow.loadActive}
              color={paint.home.color}
              gradientId={paint.home.multi ? "dx-home-grad" : undefined}
              particleColors={paint.home.particles}
              watts={load}
              {...track}
            />
            <RadialFlowTrack
              id="dx-battery"
              path={`M0 ${hubEdge}V${batteryFar}`}
              incoming={flow.battDischarge}
              active={flow.battActive}
              reverse={flow.battDischarge}
              color={paint.battery.color}
              gradientId={paint.battery.multi ? "dx-battery-grad" : undefined}
              particleColors={paint.battery.particles}
              watts={batt}
              {...track}
            />
          </g>
          {live && (
            <g key={replay} aria-hidden="true">
              {flow.pvActive && <PulseRing x={C} y={C - NODE} radius={44} color={flow.pvColor} phase="source" />}
              {flow.gridActive && <PulseRing x={C - NODE} y={C} radius={44} color={paint.grid.color} phase={flow.gridImport ? "source" : "sink"} />}
              {flow.loadActive && <PulseRing x={C + NODE} y={C} radius={44} color={paint.home.color} phase="sink" />}
              {flow.battActive && <PulseRing x={C} y={C + NODE} radius={50} color={paint.battery.color} phase={flow.battDischarge ? "source" : "sink"} />}
              <PulseRing x={C} y={C} radius={88} color="var(--accent-teal)" phase="hub" />
            </g>
          )}
          <NodeSourceAura cx={C + NODE} cy={C} r={44} sources={paint.home.sources} active={flow.loadActive} />
          <NodeSourceAura cx={C - NODE} cy={C} r={44} sources={paint.grid.sources} active={flow.gridExport} />
          <NodeSourceAura cx={C} cy={C + NODE} r={50} sources={paint.battery.sources} active={flow.battCharge} />
          <circle cx={C} cy={C} r="88" fill="var(--bg-canvas)" stroke="var(--accent-teal)" strokeWidth="2.5" />
          {compact ? (
            <AforeInverterGlyph x={C - 48} y={C - 54} scale={2} statusColor={stateColor} />
          ) : (
            <>
              <AforeInverterGlyph x={C - 34} y={C - 66} scale={1.42} statusColor={stateColor} />
              <text x={C} y={C + 35} className="dx-dial-num" fontSize="17" fill="var(--text-primary)">{withUnit(telemetry?.temp_c, "°C", 1)}</text>
              <text x={C} y={C + 57} className="dx-dial-state" fontSize="14" fill={stateColor}>{flow.invStatusLabel}</text>
            </>
          )}
          <Node x={C} y={C - NODE} icon={Sun} color="var(--pv-color)" value={split(pv)} compact={compact} />
          <Node x={C + NODE} y={C} icon={Home} color="var(--home-color)" value={split(load)} compact={compact} />
          <Node x={C - NODE} y={C} icon={UtilityPole} color="var(--grid-color)" value={split(grid, true)} compact={compact} />
          {heater?.detail && (
            <g opacity={heater.on ? 1 : 0.7}>
              <title>{`Scaldabagno ${withUnit(heater.watts, "W")}: ${heater.title}`}</title>
              <g transform={`translate(${HEATER} ${HEATER}) scale(${zoom})`}>
                <RadialFlowTrack id="dx-heater" path={`M${HEATER_WIRE[0] / zoom} ${HEATER_WIRE[1] / zoom}L${HEATER_WIRE[2] / zoom} ${HEATER_WIRE[3] / zoom}`} incoming={false} active={live && heater.heating} color="var(--heat-color)" watts={heater.watts} {...track} />
              </g>
              <circle cx={HEATER} cy={HEATER} r="36" fill="var(--bg-canvas)" stroke="var(--heat-color)" strokeWidth={compact ? 3 : 2.5} strokeDasharray={heater.on ? undefined : "5 5"} />
              <Flame x={HEATER - (compact ? 20 : 10)} y={HEATER - (compact ? 20 : 27)} width={compact ? 40 : 20} height={compact ? 40 : 20} color="var(--heat-color)" fill={heater.heating ? "var(--heat-color)" : "none"} strokeWidth={1.7} aria-hidden="true" />
              {!compact && (
                <>
                  <text x={HEATER} y={HEATER + 11} className="dx-dial-num" fontSize="16" fill="var(--heat-color)">{split(heater.watts)[0]}</text>
                  <text x={HEATER} y={HEATER + 26} className="dx-dial-unit" fontSize="12">{split(heater.watts)[1]}</text>
                </>
              )}
            </g>
          )}
          <circle cx={C} cy={C + NODE} r="50" fill="none" stroke="var(--bg-elevated)" strokeWidth="5" />
          {soc != null && (
            <circle
              cx={C}
              cy={C + NODE}
              r="50"
              fill="none"
              stroke="var(--battery-color)"
              strokeWidth="5"
              strokeDasharray={`${((batteryRing * soc) / 100).toFixed(1)} ${batteryRing.toFixed(1)}`}
              transform={`rotate(-90 ${C} ${C + NODE})`}
            />
          )}
          <Node x={C} y={C + NODE} icon={BatteryMedium} color="var(--battery-color)" value={split(batt, true)} note={soc != null ? `${Math.round(soc)}%` : undefined} compact={compact} />
        </svg>
        {live && <div className="dx-sweep" style={{ width: compact ? "86.9%" : "89.1%" }} aria-hidden="true" />}
      </div>
      <p className="dx-dial-readout mono">
        {near ? (
          <>
            <strong>{hourLabel(near.hour)}</strong>
            <span style={{ color: "var(--pv-color)" }}>FV {withUnit(near.pv, "W")}</span>
            <span style={{ color: "var(--home-color)" }}>Casa {withUnit(near.load, "W")}</span>
            <span style={{ color: "var(--battery-color)" }}>Batt. {withUnit(near.battery, "W", 0, true)}</span>
            <span style={{ color: "var(--grid-color)" }}>Rete {withUnit(near.grid, "W", 0, true)}</span>
            <span>SOC {withUnit(near.soc, "%")}</span>
          </>
        ) : (
          <span>
            {points.length ? `Un cerchio ogni ${day.step >= 1000 ? withUnit(day.step / 1000, "kW") : withUnit(day.step, "W")}. Passa sul quadrante per leggere un'ora.` : "Storico di oggi non ancora disponibile."}
          </span>
        )}
      </p>
    </div>
  );
}

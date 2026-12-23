import { useMemo, useState, type PointerEvent } from "react";
import { BatteryMedium, Home, Sun, UtilityPole, type LucideIcon } from "lucide-react";
import { dayPeak, daySegments, niceStep, strategyBands, type DayPoint } from "../../lib/dayProfile";
import { strategyLabel } from "../../lib/format";
import type { TodayPlan } from "../../lib/plantStatus";
import { AforeInverterGlyph } from "../emerald/AforeInverterGlyph";
import type { TelemetryLive } from "../PowerFlow";
import type { DerivedEnergyFlow } from "../shared/energyFlowModel";
import { BUCKET_HOURS, ND, STRATEGY_COLOR, fmtValue, useElementWidth, withUnit } from "./instruments";

const C = 460;
const BASE = 322;
const OUTWARD = 74;
const INWARD = 34;
const NODE = 185;
const BARS_PER_HOUR = 6;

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

interface FlowProps {
  d: string;
  active: boolean;
  reverse?: boolean;
  color: string;
}

function Flow({ d, active, reverse, color }: FlowProps) {
  if (!active) return <path d={d} className="dx-wire-idle" />;
  return (
    <>
      <path d={d} fill="none" stroke={color} strokeOpacity=".25" strokeWidth="9" />
      <path d={d} fill="none" stroke={color} strokeWidth="3.5" className={reverse ? "dx-flow dx-flow-rev" : "dx-flow"} />
    </>
  );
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
}

/** Live flows around the inverter, inside a 24 h dial of what today has looked like so far. */
export function ReactorDial({ telemetry, flow, points, nowHour, plan, reservePct }: Props) {
  const [ref, width] = useElementWidth<HTMLDivElement>(900);
  const compact = width < 560;
  const [cursor, setCursor] = useState<number | null>(null);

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
  // Color of the energy on the way: what the house or the battery is living on right now.
  const homeSource =
    flow.gridImport && (grid ?? 0) > Math.max(pv ?? 0, -(batt ?? 0)) ? "var(--grid-color)" : flow.battDischarge && -(batt ?? 0) > (pv ?? 0) ? "var(--battery-color)" : "var(--pv-color)";
  const chargeSource = flow.pvActive && (pv ?? 0) >= (grid ?? 0) ? "var(--pv-color)" : "var(--grid-color)";
  const stateColor = flow.isStale || !telemetry ? "var(--missing-grey)" : telemetry.fault ? "var(--fault-red)" : "var(--battery-color)";

  return (
    <div ref={ref} className={`dx-dial ${flow.isStale ? "dx-stale" : ""}`}>
      <svg
        viewBox={compact ? "-12 -12 944 944" : "0 0 920 920"}
        role="img"
        aria-label={`Flussi adesso: fotovoltaico ${withUnit(pv, "W")}, casa ${withUnit(load, "W")}, batteria ${withUnit(batt, "W")} al ${withUnit(soc, "%")}, rete ${withUnit(grid, "W")}. Attorno, le 24 ore di oggi: i valori sono anche nella pagina Storico.`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setCursor(null)}
      >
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

        {/* Strategy ring */}
        {day.bands.map((b) => (
          <path key={b.from} d={arc(406, b.from, b.to)} fill="none" stroke={STRATEGY_COLOR[b.strategy] ?? "var(--missing-grey)"} strokeWidth="6">
            <title>{`${strategyLabel(b.strategy)} dalle ${hourLabel(b.from)} alle ${hourLabel(Math.min(b.to, nowHour))}`}</title>
          </path>
        ))}
        {plan?.active && deadline != null && (
          <path d={arc(406, nowHour, deadline)} fill="none" stroke="var(--home-color)" strokeOpacity=".5" strokeWidth="6" strokeDasharray="4 5" />
        )}

        {/* Power bars: PV outward, house inward, same scale */}
        <path d={arc(BASE + 38, nowHour, 24)} fill="none" stroke="var(--accent-teal)" strokeOpacity=".05" strokeWidth="74" />
        <circle cx={C} cy={C} r={BASE} fill="none" stroke="var(--accent-teal)" strokeOpacity=".45" />
        {Array.from({ length: Math.floor(OUTWARD / (day.step * day.perWatt)) }, (_, i) => (
          <circle key={i} cx={C} cy={C} r={BASE + 2 + (i + 1) * day.step * day.perWatt} fill="none" stroke="var(--accent-teal)" strokeOpacity=".16" />
        ))}
        <path d={day.pv} stroke="var(--pv-color)" strokeWidth="7.5" />
        <path d={day.load} stroke="var(--home-color)" strokeWidth="6.5" />

        {/* State of charge */}
        <circle cx={C} cy={C} r={socRadius(0)} fill="none" stroke="var(--battery-color)" strokeOpacity=".22" />
        <circle cx={C} cy={C} r={socRadius(100)} fill="none" stroke="var(--battery-color)" strokeOpacity=".28" strokeDasharray="2 6" />
        {reservePct != null && (
          <circle cx={C} cy={C} r={socRadius(reservePct)} fill="none" stroke="var(--safety-amber)" strokeOpacity=".55" strokeDasharray="3 6" />
        )}
        <path d={day.soc} fill="none" stroke="var(--battery-color)" strokeWidth="3" />
        {soc != null && <circle cx={polar(socRadius(soc), nowHour)[0]} cy={polar(socRadius(soc), nowHour)[1]} r="6" fill="var(--battery-color)" />}

        {/* Hands */}
        <path d={ray(230, 425, nowHour)} stroke="var(--text-primary)" strokeWidth="2" />
        {deadline != null && <path d={ray(BASE, 425, deadline)} stroke="var(--safety-amber)" strokeWidth="2.5" strokeDasharray="4 4" />}
        {near && <path d={ray(230, 425, near.hour + BUCKET_HOURS / 2)} stroke="var(--accent-teal)" strokeWidth="2" />}

        {/* Core */}
        <g className="dx-spin">
          <circle cx={C} cy={C} r="104" fill="none" stroke="var(--accent-teal)" strokeWidth="3" strokeDasharray="70 26 18 26 120 40" />
        </g>
        <g className="dx-spin dx-spin-rev">
          <circle cx={C} cy={C} r="116" fill="none" stroke="var(--battery-color)" strokeOpacity=".6" strokeWidth="1.5" strokeDasharray="3 9" />
          <circle cx={C} cy={C} r="126" fill="none" stroke="var(--accent-teal)" strokeOpacity=".45" strokeWidth="2" strokeDasharray="90 60 30 80" />
        </g>
        <Flow d={`M${C} ${C - 141}V${C - 88}`} active={flow.pvActive} color="var(--pv-color)" />
        <Flow d={`M${C + 88} ${C}H${C + 141}`} active={flow.loadActive} color={homeSource} />
        <Flow d={`M${C} ${C + 88}V${C + 135}`} active={flow.battActive} reverse={flow.battDischarge} color={flow.battDischarge ? "var(--battery-color)" : chargeSource} />
        <Flow d={`M${C - 141} ${C}H${C - 88}`} active={flow.gridActive} reverse={flow.gridExport} color="var(--grid-color)" />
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

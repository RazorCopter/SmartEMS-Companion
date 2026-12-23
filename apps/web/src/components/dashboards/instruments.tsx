import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { DayPoint, DaySeriesKey } from "../../lib/dayProfile";
import { daySegments } from "../../lib/dayProfile";

export const BUCKET_HOURS = 5 / 60;
export const ND = "N/D" as const;

export const STRATEGY_COLOR: Record<string, string> = {
  SELF_USE: "var(--battery-color)",
  CHARGE_FIRST: "var(--home-color)",
  TARGET_SOC: "var(--accent-teal)",
  MAINTENANCE: "var(--safety-amber)",
  SAFE_MODE: "var(--fault-red)",
  NATIVE_INVERTER: "var(--missing-grey)",
};

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Italian number with a real minus sign, or N/D: a missing reading is never shown as zero. */
export function fmtValue(v: unknown, digits = 0, signed = false): string {
  if (!isNumber(v)) return ND;
  const rounded = Number(v.toFixed(digits)) + 0;
  const text = new Intl.NumberFormat("it-IT", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(rounded));
  return `${rounded < 0 ? "−" : signed && rounded > 0 ? "+" : ""}${text}`;
}

export function withUnit(v: unknown, unit: string, digits = 0, signed = false): string {
  return isNumber(v) ? `${fmtValue(v, digits, signed)}${unit === "%" ? "" : " "}${unit}` : ND;
}

/** Width of an element, for drawings whose geometry (not just scale) depends on the room they have. */
export function useElementWidth<T extends HTMLElement>(fallback: number): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export function Panel({
  title,
  sub,
  right,
  color,
  className = "",
  children,
}: {
  title: string;
  sub?: ReactNode;
  right?: ReactNode;
  color?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`em-card dx-panel ${className}`.trim()} aria-label={title}>
      <header className="dx-panel-head">
        <h2 style={color ? { color } : undefined}>
          {title}
          {sub != null && <span className="dx-panel-sub">{sub}</span>}
        </h2>
        {right}
      </header>
      {children}
    </section>
  );
}

export function Readout({
  value,
  unit,
  color,
  size = 26,
  digits = 0,
  signed = false,
}: {
  value: unknown;
  unit: string;
  color?: string;
  size?: number;
  digits?: number;
  signed?: boolean;
}) {
  return (
    <span className="dx-readout" style={{ fontSize: size, color: isNumber(value) ? color : "var(--text-muted)" }}>
      {fmtValue(value, digits, signed)}
      {isNumber(value) && <small> {unit}</small>}
    </span>
  );
}

export function Cell({ label, children, color }: { label: string; children: ReactNode; color?: string }) {
  return (
    <div className="dx-cell">
      <dt>{label}</dt>
      <dd style={color ? { color } : undefined}>{children}</dd>
    </div>
  );
}

export function Cells({ columns = 3, children }: { columns?: number; children: ReactNode }) {
  return (
    <dl className="dx-cells" style={{ "--dx-cols": columns } as CSSProperties}>
      {children}
    </dl>
  );
}

export function KeyRow({ label, children, color }: { label: ReactNode; children: ReactNode; color?: string }) {
  return (
    <div className="dx-row">
      <dt>{label}</dt>
      <dd style={color ? { color } : undefined}>{children}</dd>
    </div>
  );
}

export function Bar({ pct, color, height = 8 }: { pct: number | null; color: string; height?: number }) {
  return (
    <div className="dx-bar" style={{ height }} aria-hidden="true">
      <span style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: color }} />
    </div>
  );
}

/** Battery charge as discrete cells, with the reserve marked. */
export function ChargeCells({ pct, reservePct, count = 20 }: { pct: number | null; reservePct?: number | null; count?: number }) {
  return (
    <div className="dx-charge" role="img" aria-label={pct != null ? `Carica ${Math.round(pct)} per cento` : "Carica non disponibile"}>
      {Array.from({ length: count }, (_, i) => {
        const upper = ((i + 1) * 100) / count;
        const on = pct != null && upper <= pct + 100 / count / 2;
        const reserve = reservePct != null && upper <= reservePct;
        return <span key={i} className={`${on ? "on" : ""} ${reserve ? "reserve" : ""}`.trim() || undefined} />;
      })}
    </div>
  );
}

/** Today's trace, 0-24 h on the full width so that every sparkline shares the same clock. */
export function DayTrace({ points, series, color, label }: { points: DayPoint[]; series: DaySeriesKey; color: string; label: string }) {
  const segments = daySegments(points, series, BUCKET_HOURS);
  const values = segments.flat().map((p) => p.value);
  if (!values.length) return <div className="dx-trace dx-trace-empty">Nessun dato oggi</div>;
  const top = Math.max(...values, 100);
  const bottom = Math.min(...values, 0);
  const x = (h: number) => (h / 24) * 240;
  const y = (v: number) => 57 - ((v - bottom) / (top - bottom)) * 54;
  const zero = y(0).toFixed(1);
  return (
    <div className="dx-trace">
      <svg viewBox="0 0 240 60" preserveAspectRatio="none" role="img" aria-label={`${label} oggi: massimo ${withUnit(Math.max(...values), "W")}`}>
        {[6, 12, 18].map((h) => <path key={h} d={`M${x(h)} 0V60`} className="dx-trace-hour" />)}
        <path d={`M0 ${zero}H240`} className="dx-trace-zero" />
        {segments.map((seg) => {
          const line = seg.map((p) => `${x(p.hour).toFixed(1)} ${y(p.value).toFixed(1)}`).join("L");
          return (
            <g key={seg[0].hour}>
              <path d={`M${x(seg[0].hour).toFixed(1)} ${zero}L${line}L${x(seg[seg.length - 1].hour).toFixed(1)} ${zero}Z`} fill={color} fillOpacity=".16" />
              <path d={`M${line}`} fill="none" stroke={color} strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Battery power against the limits in force: bar = measured, line = commanded, dark ends = not allowed now. */
export function PowerScale({
  minW,
  maxW,
  commandW,
  measuredW,
}: {
  minW: number | null;
  maxW: number | null;
  commandW: number | null;
  measuredW: number | null;
}) {
  if (minW == null || maxW == null) return <p className="dx-note">Limiti di potenza non disponibili.</p>;
  const range = Math.max(Math.abs(minW), Math.abs(maxW), Math.abs(commandW ?? 0), Math.abs(measuredW ?? 0), 500);
  const x = (w: number) => 50 + (w / range) * 45;
  const from = Math.min(0, measuredW ?? 0);
  const to = Math.max(0, measuredW ?? 0);
  return (
    <div
      className="dx-scale"
      role="img"
      aria-label={`Comando ${withUnit(commandW, "W")}, misura ${withUnit(measuredW, "W")}, limiti da ${withUnit(minW, "W")} a ${withUnit(maxW, "W")}`}
    >
      <span className="dx-scale-track" />
      <span className="dx-scale-allowed" style={{ left: `${x(minW)}%`, width: `${x(maxW) - x(minW)}%` }} />
      {measuredW != null && (
        <span
          className="dx-scale-measured"
          style={{ left: `${x(from)}%`, width: `${x(to) - x(from)}%`, background: measuredW < 0 ? "var(--drain-crimson)" : "var(--battery-color)" }}
        />
      )}
      {[-1, -0.5, 0, 0.5, 1].map((k) => (
        <span key={k} className="dx-scale-tick" style={{ left: `${x(k * range)}%` }}>
          <i>{fmtValue(k * range)}</i>
        </span>
      ))}
      {commandW != null && <span className="dx-scale-command" style={{ left: `${x(commandW)}%` }} />}
    </div>
  );
}

export function Legend({ items }: { items: Array<{ label: string; color: string; shape?: "bar" | "line" | "dash" }> }) {
  return (
    <ul className="dx-legend">
      {items.map(({ label, color, shape = "bar" }) => (
        <li key={label}>
          <span className={`dx-legend-${shape}`} style={{ color }} aria-hidden="true" />
          {label}
        </li>
      ))}
    </ul>
  );
}

import { localMinuteOfDay } from "./plantStatus";

/** One bucket of today's history, placed on the local 24 h dial. `null` always means "no data". */
export interface DayPoint {
  hour: number;
  pv: number | null;
  load: number | null;
  battery: number | null;
  grid: number | null;
  soc: number | null;
  strategy: string | null;
}

export interface StrategyBand {
  from: number;
  to: number;
  strategy: string;
}

interface HistoryPoint {
  timestamp: string;
  pv_w?: number | null;
  load_w?: number | null;
  battery_w?: number | null;
  grid_w?: number | null;
  soc?: number | null;
  strategy?: string | null;
}

export type DaySeriesKey = "pv" | "load" | "battery" | "grid" | "soc";

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function buildDayProfile(series: HistoryPoint[] | undefined, timezone: string): DayPoint[] {
  return (series ?? []).map((p) => ({
    hour: localMinuteOfDay(p.timestamp, timezone) / 60,
    pv: num(p.pv_w),
    load: num(p.load_w),
    battery: num(p.battery_w),
    grid: num(p.grid_w),
    soc: num(p.soc),
    strategy: p.strategy ?? null,
  }));
}

/** Largest reading of the day, or null when the day has none. */
export function dayPeak(points: DayPoint[], key: DaySeriesKey): number | null {
  let peak: number | null = null;
  for (const p of points) {
    const v = p[key];
    if (v != null && (peak == null || v > peak)) peak = v;
  }
  return peak;
}

/** Splits a series where a reading is missing or more than two buckets apart, so gaps stay visible. */
export function daySegments(points: DayPoint[], key: DaySeriesKey, bucketHours: number): Array<Array<{ hour: number; value: number }>> {
  const out: Array<Array<{ hour: number; value: number }>> = [];
  let last: number | null = null;
  for (const p of points) {
    const value = p[key];
    if (value == null) {
      last = null;
      continue;
    }
    if (last == null || p.hour - last > bucketHours * 2.5 || p.hour < last) out.push([]);
    out[out.length - 1].push({ hour: p.hour, value });
    last = p.hour;
  }
  return out;
}

/** Consecutive buckets with the same strategy, merged. */
export function strategyBands(points: DayPoint[], bucketHours: number): StrategyBand[] {
  const bands: StrategyBand[] = [];
  for (const p of points) {
    if (!p.strategy) continue;
    const prev = bands[bands.length - 1];
    if (prev && prev.strategy === p.strategy && p.hour - prev.to <= bucketHours && p.hour >= prev.from) {
      prev.to = p.hour + bucketHours;
    } else {
      bands.push({ from: p.hour, to: p.hour + bucketHours, strategy: p.strategy });
    }
  }
  return bands.map((b) => ({ ...b, to: Math.min(24, b.to) }));
}

/** Round step (1, 2 or 5 times a power of ten) that splits `max` in two to four parts. */
export function niceStep(max: number): number {
  const raw = Math.max(max, 1) / 2;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n >= 5 ? 5 : n >= 2 ? 2 : 1) * pow;
}

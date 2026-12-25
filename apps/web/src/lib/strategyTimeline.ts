export type View = [number, number];

export interface CompactInterval {
  id: string;
  strategy: string;
  started_at: string;
  ended_at: string;
  duration_s: number;
  decision_count: number;
  clipped?: boolean;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Closest zoom: ten seconds across the whole timeline. */
export const MIN_SPAN_MS = 10 * SECOND;

const partsFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Rome", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function romeParts(ms: number): Record<string, string> {
  return Object.fromEntries(partsFormat.formatToParts(ms).map((p) => [p.type, p.value]));
}

export function fmtClock(ms: number, seconds = false): string {
  const p = romeParts(ms);
  return `${p.hour}:${p.minute}${seconds ? `:${p.second}` : ""}`;
}

export function fmtDayMonth(ms: number): string {
  const p = romeParts(ms);
  return `${p.day}/${p.month}`;
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / SECOND));
  if (s < 60) return `${s} s`;
  if (s < 600) return s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60} min`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} min`;
  return mins % 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins / 60}h`;
}

export function mergeStrategyIntervals(raw: CompactInterval[]): CompactInterval[] {
  const phases: CompactInterval[] = [];
  for (const interval of [...raw].sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))) {
    const previous = phases[phases.length - 1];
    if (previous?.strategy === interval.strategy) {
      if (Date.parse(interval.ended_at) > Date.parse(previous.ended_at)) previous.ended_at = interval.ended_at;
      previous.duration_s = (Date.parse(previous.ended_at) - Date.parse(previous.started_at)) / 1000;
      previous.decision_count += interval.decision_count;
      previous.clipped ||= interval.clipped;
    } else {
      phases.push({ ...interval, id: String(interval.id) });
    }
  }
  return phases;
}

/** Keeps a view inside the bounds without changing its length, unless it is longer than them. */
export function clampView([from, to]: View, [start, end]: View): View {
  const span = Math.min(Math.max(to - from, Math.min(MIN_SPAN_MS, end - start)), end - start);
  const left = Math.min(Math.max(from, start), end - span);
  return [left, left + span];
}

/** Scales the view by `factor` (<1 zooms in) while the instant under `anchor` (0..1) stays still. */
export function zoomView(view: View, bounds: View, factor: number, anchor: number): View {
  const total = bounds[1] - bounds[0];
  const span = Math.min(total, Math.max(Math.min(MIN_SPAN_MS, total), (view[1] - view[0]) * factor));
  const at = view[0] + (view[1] - view[0]) * anchor;
  return clampView([at - span * anchor, at + span * (1 - anchor)], bounds);
}

const STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400,
  172800, 604800, 1209600, 2592000,
].map((s) => s * SECOND);

function romeOffset(ms: number): number {
  const p = romeParts(ms);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / SECOND) * SECOND;
}

export function timeTicks([from, to]: View, width: number, minGap = 84): { ms: number; label: string; day: boolean }[] {
  const maxCount = Math.max(1, Math.floor(width / minGap));
  const step = STEPS.find((s) => (to - from) / s <= maxCount) ?? STEPS[STEPS.length - 1];
  const ticks: { ms: number; label: string; day: boolean }[] = [];
  // Step on the local wall clock, so that day ticks fall on midnight also across a DST change.
  for (let local = Math.ceil((from + romeOffset(from)) / step) * step; ; local += step) {
    const guess = local - romeOffset(from);
    const ms = local - romeOffset(guess);
    if (ms > to) break;
    if (ms < from) continue;
    const day = local % DAY === 0;
    ticks.push({ ms, day, label: day ? fmtDayMonth(ms) : fmtClock(ms, step < MINUTE) });
  }
  return ticks;
}

export interface PlacedCard {
  index: number;
  lane: "top" | "bottom";
  x: number;
  /** Where the connector touches both the card and its phase. */
  stem: number;
}

/**
 * Gives each phase in view a card that stays above or below its own stretch of the rail.
 * Phases are drawn to scale, so not all cards can fit: `priority` decides who goes first.
 */
export function placeCards(
  phases: { from: number; to: number; priority: number }[], view: View, width: number, cardWidth: number, gap = 10,
): { cards: PlacedCard[]; hidden: number[] } {
  const w = Math.min(cardWidth, width);
  const px = (ms: number) => ((ms - view[0]) / (view[1] - view[0])) * width;
  const taken: Record<"top" | "bottom", number[]> = { top: [], bottom: [] };
  const cards: PlacedCard[] = [];
  const hidden: number[] = [];
  const order = phases.map((p, index) => ({ ...p, index }))
    .filter((p) => p.to >= view[0] && p.from <= view[1])
    .sort((a, b) => b.priority - a.priority || a.index - b.index);
  for (const p of order) {
    const left = Math.max(0, px(p.from));
    const right = Math.min(width, px(p.to));
    const inset = Math.min(14, w / 2);
    const min = Math.max(0, Math.min(left - w + inset, width - w));
    const max = Math.max(0, Math.min(right - inset, width - w));
    const ideal = Math.min(max, Math.max(min, (left + right) / 2 - w / 2));
    const sides = p.index % 2 ? (["top", "bottom"] as const) : (["bottom", "top"] as const);
    let best: PlacedCard | null = null;
    for (const lane of sides) {
      const spots = [ideal, ...taken[lane].flatMap((x) => [x - w - gap, x + w + gap])]
        .filter((x) => x >= min && x <= max && taken[lane].every((t) => Math.abs(t - x) >= w + gap - 0.01))
        .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal));
      if (spots.length) {
        const x = spots[0];
        const stem = Math.min(Math.min(x + w, right), Math.max(Math.max(x, left), (left + right) / 2));
        best = { index: p.index, lane, x, stem };
        break;
      }
    }
    if (best) {
      taken[best.lane].push(best.x);
      cards.push(best);
    } else {
      hidden.push(p.index);
    }
  }
  return { cards: cards.sort((a, b) => a.index - b.index), hidden };
}

export interface TimelineEvent {
  id: string;
  ms: number;
  title: string;
  detail?: string | null;
  severity?: string;
}

/** Joins the events that would overlap at this zoom; zooming in splits them again. */
export function clusterEvents(events: TimelineEvent[], view: View, width: number, minGap = 28) {
  const clusters: { x: number; items: TimelineEvent[] }[] = [];
  for (const ev of [...events].sort((a, b) => a.ms - b.ms)) {
    if (ev.ms < view[0] || ev.ms > view[1]) continue;
    const x = ((ev.ms - view[0]) / (view[1] - view[0])) * width;
    const last = clusters[clusters.length - 1];
    if (last && x - last.x < minGap) last.items.push(ev);
    else clusters.push({ x, items: [ev] });
  }
  return clusters;
}

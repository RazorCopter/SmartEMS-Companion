import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Minus, Plus, X } from "lucide-react";
import { strategyLabel } from "../lib/format";
import {
  clampView, clusterEvents, fmtClock, fmtDayMonth, fmtDuration, placeCards, timeTicks, zoomView,
  type CompactInterval, type TimelineEvent, type View,
} from "../lib/strategyTimeline";

type Props = {
  phases: CompactInterval[];
  bounds: View;
  events: TimelineEvent[];
  colors: Record<string, { bg: string; fg: string; ring: string }>;
  /** Applies a period to the whole page. */
  onZoom: (range: View) => void;
};

const pct = (n: number) => `${n * 100}%`;
const isWarning = (ev: TimelineEvent) => ev.severity === "warning" || ev.severity === "error";
const stamp = (ms: number) => `${fmtDayMonth(ms)} ${fmtClock(ms, true)}`;

export function StrategyTimeline({ phases, bounds, events, colors, onZoom }: Props) {
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  // null follows the whole period, also while its end moves forward with the clock.
  const [zoomed, setZoomed] = useState<View | null>(null);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);

  const total = bounds[1] - bounds[0];
  const view = zoomed ? clampView(zoomed, bounds) : bounds;
  const span = view[1] - view[0];
  const live = useRef({ view, bounds });
  live.current = { view, bounds };

  const show = (next: View) => {
    const b = live.current.bounds;
    const v = clampView(next, b);
    // Several wheel ticks can arrive before the next render.
    live.current.view = v;
    setZoomed(v[1] - v[0] >= (b[1] - b[0]) * 0.999 ? null : v);
  };
  const zoomBy = (factor: number, anchor = 0.5) => show(zoomView(live.current.view, live.current.bounds, factor, anchor));
  const panBy = (fraction: number) => {
    const [from, to] = live.current.view;
    const shift = (to - from) * fraction;
    show([from + shift, to + shift]);
  };
  /** Shows a stretch with some room around it, enough to see what comes before and after. */
  const focus = (from: number, to: number) => {
    const room = Math.max((to - from) * 0.4, 8000);
    show([from - room, to + room]);
  };

  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(el);
    // React attaches wheel as passive: only a native listener can keep the page still.
    const onWheel = (e: WheelEvent) => {
      const { view: v, bounds: b } = live.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      const whole = v[1] - v[0] >= (b[1] - b[0]) * 0.999;
      // Nothing left to zoom out or move: let the page scroll.
      if (whole && (sideways || e.deltaY >= 0)) return;
      e.preventDefault();
      if (sideways) {
        panBy(((e.deltaX || e.deltaY) * unit) / (el.clientWidth || 1));
        return;
      }
      const box = el.getBoundingClientRect();
      const anchor = Math.min(1, Math.max(0, (e.clientX - box.left) / (box.width || 1)));
      zoomBy(Math.exp(Math.max(-240, Math.min(240, e.deltaY * unit)) * 0.0032), anchor);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer?.disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, []);

  // One pointer moves the timeline, two pinch it.
  const pointers = useRef(new Map<number, number>());
  const moved = useRef(false);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (pointers.current.size === 0) moved.current = false;
    pointers.current.set(e.pointerId, e.clientX);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(e.pointerId);
    if (before === undefined) return;
    if (e.pointerType === "mouse" && e.buttons === 0) { onPointerEnd(e); return; }
    if (!moved.current) {
      if (Math.abs(e.clientX - before) < 5) return;
      moved.current = true;
      setDragging(true);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const box = e.currentTarget.getBoundingClientRect();
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, e.clientX);
    if (other === undefined) {
      panBy((before - e.clientX) / box.width);
    } else {
      const was = Math.max(20, Math.abs(before - other));
      const now = Math.max(20, Math.abs(e.clientX - other));
      zoomBy(was / now, ((e.clientX + other) / 2 - box.left) / box.width);
    }
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowLeft") panBy(-0.2);
    else if (e.key === "ArrowRight") panBy(0.2);
    else if (e.key === "+" || e.key === "=") zoomBy(0.5);
    else if (e.key === "-") zoomBy(2);
    else if (e.key === "0") setZoomed(null);
    else return;
    e.preventDefault();
  };

  const spans = useMemo(() => phases.map((p) => {
    const from = Date.parse(p.started_at);
    const to = Date.parse(p.ended_at);
    return { from, to, priority: (p.strategy === "SAFE_MODE" ? 1e15 : 0) + (to - from) };
  }), [phases]);
  const cardWidth = width < 520 ? 158 : 208;
  const { cards, hidden } = placeCards(spans, view, width, cardWidth);
  const clusters = clusterEvents(events, view, width);
  const ticks = timeTicks(view, width);
  const openEvents = events.filter((ev) => openIds.includes(ev.id)).sort((a, b) => a.ms - b.ms);
  const at = (ms: number) => (ms - view[0]) / span;
  const colorOf = (strategy: string) => colors[strategy] ?? colors.NATIVE_INVERTER;
  const changes = Math.max(0, phases.length - 1);

  return (
    <section className="card">
      <div className="card-header" style={{ flexWrap: "wrap", gap: 8 }}>
        <div>
          <h2 className="card-title">Timeline Strategie</h2>
          <p className="card-sub">
            {changes === 1 ? "1 cambio" : `${changes} cambi`} di strategia · Rotella o pizzico per ingrandire, trascina per spostarti
            {hidden.length > 0 && <strong className="st-hidden"> · {hidden.length === 1 ? "1 fase troppo vicina" : `${hidden.length} fasi troppo vicine`}: ingrandisci per leggerle</strong>}
          </p>
        </div>
        <div className="st-tools">
          <span className="st-range mono">{stamp(view[0])} – {stamp(view[1])} · {fmtDuration(span)}</span>
          {zoomed && <button type="button" className="btn primary" onClick={() => onZoom([Math.round(view[0]), Math.round(view[1])])}>Analizza intervallo</button>}
          {zoomed && <button type="button" className="btn" onClick={() => setZoomed(null)}>Tutto il periodo</button>}
          <span className="st-zoom-buttons">
            <button type="button" className="btn" aria-label="Riduci" disabled={!zoomed} onClick={() => zoomBy(2)}><Minus size={15} /></button>
            <button type="button" className="btn" aria-label="Ingrandisci" onClick={() => zoomBy(0.5)}><Plus size={15} /></button>
          </span>
        </div>
      </div>

      <div
        ref={plot}
        className={`st-plot ${zoomed ? "st-zoomed" : ""} ${dragging ? "st-dragging" : ""}`}
        role="group"
        tabIndex={0}
        aria-label="Timeline strategie EMS in scala. Frecce per spostarti, più e meno per lo zoom, zero per tutto il periodo"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(e) => { if (moved.current && e.detail) { e.preventDefault(); e.stopPropagation(); } }}
        onKeyDown={onKeyDown}
      >
        {ticks.map((t) => (
          <span key={t.ms} className={`st-tick ${t.day ? "st-tick-day" : ""}`} style={{ left: pct(at(t.ms)) }} aria-hidden="true">
            {at(t.ms) * width >= 28 && at(t.ms) * width <= width - 28 && <span className="mono">{t.label}</span>}
          </span>
        ))}

        <div className="st-rail">
          {phases.map((p, i) => {
            const { from, to } = spans[i];
            if (to < view[0] || from > view[1]) return null;
            const left = Math.max(0, at(from));
            const right = Math.min(1, at(to));
            const running = i === phases.length - 1 && Date.now() - to < 120_000;
            return (
              <button
                key={`${p.id}-${i}`}
                type="button"
                className={`st-seg ${running ? "st-seg-live" : ""}`}
                tabIndex={-1}
                style={{ left: pct(left), width: pct(right - left), ["--st-color" as string]: colorOf(p.strategy).ring, zIndex: to - from < span / 100 ? 2 : 1 } as CSSProperties}
                title={`${strategyLabel(p.strategy)} · ${fmtDuration(to - from)} · ${stamp(from)} – ${stamp(to)}`}
                aria-label={`Ingrandisci ${strategyLabel(p.strategy)}, ${fmtDuration(to - from)}`}
                onClick={() => focus(from, to)}
              />
            );
          })}
          {phases.map((p, i) => {
            const { from, to } = spans[i];
            if (from < view[0] || from > view[1]) return null;
            const last = i === phases.length - 1 && i > 0;
            // The shorter phase stays on top, or its neighbour would cover it.
            const rank = spans.filter((s) => s.to - s.from > to - from).length;
            return <span key={`${p.id}-${i}`} className={`st-dot ${last ? "st-dot-pulse" : ""}`} aria-hidden="true"
              style={{ left: pct(at(from)), zIndex: 3 + rank, ["--st-color" as string]: colorOf(p.strategy).ring } as CSSProperties} />;
          })}
        </div>

        {cards.map(({ index, lane, x, stem }) => {
          const p = phases[index];
          const { from, to } = spans[index];
          const col = colorOf(p.strategy);
          const secs = to - from < 600_000;
          const sameDay = fmtDayMonth(from) === fmtDayMonth(to);
          const last = index === phases.length - 1 && index > 0;
          const newDay = index === 0 || fmtDayMonth(spans[index - 1].from) !== fmtDayMonth(from);
          const vars = { ["--st-color" as string]: col.ring, ["--st-fg" as string]: col.fg } as CSSProperties;
          return (
            <div key={`${p.id}-${index}`} style={vars}>
              <span className={`st-stem st-stem-${lane}`} style={{ left: stem }} aria-hidden="true" />
              <button
                type="button"
                className={`st-card st-card-${lane} ${last ? "st-card-active" : ""} ${p.strategy === "SAFE_MODE" ? "st-card-safe" : ""}`}
                style={{ left: x, width: Math.min(cardWidth, width) }}
                title="Analizza questa fase in tutta la pagina"
                disabled={to <= from}
                onClick={() => onZoom([from, to])}
              >
                <span className="st-time-row">
                  <span className="st-time mono">{fmtClock(from, secs)}</span>
                  <span className={`st-day-pill mono ${newDay ? "new-day" : ""}`}>{fmtDayMonth(from)}</span>
                </span>
                <span className="st-title">{index === 0 && "Iniziale · "}{strategyLabel(p.strategy)}</span>
                <span className="st-meta mono">
                  {fmtDuration(to - from)} · fino {sameDay ? "" : `${fmtDayMonth(to)} `}{fmtClock(to, secs)}
                </span>
                <span className="st-sub">{p.clipped ? "Intervallo parziale" : `${p.decision_count.toLocaleString("it-IT")} decisioni`}</span>
              </button>
            </div>
          );
        })}

        {clusters.map(({ x, items }, i) => {
          const one = items.length === 1;
          const text = one ? `${fmtClock(items[0].ms, span < 600_000)} · ${items[0].title}` : `${items.length} eventi`;
          const room = (clusters[i + 1]?.x ?? width + 14) - x - 34;
          const open = items.some((ev) => openIds.includes(ev.id));
          return (
            <button
              key={items[0].id}
              type="button"
              className={`st-mark ${items.some(isWarning) ? "st-mark-warning" : ""} ${open ? "st-mark-open" : ""}`}
              style={{ left: x }}
              aria-expanded={open}
              aria-label={one ? `${stamp(items[0].ms)} ${items[0].title}` : `${items.length} eventi da ${stamp(items[0].ms)}`}
              title={items.slice(0, 6).map((ev) => `${stamp(ev.ms)} · ${ev.title}`).join("\n")}
              onClick={() => setOpenIds(open ? [] : items.map((ev) => ev.id))}
            >
              <span className="st-mark-dot mono">{one ? "" : items.length}</span>
              {room >= 56 && <span className="st-mark-label" style={{ maxWidth: Math.min(room, 210) }}>{text}</span>}
            </button>
          );
        })}
      </div>

      {zoomed && (
        <div className="st-overview" aria-hidden="true">
          {phases.map((p, i) => (
            <span key={`${p.id}-${i}`} style={{
              left: pct((spans[i].from - bounds[0]) / total), width: pct((spans[i].to - spans[i].from) / total),
              background: colorOf(p.strategy).ring,
            }} />
          ))}
          <i style={{ left: pct((view[0] - bounds[0]) / total), width: pct(span / total) }} />
        </div>
      )}

      {openEvents.length > 0 && (
        <div className="st-details">
          <div className="st-details-head">
            <strong>{openEvents.length === 1 ? "1 evento" : `${openEvents.length} eventi`}</strong>
            <button type="button" className="btn" onClick={() => focus(openEvents[0].ms, openEvents[openEvents.length - 1].ms)}>Ingrandisci qui</button>
            <button type="button" className="btn" aria-label="Chiudi eventi" onClick={() => setOpenIds([])}><X size={14} /></button>
          </div>
          <ul>
            {openEvents.map((ev) => (
              <li key={ev.id}>
                <span className="mono">{stamp(ev.ms)}</span>
                <div><strong>{ev.title}</strong>{ev.detail && <div>{ev.detail}</div>}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

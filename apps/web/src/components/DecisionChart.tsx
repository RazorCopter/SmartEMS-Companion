import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { EChart } from "./EChart";
import { apiFetch } from "../lib/api";
import { reasonLabel, strategyLabel, fmtTime } from "../lib/format";
import { useTheme } from "../theme/useTheme";

const channels = [
  ["candidate_w", "Candidato", "candidate"],
  ["limited_w", "Safety-limited", "safety"],
  ["simulated_w", "Simulato ESP", "shadow"],
  ["battery_w", "Batteria misurata", "battery"],
  ["grid_w", "Rete misurata", "grid"],
  ["safety_max_w", "Envelope Max", "safety"],
  ["safety_min_w", "Envelope Min", "safety"],
] as const;

type Field = typeof channels[number][0];
type Point = Record<Field, number | null> & Partial<Record<`${Field}_min` | `${Field}_max`, number | null>> & {
  source_timestamp: string; last?: string; id?: string; count: number;
  soc: number | null; strategy: string; reason: string; safety_reason: string;
};
type Series = { start: string; end: string; step: number; points: Point[] };
const CALIBRATION = "Calibrazione BMS";

type Props = {
  params: string;
  intervals: { started_at: string; ended_at: string | null; strategy: string }[];
  colors: Record<string, { bg: string }>;
  calibrations: { ms: number; title: string }[];
  onZoom: (range: [number, number]) => void;
  onReset?: () => void;
  onSelect: (id: string) => void;
};

const clock = new Intl.DateTimeFormat("it-IT", {
  timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const number = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
const value = (n: number | null | undefined) => n == null ? "N/D" : number.format(n);
const reason = (code: string) => code === "MIXED" ? "Più motivi" : reasonLabel(code);
const wrapText = (text: string) => text.replace(/(.{1,35})(?: +|$)/g, "$1\n").trim();

export function DecisionChart({ params, intervals, colors, calibrations, onZoom, onReset, onSelect }: Props) {
  const { chartPalette: palette } = useTheme();
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const selected = useRef<Record<string, boolean>>({ "Envelope Max": false, "Envelope Min": false });
  const query = useQuery({
    queryKey: ["decision-series", params],
    queryFn: ({ signal }) => apiFetch<Series>(`/api/v1/decisions/series?${params}`, { signal }),
    refetchInterval: (q) => {
      if (selection || params.startsWith("range=custom") || params.startsWith("range=yesterday")) return false;
      return Math.max(10000, (q.state.data?.step ?? 60) * 1000);
    },
  });
  const data = query.data;
  const latest = useRef(data);
  latest.current = data;
  const option = useMemo<EChartsOption>(() => {
    if (!data) return {};
    const times = data.points.map(p => Date.parse(p.source_timestamp));
    const gaps = times.map((t, i) => {
      if (!i) return false;
      const ms = data.step * 1000;
      const previousEnd = Date.parse(data.points[i - 1].last ?? data.points[i - 1].source_timestamp);
      return Math.floor(t / ms) - Math.floor(times[i - 1] / ms) > 1 || t - previousEnd > ms * 1.5;
    });
    const series: LineSeriesOption[] = [];
    for (const [field, name, key] of channels) {
      const line: [number, number | null][] = [];
      const peaks: [number, number | null][] = [];
      data.points.forEach((p, i) => {
        const t = times[i];
        if (gaps[i]) {
          line.push([(t + times[i - 1]) / 2, null]);
        }
        line.push([t, p[field]]);
        const lo = p[`${field}_min`], hi = p[`${field}_max`];
        if (lo != null && hi != null && lo !== hi) peaks.push([t, lo], [t, hi], [t, null]);
      });
      const color = palette[key];
      series.push({
        name, type: "line", data: line, connectNulls: false, symbol: "circle",
        symbolSize: data.points.length < 50 ? 5 : 2, itemStyle: { color },
        lineStyle: { color, width: 1.6, type: field.startsWith("safety_") ? "dashed" : "solid" },
        markArea: field === "grid_w" ? {
          silent: true, label: { show: false },
          data: intervals.map(iv => [
            { xAxis: Math.max(Date.parse(data.start), Date.parse(iv.started_at)), itemStyle: { color: colors[iv.strategy]?.bg ?? "transparent" } },
            { xAxis: Math.min(Date.parse(data.end), Date.parse(iv.ended_at ?? data.end)) },
          ]),
        } : undefined,
      });
      // Same series name keeps the min/max strokes tied to the legend switch.
      series.push({ name, type: "line", data: peaks, showSymbol: false, silent: true,
        tooltip: { show: false }, lineStyle: { color, width: 1, opacity: .55 }, itemStyle: { color } });
    }
    // Always set, also when empty: the chart merges options and would keep the old lines.
    series.push({
      name: CALIBRATION, type: "line", data: [], itemStyle: { color: palette.soc },
      markLine: {
        silent: true, symbol: "none", animation: false,
        lineStyle: { color: palette.soc, width: 1.5, type: "dashed" },
        label: { position: "insideEndTop", color: palette.soc, fontSize: 11, fontWeight: 700 },
        data: calibrations.map(c => ({ xAxis: c.ms, label: { formatter: c.title.replace(`${CALIBRATION}: `, "") } })),
      },
    });
    return {
      animation: false,
      legend: { type: "scroll", data: [...channels.map(c => c[1]), ...(calibrations.length ? [CALIBRATION] : [])], selected: selected.current,
        textStyle: { color: palette.textSecondary, fontSize: 11 } },
      grid: { top: 48, bottom: 72, left: 8, right: 16, containLabel: true },
      xAxis: { type: "time", min: Date.parse(data.start), max: Date.parse(data.end),
        axisLabel: { color: palette.axisLabel, hideOverlap: true, formatter: (t: number) =>
          data.step >= 60 ? clock.format(t).slice(0, -3) : clock.format(t).slice(-8) } },
      yAxis: { type: "value", axisLabel: { color: palette.axisLabel, formatter: "{value} W" },
        splitLine: { lineStyle: { color: palette.splitLine } } },
      dataZoom: [{ type: "inside", zoomOnMouseWheel: "ctrl", filterMode: "none" },
        { type: "slider", realtime: false, bottom: 8, height: 24, showDetail: false, filterMode: "none",
          borderColor: palette.sliderBorder, minValueSpan: Math.min(1000, Date.parse(data.end) - Date.parse(data.start)) }],
      tooltip: {
        trigger: "axis", confine: true, renderMode: "richText", backgroundColor: palette.tooltipBg,
        borderColor: palette.tooltipBorder, textStyle: { color: palette.textPrimary, fontSize: 12 },
        formatter: (items) => {
          const item = Array.isArray(items) ? items[0] : items;
          if (!item || !Array.isArray(item.value)) return "";
          const t = Number(item.value[0]);
          const p = data.points[times.indexOf(t)];
          if (!p) return "Nessun campione";
          const rows = [clock.format(t) + (p.last ? " – " + clock.format(Date.parse(p.last)).slice(-8) : ""),
            (p.strategy === "MIXED" ? "Più strategie" : strategyLabel(p.strategy)) + " · SOC " + value(p.soc) + "%",
            p.count > 1 ? p.count + " decisioni · media [min … max]" : "1 decisione"];
          for (const [field, name] of channels) {
            if (selected.current[name] === false) continue;
            const lo = p[`${field}_min`], hi = p[`${field}_max`];
            const span = lo !== hi ? ` [${value(lo)} … ${value(hi)}]` : "";
            rows.push(`${name}   ${value(p[field])}${span}${p[field] == null ? "" : " W"}`);
          }
          rows.push(wrapText(reason(p.reason)));
          if (p.safety_reason !== "NONE") rows.push(wrapText("Safety · " + reason(p.safety_reason)));
          return rows.join("\n");
        },
      },
      series,
    };
  }, [data, palette, intervals, colors, calibrations]);

  const step = data?.step ?? 1;
  const zoomTarget = selection ?? (data && step > 1
    ? [Math.max(Date.parse(data.start), Date.parse(data.end) - 900000), Date.parse(data.end)] as [number, number]
    : null);
  return (
    <section className="card">
      <div className="card-header" style={{ flexWrap: "wrap", gap: 8 }}>
        <div>
          <h2 className="card-title">Decisioni e potenze misurate</h2>
          {data && <p className="card-sub">{fmtTime(data.start)} – {fmtTime(data.end)} · {step === 1
            ? "Singole decisioni · seleziona un punto per i dettagli"
            : `Medie ogni ${step < 60 ? step + " s" : step / 60 + " min"} · tratti verticali min/max`}</p>}
        </div>
        {zoomTarget && <button className="btn primary" onClick={() => onZoom(zoomTarget)}>
          {selection ? "Analizza selezione" : "Ultimi 15 min del periodo"}
        </button>}
        {onReset && <button className="btn" onClick={onReset}>Periodo intero</button>}
      </div>
      {query.isError && <p role="alert">Aggiornamento del grafico non riuscito. <button className="btn" onClick={() => query.refetch()}>Riprova</button></p>}
      {query.isPending && <p role="status">Caricamento delle decisioni…</p>}
      {data && (data.points.length ? <>
        <EChart option={option} height={365} ariaLabel="Grafico decisioni EMS e limiti Safety" onChartReady={chart => {
          chart.on("legendselectchanged", event => { selected.current = (event as { selected: Record<string, boolean> }).selected; });
          chart.on("datazoom", () => {
            const z = (chart.getOption().dataZoom as {
              startValue: number; endValue: number; start: number; end: number;
            }[])[0];
            const start = Math.round(z.startValue), end = Math.round(z.endValue);
            setSelection((z.start === 0 && z.end === 100) || !(end > start) ? null : [start, end]);
          });
          chart.getZr().on("click", event => {
            const current = latest.current;
            const pixel = [event.offsetX, event.offsetY];
            if (current?.step !== 1 || !chart.containPixel({ gridIndex: 0 }, pixel)) return;
            const [time] = chart.convertFromPixel({ gridIndex: 0 }, pixel);
            // Select by time even between tiny symbols, without jumping across a gap.
            const nearest = current.points.reduce((best, point) =>
              Math.abs(Date.parse(point.source_timestamp) - time) <
              Math.abs(Date.parse(best.source_timestamp) - time) ? point : best);
            if (nearest.id && Math.abs(Date.parse(nearest.source_timestamp) - time) <= 1500) {
              onSelect(nearest.id);
            }
          });
        }} />
        <p className="card-sub">Sfondo per strategia · Sposta i cursori e scegli “Analizza selezione” per aumentare il dettaglio.</p>
      </> : <p role="status">Nessuna decisione per il periodo e i filtri selezionati.</p>)}
    </section>
  );
}

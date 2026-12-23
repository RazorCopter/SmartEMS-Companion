import type { WaterHeaterView } from "../../lib/waterHeater";
import { fmtValue, withUnit } from "../dashboards/instruments";

/** A reading on a scale with the two thresholds: amber = switch-off, green = switch-on. */
function Gauge({ label, value, unit, min, max, off, on, color, words = ["spegne", "accende"] }: {
  label: string; value: number | null; unit: string; min: number; max: number; off: number; on: number; color: string; words?: [string, string];
}) {
  const x = (v: number) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  const from = Math.min(x(0), x(value ?? 0));
  return (
    <div className="wh-gauge" role="img" aria-label={`${label} ${withUnit(value, unit)}. ${words[0]} sotto ${withUnit(off, unit)}, ${words[1]} da ${withUnit(on, unit)}.`}>
      <div className="wh-gauge-head">
        <span>{label}</span>
        <strong className="mono" style={{ color: value == null ? "var(--text-muted)" : color }}>{withUnit(value, unit)}</strong>
      </div>
      <div className="wh-gauge-track">
        <span className="wh-gauge-band" style={{ left: `${x(on)}%`, right: 0 }} />
        {value != null && <span className="wh-gauge-fill" style={{ left: `${from}%`, width: `${Math.abs(x(value) - x(0))}%`, background: value < 0 ? "var(--drain-crimson)" : color }} />}
        <i style={{ left: `${x(off)}%`, background: "var(--safety-amber)" }} />
        <i style={{ left: `${x(on)}%`, background: "var(--battery-color)" }} />
      </div>
      <div className="wh-gauge-foot">
        <span>{words[0]} &lt; {fmtValue(off)}</span>
        <span>{words[1]} ≥ {withUnit(on, unit)}</span>
      </div>
    </div>
  );
}

export function SurplusGauges({ heater }: { heater: WaterHeaterView }) {
  const d = heater.detail;
  if (!d) return null;
  const t = d.thresholds;
  const total = heater.reachable ? d.surplus_avg_w ?? d.surplus_w : null;
  const reserved = d.share === "PLAN" ? d.reserved_w : 0;
  const surplus = total == null ? null : total - reserved;
  return (
    <div className="wh-gauges">
      <Gauge label={reserved > 0 ? "Sole oltre la batteria" : "Sole disponibile"} value={surplus} unit="W" min={Math.min(0, t.off_surplus_w, surplus ?? 0)} max={Math.max(t.on_surplus_w * 1.6, surplus ?? 0)} off={t.off_surplus_w} on={t.on_surplus_w} color="var(--pv-color)" />
      <Gauge label="Carica batteria" value={d.soc} unit="%" min={0} max={100} off={t.soc_off_pct} on={t.soc_on_pct} color="var(--battery-color)" words={["si divide", "tutto all'acqua"]} />
    </div>
  );
}

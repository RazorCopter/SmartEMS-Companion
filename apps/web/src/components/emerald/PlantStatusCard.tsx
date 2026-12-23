import { AlertTriangle, BatteryMedium, CheckCircle2, Home, Info, Sun, Target, UtilityPole, XCircle } from "lucide-react";
import { fmtDurationCompact } from "../../lib/format";
import type { PlantStatus, TodayPlan } from "../../lib/plantStatus";

interface Props {
  status: PlantStatus;
  telemetry: { soc?: number | null; pv_w?: number | null; load_w?: number | null; grid_w?: number | null } | null;
  plan: TodayPlan | null;
}

const ICONS = { ok: CheckCircle2, info: Info, warn: AlertTriangle, err: XCircle };

function kw(w: number | null | undefined): string {
  if (w == null || !Number.isFinite(w)) return "N/D";
  return `${(Math.abs(w) / 1000).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kW`;
}

function kwh(wh: number): string {
  return `${(wh / 1000).toLocaleString("it-IT", { maximumFractionDigits: 1 })} kWh`;
}

export function planText(plan: TodayPlan): string {
  if (plan.minutesLeft <= 0) return `La scadenza di carica delle ${plan.deadlineLabel} è passata.`;
  if (!plan.active) return `Prossima scadenza di carica alle ${plan.deadlineLabel}. Ora non serve una carica guidata.`;
  const parts = [`Obiettivo ${plan.targetPct}% entro le ${plan.deadlineLabel}, fra ${fmtDurationCompact(plan.minutesLeft * 60)}.`];
  if (plan.missingWh != null && plan.missingWh > 0) {
    parts.push(`Mancano ${kwh(plan.missingWh)}${plan.averageW ? `, in media ${kw(plan.averageW)}` : ""}.`);
  }
  if (plan.surplusWh != null) parts.push(`Surplus previsto ${kwh(plan.surplusWh)}.`);
  if (plan.unreachable) parts.push("Con i limiti attuali non si raggiunge.");
  return parts.join(" ");
}

/** First answer of the dashboard: what is happening, the four numbers that matter, and today's goal. */
export function PlantStatusCard({ status, telemetry, plan }: Props) {
  const Icon = ICONS[status.tone];
  const grid = telemetry?.grid_w;
  const figures = [
    { key: "soc", icon: BatteryMedium, label: "Batteria", value: telemetry?.soc != null ? `${Math.round(telemetry.soc)}%` : "N/D" },
    { key: "grid", icon: UtilityPole, label: grid != null && grid < -20 ? "Ceduti alla rete" : "Dalla rete", value: kw(grid) },
    { key: "pv", icon: Sun, label: "Fotovoltaico", value: kw(telemetry?.pv_w) },
    { key: "home", icon: Home, label: "Casa", value: kw(telemetry?.load_w) },
  ];
  return (
    <section className={`em-card em-plant-status em-plant-${status.tone}`} aria-label="Stato dell'impianto">
      <div className="em-plant-main" role={status.tone === "warn" || status.tone === "err" ? "alert" : "status"}>
        <Icon size={24} aria-hidden="true" />
        <div>
          <h2 className="em-plant-title">{status.title}</h2>
          <p className="em-plant-detail">{status.detail}</p>
        </div>
      </div>
      <dl className="em-plant-figures">
        {figures.map(({ key, icon: FigureIcon, label, value }) => (
          <div key={key} className={`em-plant-figure em-plant-figure-${key}`}>
            <dt><FigureIcon size={14} aria-hidden="true" /> {label}</dt>
            <dd className="mono">{value}</dd>
          </div>
        ))}
      </dl>
      {plan && (
        <p className="em-plant-plan">
          <Target size={15} aria-hidden="true" />
          <span><strong>Piano di oggi.</strong> {planText(plan)}</span>
        </p>
      )}
    </section>
  );
}

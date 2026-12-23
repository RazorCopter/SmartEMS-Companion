import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, ShieldCheck, Target, XCircle } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { explainDecision } from "../../lib/explainDecision";
import { fmtDurationCompact } from "../../lib/format";
import type { DashboardViewModels, HaInputsSummary } from "../../viewmodels/dashboardViewModel";
import { EmeraldStatusPill } from "../emerald/EmeraldChrome";
import { DEFAULT_HOME_APPLIANCES, type HomeApplianceConfig, type HomeLoadsPayload } from "../emerald/NodeShowcases";
import { planText } from "../emerald/PlantStatusCard";
import { WaveshareEsp32DinSvg } from "../emerald/WaveshareEsp32DinSvg";
import type { DashboardContext, EmsPolicy } from "./dashboardContext";
import { Bar, Cell, Cells, KeyRow, ND, Panel, PowerScale, Readout, fmtValue, withUnit } from "./instruments";

interface PanelProps {
  vm: DashboardViewModels;
  context: DashboardContext;
}

const STATUS_ICONS = { ok: CheckCircle2, info: Info, warn: AlertTriangle, err: XCircle };

/** What the plant is doing, any alarm, and today's charging goal, in one line. */
export function StatusStrip({ vm }: { vm: DashboardViewModels }) {
  const { status, plan } = vm;
  const Icon = STATUS_ICONS[status.tone];
  return (
    <section className={`em-card dx-status dx-status-${status.tone}`} aria-label="Stato dell'impianto">
      <div role={status.tone === "warn" || status.tone === "err" ? "alert" : "status"}>
        <Icon size={20} aria-hidden="true" />
        <p>
          <strong>{status.title}</strong>
          <span>{status.detail}</span>
        </p>
      </div>
      {plan && (
        <p className="dx-status-plan">
          <Target size={16} aria-hidden="true" />
          <span>{planText(plan)}</span>
        </p>
      )}
    </section>
  );
}

export function DecisionPanel({ vm, context, policy }: PanelProps & { policy?: EmsPolicy | null }) {
  const { decision, plan } = vm;
  const tel = vm.telemetry;
  const measuredW = tel?.stale ? null : tel?.battery_w ?? null;
  const confirmed = context.confirmedW != null;
  const commandW = context.confirmedW ?? decision.simulatedW;
  const limits = decision.safetyReasonCode == null ? "unknown" : decision.hasSafetyLimit ? "limited" : "free";
  return (
    <Panel
      title="Decisione EMS"
      sub={decision.seq != null ? `#${decision.seq}` : undefined}
      right={
        <EmeraldStatusPill
          tone={limits === "unknown" ? "neutral" : limits === "limited" ? "warn" : "ok"}
          label={limits === "unknown" ? "Limiti N/D" : limits === "limited" ? "Limitato" : "Libero"}
          title={decision.safetyStatusText}
        />
      }
    >
      <div className="dx-decision-hero">
        <div>
          <span className="dx-kicker">Strategia attiva</span>
          <strong className="dx-strategy">{decision.effectiveStrategyLabel}</strong>
          {decision.configuredStrategyLabel !== decision.effectiveStrategyLabel && (
            <span className="dx-kicker">Base: {decision.configuredStrategyLabel}</span>
          )}
        </div>
        <div>
          <span className="dx-kicker">{confirmed ? "Comando confermato" : "Comando simulato"}</span>
          <Readout value={commandW} unit="W" color="var(--accent-teal)" size={27} signed />
        </div>
      </div>
      <PowerScale minW={decision.safetyMinW} maxW={decision.safetyMaxW} commandW={commandW} measuredW={measuredW} />
      <Cells>
        <Cell label="Richiesta">{withUnit(decision.candidateW, "W", 0, true)}</Cell>
        <Cell label="Dopo i limiti">{withUnit(decision.limitedW, "W", 0, true)}</Cell>
        <Cell label="Misurata" color="var(--battery-color)">{withUnit(measuredW, "W", 0, true)}</Cell>
        <Cell label="Rampa">{withUnit(policy?.ramp_w_s, "W/s")}</Cell>
        <Cell label="Scadenza" color="var(--safety-amber)">{plan?.deadlineLabel ?? ND}</Cell>
        <Cell label="Mancano">
          {plan?.active && plan.missingWh != null ? withUnit(plan.missingWh / 1000, "kWh", 1) : plan?.active ? fmtDurationCompact(plan.minutesLeft * 60) : "—"}
        </Cell>
      </Cells>
      <p className="dx-explain">
        {limits !== "free" ? (
          <ShieldAlert size={18} className={limits === "limited" ? "em-tone-text-warn" : undefined} aria-hidden="true" />
        ) : (
          <ShieldCheck size={18} className="em-tone-text-ok" aria-hidden="true" />
        )}
        <span>
          {decision.season && <strong>{decision.season} · </strong>}
          {explainDecision(decision, context)}
          <span className="dx-explain-reason">{decision.humanTitle}</span>
        </span>
      </p>
      <Link to={decision.detailUrl} className="dx-link">Dettaglio decisione</Link>
    </Panel>
  );
}

interface DecisionRow {
  id: string;
  seq: number | null;
  source_timestamp: string;
  strategy?: string | null;
  candidate_w?: number | null;
  simulated_w?: number | null;
  applied?: number | string | null;
}

export function DecisionLogPanel({ timezone, rows = 6 }: { timezone: string; rows?: number }) {
  const { data } = useQuery({
    queryKey: ["decisions-latest", rows],
    queryFn: () => apiFetch<{ decisions: DecisionRow[] }>(`/api/v1/decisions?range=15m&limit=${rows}`),
    refetchInterval: 10000,
  });
  const decisions = data?.decisions ?? [];
  return (
    <Panel title="Registro decisioni" right={<Link to="/decisioni" className="dx-link">Tutte</Link>}>
      {decisions.length === 0 ? (
        <p className="dx-note">{data ? "Nessuna decisione negli ultimi 15 minuti." : "Caricamento…"}</p>
      ) : (
        <table className="dx-log">
          <thead>
            <tr><th scope="col">Ora</th><th scope="col">Seq</th><th scope="col">Richiesta</th><th scope="col">Comando</th></tr>
          </thead>
          <tbody>
            {decisions.map((d) => (
              <tr key={d.id}>
                <td>{new Date(d.source_timestamp).toLocaleTimeString("it-IT", { timeZone: timezone })}</td>
                <td>{d.seq != null ? `#${d.seq}` : ND}</td>
                <td>{withUnit(d.candidate_w, "W")}</td>
                <td>{withUnit(d.simulated_w, "W")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function BalanceShare({ label, pct, color, note }: { label: string; pct: number | null; color: string; note: string }) {
  return (
    <div className="dx-share">
      <div>
        <span>{label}</span>
        <Readout value={pct} unit="%" color={color} size={18} digits={1} />
      </div>
      <Bar pct={pct} color={color} />
      <small>{note}</small>
    </div>
  );
}

export function BalancePanel({ vm }: { vm: DashboardViewModels }) {
  const { kpis } = vm;
  const { data: tariffs } = useQuery({
    queryKey: ["settings-tariffs"],
    queryFn: () => apiFetch<{ import_eur_kwh?: number; export_eur_kwh?: number }>("/api/v1/settings/tariffs"),
    staleTime: 300000,
    retry: false,
  });
  const own = kpis.loadKwh != null && kpis.gridImportKwh != null ? Math.max(0, kpis.loadKwh - kpis.gridImportKwh) : null;
  const saved =
    own != null && tariffs?.import_eur_kwh != null
      ? own * tariffs.import_eur_kwh + Math.max(0, kpis.gridExportKwh ?? 0) * (tariffs.export_eur_kwh ?? 0)
      : null;
  const versus = (today: number | null, yesterday: number | null) =>
    kpis.yesterdayAvailable && today != null && yesterday != null ? `ieri ${fmtValue(yesterday, 1)}%` : "ieri N/D";
  return (
    <Panel
      title="Bilancio di oggi"
      right={
        <span title="Risparmio stimato con le tariffe impostate">
          <Readout value={saved} unit="€" color="var(--battery-color)" size={17} digits={2} signed />
        </span>
      }
    >
      <div className="dx-shares">
        <BalanceShare
          label="Autoconsumo"
          pct={kpis.selfConsumptionPct}
          color="var(--pv-color)"
          note={`${withUnit(kpis.gridExportKwh, "kWh", 2)} ceduti, ${versus(kpis.selfConsumptionPct, kpis.yesterday.selfConsumptionPct)}`}
        />
        <BalanceShare
          label="Autosufficienza"
          pct={kpis.selfSufficiencyPct}
          color="var(--accent-teal)"
          note={`${fmtValue(own, 2)} su ${withUnit(kpis.loadKwh, "kWh", 2)}, ${versus(kpis.selfSufficiencyPct, kpis.yesterday.selfSufficiencyPct)}`}
        />
      </div>
    </Panel>
  );
}

export function fogText(ha: HaInputsSummary | null | undefined): string {
  if (ha?.fog == null) return ND;
  return `${ha.fog ? "presente" : "assente"}${ha.visibilityKm != null ? `, ${fmtValue(ha.visibilityKm, 1)} km` : ""}`;
}

export function ContextPanel({ vm }: { vm: DashboardViewModels }) {
  const ha = vm.decision.haInputs;
  return (
    <Panel title="Contesto Home Assistant">
      <dl className="dx-rows dx-rows-2">
        <KeyRow label="FV previsto oggi">{withUnit(ha?.forecastTodayKwh, "kWh", 1)}</KeyRow>
        <KeyRow label="FV previsto domani">{withUnit(ha?.forecastTomorrowKwh, "kWh", 1)}</KeyRow>
        <KeyRow label="Resa su previsione">{withUnit(ha?.forecastRatioPct, "%")}</KeyRow>
        <KeyRow label="Irraggiamento">{withUnit(ha?.radiationWm2, "W/m²")}</KeyRow>
        <KeyRow label="Esterno">{withUnit(ha?.tempC, "°C", 1)}</KeyRow>
        <KeyRow label="Nebbia" color={ha?.fog ? "var(--safety-amber)" : undefined}>{fogText(ha)}</KeyRow>
      </dl>
    </Panel>
  );
}

export function subsystemState(status: string | undefined, online = "in linea"): { text: string; color: string } {
  if (status === "online") return { text: online, color: "var(--battery-color)" };
  if (status === "degraded") return { text: "degradato", color: "var(--safety-amber)" };
  if (status === "offline") return { text: "fuori linea", color: "var(--fault-red)" };
  return { text: ND, color: "var(--text-muted)" };
}

/** AUX1 as confirmed by the ESP32 in the last 30 seconds: an old reading is N/D, not "spento". */
export function auxText(context: DashboardContext): "acceso" | "spento" | typeof ND {
  const state = context.auxDetail?.aux1;
  return state === "ON" ? "acceso" : state === "OFF" ? "spento" : ND;
}

export function PlantPanel({ vm, context }: PanelProps) {
  const { components: comps, resources, anyOffline } = vm.system;
  const aux = auxText(context);
  const esp = resources.esp32 ?? {};
  const controlColor = { ok: "var(--battery-color)", shadow: "var(--shadow-blue)", warn: "var(--safety-amber)", neutral: "var(--text-muted)" }[context.esp.realControlTone];
  const rows = [
    { label: "ESP32", ...subsystemState(comps.esp32?.status) },
    { label: "Sincronizzazione", ...subsystemState(comps.esp32_sync?.status, "attiva") },
    { label: "MQTT", ...subsystemState(comps.mqtt?.status, "connesso") },
    { label: "Home Assistant", ...subsystemState(comps.home_assistant?.status) },
    { label: "Controllo reale", text: context.esp.realControlValue.toLowerCase().replace("n/d", ND), color: controlColor },
    { label: "NTP", ...subsystemState(comps.ntp?.status, "sincronizzato") },
    { label: "Relè AUX1", text: aux, color: aux === "acceso" ? "var(--battery-color)" : "var(--text-muted)" },
  ];
  return (
    <Panel
      title="Stato impianto"
      className="dx-span"
      right={<EmeraldStatusPill tone={anyOffline ? "warn" : "ok"} label={anyOffline ? "Verifica" : "Operativo"} />}
    >
      <div className="dx-plant">
        <dl className="dx-rows">
          {rows.map((r) => (
            <KeyRow key={r.label} color={r.color} label={<><i className="dx-dot" style={{ background: r.color }} aria-hidden="true" />{r.label}</>}>
              {r.text}
            </KeyRow>
          ))}
        </dl>
        <EspModule vm={vm} context={context} />
      </div>
      <Cells columns={4}>
        <Cell label="CPU">{withUnit(esp.cpu_pct, "%", 1)}</Cell>
        <Cell label="RAM">{withUnit(esp.heap_used_pct, "%", 1)}</Cell>
        <Cell label="Database">{withUnit(resources.database?.db_size_mb, "MB")}</Cell>
        <Cell label="WiFi">{withUnit(wifiDbm(vm), "dBm")}</Cell>
      </Cells>
    </Panel>
  );
}

export function wifiDbm(vm: DashboardViewModels): number | null {
  const v = vm.system.resources.esp32?.rssi_dbm ?? vm.system.components.esp32?.detail?.rssi_dbm;
  return typeof v === "number" ? v : null;
}

export function EspModule({ vm, context }: PanelProps) {
  const online = vm.system.components.esp32?.status === "online";
  return (
    <WaveshareEsp32DinSvg
      espOnline={online}
      rs485Active={online}
      relayActive={auxText(context) === "acceso"}
      liveControl={context.esp.modeTone === "ok" || context.esp.modeTone === "shadow"}
    />
  );
}

/** Appliances drawing the most power right now, as named in Impostazioni. */
export function useTopLoads(vm: DashboardViewModels, count: number): Array<{ key: string; label: string; watts: number }> {
  const { data } = useQuery({
    queryKey: ["settings-home-loads"],
    queryFn: () => apiFetch<{ items: HomeApplianceConfig[] }>("/api/v1/settings/home-loads"),
    staleTime: 60000,
    retry: false,
  });
  const loads = (vm.raw.system as { home_loads?: HomeLoadsPayload | null } | undefined)?.home_loads;
  if (!loads?.detail || loads.status === "offline") return [];
  return (data?.items ?? DEFAULT_HOME_APPLIANCES)
    .filter((item) => item.enabled !== false)
    .map((item) => ({ key: item.key, label: item.label, watts: loads.detail?.[item.key] as unknown }))
    .filter((l): l is { key: string; label: string; watts: number } => typeof l.watts === "number" && l.watts >= 5)
    .sort((a, b) => b.watts - a.watts)
    .slice(0, count);
}

export function LoadsPanel({ vm, count = 6 }: { vm: DashboardViewModels; count?: number }) {
  const loads = useTopLoads(vm, count);
  const max = loads[0]?.watts ?? 1;
  return (
    <Panel title="Utenze accese" className="dx-span" sub={loads.length ? "dalla più alta" : undefined}>
      {loads.length === 0 ? (
        <p className="dx-note">Nessuna utenza sopra 5 W, oppure dati di Home Assistant non disponibili.</p>
      ) : (
        <ul className="dx-loads">
          {loads.map((l) => (
            <li key={l.key}>
              <span>{l.label}</span>
              <Bar pct={(l.watts / max) * 100} color="var(--home-color)" height={6} />
              <strong className="mono">{withUnit(l.watts, "W")}</strong>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

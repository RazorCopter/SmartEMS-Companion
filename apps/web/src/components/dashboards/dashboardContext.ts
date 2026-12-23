import { fmtAge } from "../../lib/format";
import type { DashboardViewModels } from "../../viewmodels/dashboardViewModel";
import { espControlStatus, type EspControlStatus } from "../emerald/espModeLabel";
import type { TelemetryLive } from "../PowerFlow";

export interface EmsPolicy {
  surplus_only?: number;
  grid_charge?: number;
  deadline_minute?: number;
  soc_target?: number;
  ramp_w_s?: number;
  deadband_w?: number;
}

export type PillTone = "ok" | "warn" | "err" | "shadow" | "info" | "violet" | "cyan" | "neutral";

export interface DashboardContext {
  /** Telemetry with the house consumption taken from the dedicated meter when it is fresh. */
  flowTelemetry: TelemetryLive | null;
  telemetryLabel: string;
  esp: EspControlStatus;
  auxDetail: Record<string, unknown> | undefined;
  operatingMode: string | null;
  runtimeState: string | null;
  delegatedNative: boolean;
  /** Battery power the ESP32 confirmed on the inverter, or null when it is not the one commanding. */
  confirmedW: number | null;
  strategy: { label: string; tone: PillTone; title?: string };
}

/** Everything the dashboard themes derive from the live snapshot, so that they cannot disagree. */
export function describeDashboard(vm: DashboardViewModels, policy?: EmsPolicy | null): DashboardContext {
  const tel = vm.telemetry;
  const meter = vm.raw.house_meter;
  const meterAge = meter ? (Date.now() - Date.parse(meter.received_at)) / 1000 : Infinity;
  const measured = meter && meterAge >= -2 && meterAge <= 15 ? meter.watts : null;
  const flowTelemetry = tel && measured !== null && !tel.stale ? {
    ...tel,
    load_w: measured,
    quality: { ...tel.quality, load_w: { source: "measured", state: "valid", age_ms: Math.max(0, meterAge * 1000) } },
  } : tel;

  const esp = espControlStatus(vm.system.components.aux1);
  const auxDetail = esp.realControlValue === "N/D" ? undefined : vm.system.components.aux1?.detail;
  const operatingMode = typeof auxDetail?.operating_mode === "string" ? auxDetail.operating_mode : null;
  const runtimeState = typeof auxDetail?.runtime_state === "string" ? auxDetail.runtime_state : null;
  const delegatedNative = operatingMode === "LIVE" && auxDetail?.live_delegated_native === true;

  return {
    flowTelemetry,
    telemetryLabel: !tel
      ? "In attesa di telemetria"
      : tel.stale
      ? `Dati non aggiornati (${fmtAge(tel.age_s)})`
      : `Telemetria live · ${fmtAge(tel.age_s)}`,
    esp,
    auxDetail,
    operatingMode,
    runtimeState,
    delegatedNative,
    confirmedW:
      operatingMode === "LIVE" && !delegatedNative && runtimeState === "LIVE_ACTIVE" ? vm.decision.appliedW ?? null : null,
    strategy: describeStrategy(vm, delegatedNative, policy),
  };
}

function describeStrategy(vm: DashboardViewModels, delegatedNative: boolean, policy?: EmsPolicy | null): DashboardContext["strategy"] {
  if (delegatedNative) {
    return {
      label: "Self-Use nativo",
      tone: "info",
      title: "Regolazione autoconsumo delegata al controller hardware interno dell'inverter Afore",
    };
  }
  const chargeFirst =
    vm.raw.decision?.effective_strategy === "CHARGE_FIRST" || vm.decision.effectiveStrategyLabel === "Charge First";
  if (!chargeFirst) return { label: vm.decision.effectiveStrategyLabel, tone: "info" };
  if (policy?.grid_charge === 1 && policy.surplus_only !== 1) {
    return {
      label: "Charge First · + Rete",
      tone: "warn",
      title: "Ricarica prioritaria batteria con integrazione da rete attiva",
    };
  }
  if (policy?.surplus_only === 1) {
    return {
      label: "Charge First · Solo surplus",
      tone: "cyan",
      title: "Carica batteria solo con l'eccedenza fotovoltaica (PV − Carichi), mantenendo la rete ~0 W",
    };
  }
  if (policy?.surplus_only === 0) {
    return {
      label: "Charge First · Tutto FV",
      tone: "violet",
      title: "Indirizza tutta la produzione fotovoltaica in batteria fino al target SOC",
    };
  }
  return { label: "Charge First", tone: "violet" };
}

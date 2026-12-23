import { useNavigate } from "react-router-dom";
import { describeDashboard, type EmsPolicy } from "../dashboards/dashboardContext";
import { CoverageRibbon } from "../dashboards/CoverageRibbon";
import { WaterHeaterPanel } from "../heater/WaterHeaterPanel";
import { heaterOf } from "../../lib/waterHeater";
import { DashboardHeader } from "../dashboards/DashboardHeader";
import { LiveChartPanel } from "../dashboards/LiveChartPanel";
import type { DashboardViewModels, LiveChartRange } from "../../viewmodels/dashboardViewModel";
import { EmeraldDecisionCard } from "./EmeraldDecisionCard";
import { EmeraldEnergyMonitor } from "./EmeraldEnergyMonitor";
import { EmeraldKpiSection } from "./EmeraldKpiSection";
import { EmeraldSystemPanel } from "./EmeraldSystemPanel";
import { PlantStatusCard } from "./PlantStatusCard";

interface Props {
  vm: DashboardViewModels;
  chartRange: LiveChartRange;
  onChangeChartRange: (range: LiveChartRange) => void;
  emsPolicy?: EmsPolicy | null;
}

export function EmeraldDashboardLayout({ vm, chartRange, onChangeChartRange, emsPolicy }: Props) {
  const navigate = useNavigate();
  const tel = vm.telemetry;
  const ctx = describeDashboard(vm, emsPolicy);
  const { flowTelemetry, auxDetail } = ctx;

  return (
    <div className="em-dashboard" data-ui-template="emerald">
      <DashboardHeader vm={vm} context={ctx} />

      <PlantStatusCard status={vm.status} telemetry={flowTelemetry} plan={vm.plan} />

      <EmeraldKpiSection
        kpis={vm.kpis}
        battPowerW={tel?.battery_w}
        formulas={vm.raw.kpi_today?.formulas}
        section="daily"
      />

      {/* ROW 1: 65% RADIAL ENERGY MONITOR / 35% HIERARCHICAL DECISION CARD */}
      <section className="em-row-hero">
        <EmeraldEnergyMonitor
          telemetry={flowTelemetry}
          safetyMinW={vm.decision.safetyMinW}
          safetyMaxW={vm.decision.safetyMaxW}
          selfConsumptionPct={vm.kpis.selfConsumptionPct}
          selfSufficiencyPct={vm.kpis.selfSufficiencyPct}
          pvTodayKwh={vm.kpis.pvKwh}
          loadTodayKwh={vm.kpis.loadKwh}
          gridImportKwh={vm.kpis.gridImportKwh}
          gridExportKwh={vm.kpis.gridExportKwh}
          battChargeKwh={vm.kpis.batteryChargeKwh}
          battDischargeKwh={vm.kpis.batteryDischargeKwh}
          heater={heaterOf(vm)}
          onOpenHeater={() => navigate("/scaldabagno")}
          homeLoads={(vm.raw.system as { home_loads?: { status?: string; recorded_at?: string | null; detail?: Record<string, number> | null } | null } | undefined)?.home_loads ?? null}
        />
        <EmeraldDecisionCard
          decision={vm.decision}
          batteryW={tel?.stale ? null : tel?.battery_w}
          gridW={tel?.stale ? null : tel?.grid_w}
          operatingMode={typeof auxDetail?.operating_mode === "string" ? auxDetail.operating_mode : null}
          runtimeState={typeof auxDetail?.runtime_state === "string" ? auxDetail.runtime_state : null}
          delegatedNative={ctx.delegatedNative}
          cooldownSeconds={typeof auxDetail?.mode_switch_cooldown_remaining_s === "number" ? auxDetail.mode_switch_cooldown_remaining_s : null}
        />
      </section>

      <WaterHeaterPanel vm={vm} className="wh-panel-wide" />

      {/* ROW 4: 75% WIDE LIVE CHART + 3 HERO KPIs | 25% AUTONOMOUS STATO IMPIANTO PANEL */}
      <section className="em-row-bottom">
        <div className="em-bottom-left-col">
          <LiveChartPanel vm={vm} chartRange={chartRange} onChangeChartRange={onChangeChartRange} />

          <EmeraldKpiSection
            kpis={vm.kpis}
            battPowerW={tel?.battery_w}
            formulas={vm.raw.kpi_today?.formulas}
            section="hero"
          />
        </div>

        <div className="em-system-desktop-slot">
          <EmeraldSystemPanel system={vm.system} variant="panel" />
        </div>
      </section>

      <CoverageRibbon coverage={vm.coverage} timezone={vm.timezone} />
    </div>
  );
}

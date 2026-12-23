import { dayPeak } from "../../lib/dayProfile";
import type { DashboardViewModels, LiveChartRange } from "../../viewmodels/dashboardViewModel";
import { buildEnergyFlowModel } from "../shared/energyFlowModel";
import { CoverageRibbon } from "./CoverageRibbon";
import { describeDashboard, type EmsPolicy } from "./dashboardContext";
import { WaterHeaterPanel } from "../heater/WaterHeaterPanel";
import { DashboardHeader } from "./DashboardHeader";
import { Legend, Panel } from "./instruments";
import { LiveChartPanel } from "./LiveChartPanel";
import { BalancePanel, DecisionLogPanel, DecisionPanel, LoadsPanel, StatusStrip } from "./panels";
import { PlantSchematic } from "./PlantSchematic";
import { useDayProfile } from "./useDayProfile";

interface Props {
  vm: DashboardViewModels;
  chartRange: LiveChartRange;
  onChangeChartRange: (range: LiveChartRange) => void;
  emsPolicy?: EmsPolicy | null;
}

/** Today's 5-minute peak can lag behind a load that has just been switched on. */
function highest(a: number | null, b: number | null): number | null {
  return a == null ? b : b == null ? a : Math.max(a, b);
}

export function SchematicDashboardLayout({ vm, chartRange, onChangeChartRange, emsPolicy }: Props) {
  const context = describeDashboard(vm, emsPolicy);
  const points = useDayProfile(vm.timezone);
  const flow = buildEnergyFlowModel(context.flowTelemetry, 20);

  return (
    <div className={`em-dashboard dx-dashboard ${flow.isStale ? "dx-stale" : ""}`} data-ui-template="schematic">
      <DashboardHeader vm={vm} context={context} />
      <StatusStrip vm={vm} />
      <div className="dx-frame">
        <div className="dx-single-line">
          <div className="dx-single-line-main">
            <Panel
              title="Schema elettrico"
              sub="ogni misura nel punto in cui si trova"
              right={
                <Legend
                  items={[
                    { label: "Energia", color: "var(--pv-color)", shape: "line" },
                    { label: "Fermo", color: "var(--missing-grey)", shape: "line" },
                    { label: "Dati", color: "var(--accent-teal)", shape: "dash" },
                  ]}
                />
              }
            >
              <PlantSchematic vm={vm} context={context} flow={flow} loadPeak={highest(dayPeak(points, "load"), flow.load)} pvPeak={dayPeak(points, "pv")} />
            </Panel>
            <LiveChartPanel vm={vm} chartRange={chartRange} onChangeChartRange={onChangeChartRange} />
          </div>
          <aside className="dx-single-line-side" aria-label="Decisioni e bilancio">
            <DecisionPanel vm={vm} context={context} policy={emsPolicy} />
            <div className="dx-stack">
              <DecisionLogPanel timezone={vm.timezone} />
              <BalancePanel vm={vm} />
            </div>
            <WaterHeaterPanel vm={vm} className="dx-span" />
            <LoadsPanel vm={vm} />
          </aside>
        </div>
      </div>
      <CoverageRibbon coverage={vm.coverage} timezone={vm.timezone} />
    </div>
  );
}

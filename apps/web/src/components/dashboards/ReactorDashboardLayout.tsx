import { BatteryMedium, Home, Orbit, Sun, UtilityPole, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { dayPeak, type DayPoint, type DaySeriesKey } from "../../lib/dayProfile";
import { localMinuteOfDay } from "../../lib/plantStatus";
import type { DashboardViewModels } from "../../viewmodels/dashboardViewModel";
import { EmeraldStatusPill } from "../emerald/EmeraldChrome";
import { buildEnergyFlowModel } from "../shared/energyFlowModel";
import { CoverageRibbon } from "./CoverageRibbon";
import { describeDashboard, type EmsPolicy } from "./dashboardContext";
import { heaterOf } from "../../lib/waterHeater";
import { WaterHeaterPanel } from "../heater/WaterHeaterPanel";
import { DashboardHeader } from "./DashboardHeader";
import { Cell, Cells, DayTrace, Legend, ND, Panel, Readout, fmtValue, withUnit } from "./instruments";
import { BalancePanel, ContextPanel, DecisionLogPanel, DecisionPanel, PlantPanel, StatusStrip, useTopLoads } from "./panels";
import { FLOW_DEADBAND_W, ReactorDial } from "./ReactorDial";
import { useDayProfile } from "./useDayProfile";

function SourcePanel({
  title,
  sub,
  icon: Icon,
  color,
  watts,
  signed,
  points,
  series,
  children,
}: {
  title: string;
  sub: string;
  icon: LucideIcon;
  color: string;
  watts: number | null;
  signed?: boolean;
  points: DayPoint[];
  series: DaySeriesKey;
  children: ReactNode;
}) {
  return (
    <Panel title={title} sub={sub} color={color} className="dx-source" right={<Icon size={20} color={color} aria-hidden="true" />}>
      <div className="dx-source-main">
        <Readout value={watts} unit="W" color={color} size={29} signed={signed} />
        <DayTrace points={points} series={series} color={color} label={title} />
      </div>
      <Cells>{children}</Cells>
    </Panel>
  );
}

export function ReactorDashboardLayout({ vm, emsPolicy }: { vm: DashboardViewModels; emsPolicy?: EmsPolicy | null }) {
  const context = describeDashboard(vm, emsPolicy);
  const points = useDayProfile(vm.timezone);
  const topLoads = useTopLoads(vm, 3);
  const tel = context.flowTelemetry;
  const { kpis, plan } = vm;
  const flow = buildEnergyFlowModel(tel, FLOW_DEADBAND_W);
  const reservePct = vm.raw.decision?.effective_soc_min ?? vm.raw.config?.soc_min ?? null;
  const moving = flow.pvActive || flow.gridActive || flow.battActive;
  const live = Boolean(tel) && !tel?.fault && !flow.isStale && (moving || flow.loadActive);
  const [replay, setReplay] = useState(0);
  const signedAmps = tel?.battery_a != null && tel.battery_w != null ? Math.sign(tel.battery_w) * Math.abs(tel.battery_a) : null;

  return (
    <div className={`em-dashboard dx-dashboard ${flow.isStale ? "dx-stale" : ""}`} data-ui-template="reactor">
      <DashboardHeader vm={vm} context={context} />
      <StatusStrip vm={vm} />
      <div className="dx-frame">
        <div className="dx-reactor">
          <div className="dx-reactor-sources">
            <SourcePanel title="Fotovoltaico" sub={`oggi ${withUnit(kpis.pvKwh, "kWh", 2)}`} icon={Sun} color="var(--pv-color)" watts={flow.pv} points={points} series="pv">
              <Cell label="PV1">{withUnit(tel?.pv1_v, "V")}</Cell>
              <Cell label="PV1">{withUnit(tel?.pv1_a, "A", 2)}</Cell>
              <Cell label="PV1" color="var(--pv-color)">{withUnit(tel?.pv1_w, "W")}</Cell>
              <Cell label="PV2">{withUnit(tel?.pv2_v, "V")}</Cell>
              <Cell label="PV2">{withUnit(tel?.pv2_a, "A", 2)}</Cell>
              <Cell label="PV2" color="var(--pv-color)">{withUnit(tel?.pv2_w, "W")}</Cell>
            </SourcePanel>
            <SourcePanel title="Casa" sub={`oggi ${withUnit(kpis.loadKwh, "kWh", 2)}`} icon={Home} color="var(--home-color)" watts={flow.load} points={points} series="load">
              <Cell label="Picco (5 min)">{withUnit(dayPeak(points, "load"), "W")}</Cell>
              <Cell label="Media attesa">{withUnit(vm.decision.haInputs?.loadProfileTodayKw != null ? vm.decision.haInputs.loadProfileTodayKw * 1000 : null, "W")}</Cell>
              <Cell label="AUX1">{context.auxDetail?.aux1 === "ON" ? "acceso" : context.auxDetail?.aux1 === "OFF" ? "spento" : ND}</Cell>
              {topLoads.map((l) => <Cell key={l.key} label={l.label} color="var(--home-color)">{withUnit(l.watts, "W")}</Cell>)}
            </SourcePanel>
            <SourcePanel title="Batteria" sub={`SOC ${withUnit(flow.soc, "%")}`} icon={BatteryMedium} color="var(--battery-color)" watts={flow.batt} signed points={points} series="battery">
              <Cell label="Tensione">{withUnit(tel?.battery_v, "V", 1)}</Cell>
              <Cell label="Corrente">{withUnit(signedAmps, "A", 1, true)}</Cell>
              <Cell label="Riserva" color="var(--safety-amber)">{withUnit(reservePct, "%")}</Cell>
              <Cell label="Caricati">{withUnit(kpis.batteryChargeKwh, "kWh", 2)}</Cell>
              <Cell label="Scaricati">{withUnit(kpis.batteryDischargeKwh, "kWh", 2)}</Cell>
              <Cell label="Cicli">{fmtValue(kpis.batteryCycles, 3)}</Cell>
            </SourcePanel>
            <SourcePanel
              title="Rete"
              sub={flow.grid == null ? "non disponibile" : flow.gridImport ? "in prelievo" : flow.gridExport ? "in immissione" : "in equilibrio"}
              icon={UtilityPole}
              color="var(--grid-color)"
              watts={flow.grid}
              signed
              points={points}
              series="grid"
            >
              <Cell label="Tensione">{withUnit(tel?.grid_v, "V", 1)}</Cell>
              <Cell label="Presi">{withUnit(kpis.gridImportKwh, "kWh", 2)}</Cell>
              <Cell label="Ceduti">{withUnit(kpis.gridExportKwh, "kWh", 2)}</Cell>
            </SourcePanel>
          </div>

          <div className="dx-reactor-core">
            <Panel
              title="Flussi e giornata"
              sub="24 ore attorno all'inverter, una barra ogni 10 minuti"
              right={
                <div className="dx-panel-actions">
                  {live && (
                    <button type="button" className="em-replay" onClick={() => setReplay((n) => n + 1)} title="Rivedi la giornata e il percorso dell’energia" aria-label="Rivedi la giornata e il percorso dell’energia">
                      <Orbit size={18} aria-hidden="true" />
                    </button>
                  )}
                  <EmeraldStatusPill tone={flow.isStale || !tel ? "warn" : moving ? "ok" : "neutral"} label={flow.isStale || !tel ? "Dati fermi" : moving ? "Flusso attivo" : "In equilibrio"} />
                </div>
              }
            >
              <ReactorDial
                telemetry={tel}
                flow={flow}
                points={points}
                nowHour={localMinuteOfDay(vm.generatedAt, vm.timezone) / 60}
                plan={plan}
                reservePct={reservePct}
                replay={replay}
                live={live}
                readingAt={vm.generatedAt}
                heater={heaterOf(vm)}
              />
              <Legend
                items={[
                  { label: "Sole", color: "var(--pv-color)" },
                  { label: "Casa", color: "var(--home-color)" },
                  { label: "Carica batteria", color: "var(--battery-color)", shape: "line" },
                  ...(reservePct != null ? [{ label: `Riserva ${reservePct}%`, color: "var(--safety-amber)", shape: "dash" as const }] : []),
                  ...(plan ? [{ label: `Scadenza ${plan.deadlineLabel}`, color: "var(--safety-amber)", shape: "line" as const }] : []),
                ]}
              />
              <Legend
                items={[
                  { label: "Anello esterno: Self Use", color: "var(--battery-color)", shape: "line" },
                  { label: "Charge First", color: "var(--home-color)", shape: "line" },
                  { label: "Target SOC", color: "var(--accent-teal)", shape: "line" },
                ]}
              />
            </Panel>
            <div className="dx-stack-core">
              <WaterHeaterPanel vm={vm} />
              <DecisionLogPanel timezone={vm.timezone} rows={5} />
            </div>
          </div>

          <div className="dx-reactor-side">
            <DecisionPanel vm={vm} context={context} policy={emsPolicy} />
            <div className="dx-stack">
              <BalancePanel vm={vm} />
              <ContextPanel vm={vm} />
            </div>
            <PlantPanel vm={vm} context={context} />
          </div>
        </div>
      </div>
      <CoverageRibbon coverage={vm.coverage} timezone={vm.timezone} />
    </div>
  );
}

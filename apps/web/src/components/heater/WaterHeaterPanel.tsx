import { Link } from "react-router-dom";
import { heaterOf } from "../../lib/waterHeater";
import type { DashboardViewModels } from "../../viewmodels/dashboardViewModel";
import { Cell, Cells, Panel, Readout, withUnit } from "../dashboards/instruments";
import { EmeraldStatusPill } from "../emerald/EmeraldChrome";
import { HeaterTank } from "./HeaterTank";
import { SurplusGauges } from "./SurplusGauge";

/** The water heater in every dashboard: what it is doing, why, and how far the thresholds are. */
export function WaterHeaterPanel({ vm, className = "" }: { vm: DashboardViewModels; className?: string }) {
  const heater = heaterOf(vm);
  return (
    <Panel
      title="Scaldabagno"
      sub="accumulo solare in acqua calda"
      color="var(--heat-color)"
      className={`wh-panel ${className}`.trim()}
      right={<EmeraldStatusPill tone={heater.modeTone} label={heater.modeLabel} />}
    >
      <div className="wh-panel-body">
        <HeaterTank heating={heater.heating} full={Boolean(heater.on && heater.detail?.full)} on={heater.on} height={132} />
        <div className="wh-panel-main">
          <div className="wh-now">
            <Readout value={heater.watts} unit="W" color="var(--heat-color)" size={27} />
            <p className={`wh-phase wh-tone-${heater.tone}`}>
              <strong>{heater.title}</strong>
              <span>{heater.reason}</span>
            </p>
          </div>
          <SurplusGauges heater={heater} />
        </div>
      </div>
      <Cells columns={4}>
        <Cell label="Tensione">{withUnit(heater.volts, "V")}</Cell>
        <Cell label="Corrente">{withUnit(heater.amps, "A", 2)}</Cell>
        <Cell label="Oggi" color="var(--heat-color)">{withUnit(heater.todayKwh, "kWh", 2)}</Cell>
        <Cell label="Dal sole" color="var(--pv-color)">{withUnit(heater.solarPct, "%")}</Cell>
      </Cells>
      <Link to="/scaldabagno" className="dx-link">Soglie e comandi</Link>
    </Panel>
  );
}

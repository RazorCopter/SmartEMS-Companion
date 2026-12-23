import { Link } from "react-router-dom";
import {
  CHART_RANGE_TITLES,
  type DashboardViewModels,
  type LiveChartRange,
} from "../../viewmodels/dashboardViewModel";
import { EChart } from "../EChart";

interface Props {
  vm: DashboardViewModels;
  chartRange: LiveChartRange;
  onChangeChartRange: (range: LiveChartRange) => void;
}

export function LiveChartPanel({ vm, chartRange, onChangeChartRange }: Props) {
  return (
    <article className="em-card em-chart-panel">
      <div className="em-card-head em-chart-head">
        <div>
          <h3 className="em-card-title">{CHART_RANGE_TITLES[chartRange]}</h3>
          <p className="em-card-sub">FV, Casa, Batteria, Rete (W) e SOC (%) · Sfondo: <span style={{ color: "#c084fc" }}>Charge First</span> / <span style={{ color: "#34d399" }}>Self Use</span></p>
        </div>
        <div className="chart-controls-wrap">
          <div className="seg-group" role="group" aria-label="Seleziona finestra grafico live">
            {(
              [
                ["1h", "1h"],
                ["3h", "3h"],
                ["6h", "6h"],
                ["12h", "12h"],
                ["today", "Oggi"],
              ] as Array<[LiveChartRange, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={chartRange === key}
                className={`seg-btn ${chartRange === key ? "active" : ""}`}
                onClick={() => onChangeChartRange(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <Link to="/storico" className="inline-action-link">
            Apri Storico →
          </Link>
        </div>
      </div>
      <EChart option={vm.liveChart.option} height={270} ariaLabel="Grafico andamento ultime ore FV, Casa, Batteria, Rete e SOC" />
    </article>
  );
}

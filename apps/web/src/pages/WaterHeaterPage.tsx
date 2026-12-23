import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { Flame, Play, Power } from "lucide-react";
import { EChart } from "../components/EChart";
import { Bar, Cell, Cells, KeyRow, Panel, Readout, withUnit } from "../components/dashboards/instruments";
import { EmeraldStatusPill } from "../components/emerald/EmeraldChrome";
import { HeaterSettings } from "../components/heater/HeaterSettings";
import { HeaterTank } from "../components/heater/HeaterTank";
import { SurplusGauges } from "../components/heater/SurplusGauge";
import { PageHeader } from "../components/shared/PageHeader";
import { apiFetch, type AuthUser } from "../lib/api";
import { bklitAreaGradient, bklitAxisLineClean, bklitTooltipConfig } from "../lib/bklitChartTheme";
import { fmtDurationCompact } from "../lib/format";
import { degrees, describeWaterHeater, solarPct, type WaterHeaterDay, type WaterHeaterPayload } from "../lib/waterHeater";
import { useTheme } from "../theme/useTheme";
import type { LiveResponse } from "../viewmodels/dashboardViewModel";

interface SeriesPoint {
  timestamp: string;
  heater_w: number | null;
  surplus_w: number | null;
}

function DayChart({ timezone, onW, offW }: { timezone: string; onW?: number; offW?: number }) {
  const { chartPalette: p, resolvedScheme } = useTheme();
  const { data } = useQuery({
    queryKey: ["water-heater-day"],
    queryFn: () => apiFetch<{ series: SeriesPoint[] }>("/api/v1/water-heater/day"),
    refetchInterval: 60000,
  });
  const heat = resolvedScheme === "dark" ? "#ff7849" : "#be185d";
  const option: EChartsOption = useMemo(() => {
    const series = data?.series ?? [];
    const line = (y: number, name: string, color: string) => ({ yAxis: y, name, lineStyle: { color, type: "dashed" as const }, label: { formatter: name, color, position: "insideStartTop" as const } });
    return {
      tooltip: bklitTooltipConfig(p),
      legend: { top: 0, textStyle: { color: p.textSecondary, fontSize: 12 } },
      grid: { top: 34, right: 14, bottom: 26, left: 52 },
      xAxis: {
        type: "category", ...bklitAxisLineClean, boundaryGap: false,
        data: series.map((s) => new Date(s.timestamp).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: timezone })),
        axisLabel: { color: p.axisLabel, fontSize: 11 },
      },
      yAxis: { type: "value", name: "W", ...bklitAxisLineClean, axisLabel: { color: p.axisLabel }, splitLine: { lineStyle: { color: p.splitLine, type: "dashed" } } },
      series: [
        {
          name: "Sole disponibile", type: "line", showSymbol: false, connectNulls: false, data: series.map((s) => s.surplus_w),
          lineStyle: { color: p.pv, width: 1.8 }, itemStyle: { color: p.pv },
          markLine: onW != null && offW != null ? { symbol: "none", silent: true, data: [line(onW, "accende", p.battery), line(offW, "spegne", p.safety)] } : undefined,
        },
        {
          name: "Scaldabagno", type: "line", step: "end", showSymbol: false, connectNulls: false, data: series.map((s) => s.heater_w),
          lineStyle: { color: heat, width: 2.2 }, itemStyle: { color: heat }, areaStyle: { color: bklitAreaGradient(heat, 0.4) },
        },
      ],
    };
  }, [data, p, heat, timezone, onW, offW]);
  return <EChart option={option} height={270} ariaLabel="Sole disponibile e potenza dello scaldabagno oggi" />;
}

function DaysPanel({ days }: { days: Record<string, WaterHeaterDay> }) {
  const last = Object.entries(days).sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 14);
  const max = Math.max(0.1, ...last.map(([, d]) => d.kwh));
  const total = last.reduce((acc, [, d]) => ({ kwh: acc.kwh + d.kwh, solar_kwh: acc.solar_kwh + d.solar_kwh, on_s: acc.on_s + d.on_s }), { kwh: 0, solar_kwh: 0, on_s: 0 });
  return (
    <Panel title="Ultimi giorni" sub={`${withUnit(total.kwh, "kWh", 1)} in totale, ${withUnit(solarPct(total), "%")} dal sole`}>
      <ul className="wh-days">
        {last.map(([day, d]) => (
          <li key={day}>
            <span>{new Date(`${day}T12:00:00Z`).toLocaleDateString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" })}</span>
            <Bar pct={(d.kwh / max) * 100} color="var(--heat-color)" />
            <strong className="mono">{withUnit(d.kwh, "kWh", 2)}</strong>
            <small className="mono">{withUnit(solarPct(d), "%")}</small>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function WaterHeaterPage({ user }: { user: AuthUser }) {
  const qc = useQueryClient();
  const isAdmin = user.role === "admin";
  const { data: live } = useQuery({ queryKey: ["live"], queryFn: () => apiFetch<LiveResponse>("/api/v1/live"), refetchInterval: 5000 });
  const command = useMutation({
    mutationFn: (body: { action: "on" | "off" | "resume"; minutes?: number }) =>
      apiFetch("/api/v1/water-heater/command", { method: "POST", body: JSON.stringify(body) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["live"] }),
  });
  const timezone = live?.timezone ?? "Europe/Rome";
  const heater = describeWaterHeater((live?.system as { water_heater?: WaterHeaterPayload | null } | undefined)?.water_heater, timezone);
  const d = heater.detail;
  const clock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: timezone }) : "N/D");
  const gained = degrees(heater.todayKwh, d?.thresholds.liters);

  return (
    <div className="em-dashboard dx-dashboard wh-page">
      <PageHeader
        title="Scaldabagno"
        subtitle="Accumulo del sole in eccesso come acqua calda, comandato in locale dall'interruttore con misuratore"
        badges={<EmeraldStatusPill tone={heater.modeTone} label={heater.modeLabel} />}
      />
      <div className="wh-top">
        <div className="wh-main">
        <Panel title="Adesso" color="var(--heat-color)" right={<Flame size={20} color="var(--heat-color)" aria-hidden="true" />}>
          <div className="wh-panel-body">
            <HeaterTank heating={heater.heating} full={Boolean(heater.on && d?.full)} on={heater.on} />
            <div className="wh-panel-main">
              <Readout value={heater.watts} unit="W" color="var(--heat-color)" size={40} />
              <p className={`wh-phase wh-tone-${heater.tone}`} role="status">
                <strong>{heater.title}</strong>
                <span>{heater.reason}</span>
              </p>
              <SurplusGauges heater={heater} />
            </div>
          </div>
          <Cells columns={4}>
            <Cell label="Interruttore" color={heater.on ? "var(--battery-color)" : undefined}>{heater.on == null ? "N/D" : heater.on ? "chiuso" : "aperto"}</Cell>
            <Cell label="Tensione">{withUnit(heater.volts, "V", 1)}</Cell>
            <Cell label="Corrente">{withUnit(heater.amps, "A", 2)}</Cell>
            <Cell label="Consumo tipico">{withUnit(d?.rated_w, "W")}</Cell>
          </Cells>
          {isAdmin && (
            <div className="wh-commands" role="group" aria-label="Comandi manuali">
              {[1, 2, 3].map((h) => (
                <button key={h} type="button" className="btn" disabled={command.isPending || !heater.reachable} onClick={() => command.mutate({ action: "on", minutes: h * 60 })}>
                  <Flame size={14} aria-hidden="true" /> Accendi {h} h
                </button>
              ))}
              <button type="button" className="btn" disabled={command.isPending || !heater.reachable} onClick={() => command.mutate({ action: "off", minutes: 720 })}>
                <Power size={14} aria-hidden="true" /> Spegni 12 h
              </button>
              <button type="button" className="btn primary" disabled={command.isPending || !d?.override} onClick={() => command.mutate({ action: "resume" })}>
                <Play size={14} aria-hidden="true" /> Fine comando manuale
              </button>
            </div>
          )}
          {command.isError && <p className="wh-feedback wh-feedback-err" role="alert">{command.error instanceof Error ? command.error.message : "Comando non riuscito"}</p>}
        </Panel>
      <Panel title="La giornata" sub="media ogni 5 minuti">
        <DayChart timezone={timezone} onW={d?.thresholds.on_surplus_w} offW={d?.thresholds.off_surplus_w} />
      </Panel>
        </div>
        <div className="wh-side">
          <Panel title="Accumulato oggi">
            <Readout value={heater.todayKwh} unit="kWh" color="var(--heat-color)" size={34} digits={2} />
            <dl className="dx-rows">
              <KeyRow label="Dal sole" color="var(--pv-color)">{withUnit(d?.today.solar_kwh, "kWh", 2)} · {withUnit(heater.solarPct, "%")}</KeyRow>
              <KeyRow label="Tempo di riscaldamento">{d?.today.on_s != null ? fmtDurationCompact(d.today.on_s) : "N/D"}</KeyRow>
              <KeyRow label="Ultima acqua a temperatura">{d?.full_at ? `${new Date(d.full_at).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: timezone })}, ${clock(d.full_at)}` : "N/D"}</KeyRow>
              {gained != null && <KeyRow label={`Calore su ${d?.thresholds.liters} litri`}>≈ +{withUnit(gained, "°C")}</KeyRow>}
              <KeyRow label="Ultimo cambio">{clock(d?.switched_at)}</KeyRow>
              <KeyRow label="Ultima misura">{clock(d?.meter_at)}</KeyRow>
            </dl>
          </Panel>
          <DaysPanel days={d?.days ?? {}} />
        </div>
      </div>
      <HeaterSettings isAdmin={isAdmin} detail={d} />
    </div>
  );
}

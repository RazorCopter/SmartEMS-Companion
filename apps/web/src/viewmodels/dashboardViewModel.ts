import type { EChartsOption } from "echarts";
import type { ChartPalette } from "../theme/themeTypes";
import {
  bklitAreaGradient,
  bklitAxisLineClean,
  bklitLineEnhancement,
  bklitTooltipConfig,
} from "../lib/bklitChartTheme";
import {
  fmtPct,
  humanDecisionDetail,
  strategyLabel,
} from "../lib/format";
import { espControlStatus } from "../components/emerald/espModeLabel";
import { buildTodayPlan, describePlant, localMinuteOfDay, type BlockedDischarge, type PlantStatus, type TodayPlan } from "../lib/plantStatus";
import { buildEnergyFlowModel, type DerivedEnergyFlow } from "../components/shared/energyFlowModel";

export type LiveChartRange = "1h" | "3h" | "6h" | "12h" | "today";

export interface LiveResponse {
  generated_at: string;
  house_meter?: { watts: number; received_at: string } | null;
  timezone: string;
  telemetry: any;
  decision: any;
  config?: any;
  blocked_discharge?: BlockedDischarge | null;
  kpi_today: any;
  kpi_yesterday: any;
  comparison_yesterday?: { available: boolean; reason: string };
  coverage?: {
    first_sample_at: string | null;
    effective_monitor_start_at: string | null;
    monitoring_started_today: boolean;
    unmonitored_pre_install_seconds: number;
    monitored_window_seconds: number;
    valid_seconds: number;
    gap_seconds: number;
    invalid_samples: number;
    unavailable_seconds: number;
    coverage_since_first_sample_pct: number | null;
    legacy_stride_gaps_excluded?: number;
  };
  sparklines: Array<{ hour: string; pv_kwh: number | null; load_kwh: number | null; chg_kwh: number | null; imp_kwh: number | null }>;
  system: { components: Record<string, { status: string; recorded_at: string | null; detail: Record<string, unknown> }> };
  grouped_events?: Array<{
    key: string;
    id: number;
    occurred_at: string;
    event_type: string;
    severity: string;
    title: string;
    detail: string | null;
    count: number;
  }>;
  recent_events: Array<{ id: number; occurred_at: string; event_type: string; severity: string; title: string; detail: string | null }>;
  resources?: {
    esp32?: Record<string, number | string | null | undefined>;
    containers?: {
      api?: Record<string, number | null | undefined>;
      collector?: Record<string, number | null | undefined>;
    };
    database?: {
      engine?: string;
      db_size_mb?: number | null;
      hypertables?: Array<{ name: string; size_mb: number; chunks: number; compressed_chunks: number }>;
      retention_policies?: Array<{ name: string; interval: string; last_status: string | null }>;
    };
  };
}

export type EnergyFlowViewModel = DerivedEnergyFlow;

export interface HaInputsSummary {
  forecastTodayKwh: number | null;
  forecastTomorrowKwh: number | null;
  forecastRatioPct: number | null;
  fog: boolean | null;
  tempC: number | null;
  visibilityKm: number | null;
  radiationWm2: number | null;
  loadProfileTodayKw: number | null;
}

export interface DecisionViewModel {
  season?: string | null;
  fogActive?: boolean | null;
  fogSource?: string | null;
  surplusWh?: number | null;
  holdSeconds?: number | null;
  appliedW?: number | null;
  noSurplus?: boolean;
  configuredStrategyLabel: string;
  effectiveStrategyLabel: string;
  simulatedW: number | null;
  candidateW: number | null;
  limitedW: number | null;
  safetyMinW: number | null;
  safetyMaxW: number | null;
  safetyReasonCode: string | null;
  reasonCode: string | null;
  hasSafetyLimit: boolean;
  safetyStatusText: string;
  humanTitle: string;
  humanSubtitle: string;
  tone: "normal" | "safety" | "warn";
  timestamp: string | null;
  timezone: string;
  seq: number | null;
  detailUrl: string;
  socPct: number | null;
  haInputs?: HaInputsSummary | null;
}

export interface SparkPoint {
  hour: string;
  value: number | null;
}

export interface DailyKpiViewModel {
  selfConsumptionPct: number | null;
  selfSufficiencyPct: number | null;
  pvNotCalculable: boolean;
  loadNotCalculable: boolean;
  pvKwh: number | null;
  loadKwh: number | null;
  selfConsumedKwh: number | null;
  gridImportKwh: number | null;
  gridExportKwh: number | null;
  batteryChargeKwh: number | null;
  batteryDischargeKwh: number | null;
  batteryThroughputKwh: number | null;
  batteryCycles: number | null;
  batteryVoltageV: number | null;
  socPct: number | null;
  yesterdayAvailable: boolean;
  yesterday: {
    selfConsumptionPct: number | null;
    selfSufficiencyPct: number | null;
    pvKwh: number | null;
    loadKwh: number | null;
    gridImportKwh: number | null;
    batteryChargeKwh: number | null;
  };
  sparks: {
    pv: SparkPoint[];
    load: SparkPoint[];
    grid: SparkPoint[];
    battery: SparkPoint[];
  };
}

export interface CoverageViewModel {
  pct: number | null;
  firstSampleAt: string | null;
  monitoringStartedToday: boolean;
  unmonitoredPreInstallSec: number;
  gapSeconds: number;
  invalidSamples: number;
  unavailableSeconds: number;
  legacyExcluded: number;
}

export interface SystemHealthViewModel {
  components: Record<string, { status: string; recorded_at: string | null; detail: Record<string, unknown> }>;
  anyOffline: boolean;
  resources: NonNullable<LiveResponse["resources"]>;
  modalitaEsp: string;
  controlloReale: string;
  aux1State: string;
  semOnline: boolean;
}

export interface LiveChartViewModel {
  title: string;
  option: EChartsOption;
}

export const CHART_RANGE_TITLES: Record<LiveChartRange, string> = {
  "1h": "Andamento ultima ora",
  "3h": "Andamento ultime 3 ore",
  "6h": "Andamento ultime 6 ore",
  "12h": "Andamento ultime 12 ore",
  today: "Andamento di oggi",
};

export interface DashboardViewModels {
  raw: LiveResponse;
  telemetry: any;
  telStateClass: "ok" | "warn" | "err";
  status: PlantStatus;
  plan: TodayPlan | null;
  energyFlow: EnergyFlowViewModel;
  decision: DecisionViewModel;
  kpis: DailyKpiViewModel;
  coverage: CoverageViewModel;
  system: SystemHealthViewModel;
  liveChart: LiveChartViewModel;
  eventsTop3: Array<{ id?: number; key?: string; occurred_at: string; event_type: string; severity: string; title: string; detail: string | null }>;
  generatedAt: string;
  timezone: string;
}

const STRATEGY_BAND_STYLE: Record<string, { label: string; bg: string; text: string }> = {
  CHARGE_FIRST: { label: "Charge First", bg: "rgba(168, 85, 247, 0.14)", text: "rgba(216, 180, 254, 0.85)" },
  SELF_USE: { label: "Self Use", bg: "rgba(16, 185, 129, 0.11)", text: "rgba(110, 231, 183, 0.85)" },
  TARGET_SOC: { label: "Target SOC", bg: "rgba(6, 182, 212, 0.12)", text: "rgba(103, 232, 249, 0.85)" },
  MAINTENANCE: { label: "Maintenance", bg: "rgba(245, 158, 11, 0.12)", text: "rgba(252, 211, 77, 0.85)" },
  SAFE_MODE: { label: "Safe Mode", bg: "rgba(239, 68, 68, 0.14)", text: "rgba(252, 165, 165, 0.85)" },
  NATIVE_INVERTER: { label: "Nativo", bg: "rgba(100, 116, 139, 0.12)", text: "rgba(148, 163, 184, 0.85)" },
};

function buildStrategyMarkAreas(series: any[]): any[] {
  if (!series.length) return [];
  const spans: Array<{ strategy: string; start: number; end: number }> = [];
  let cur: { strategy: string; start: number; end: number } | null = null;
  for (let i = 0; i < series.length; i++) {
    const strat = typeof series[i]?.strategy === "string" ? series[i].strategy : null;
    if (!strat) {
      if (cur) {
        spans.push(cur);
        cur = null;
      }
      continue;
    }
    if (cur && cur.strategy === strat) {
      cur.end = i;
    } else {
      if (cur) spans.push(cur);
      cur = { strategy: strat, start: i, end: i };
    }
  }
  if (cur) spans.push(cur);

  const minLabelSpan = Math.max(2, Math.floor(series.length * 0.06));
  return spans.map((sp) => {
    const cfg = STRATEGY_BAND_STYLE[sp.strategy] ?? {
      label: strategyLabel(sp.strategy),
      bg: "rgba(148, 163, 184, 0.08)",
      text: "rgba(203, 213, 225, 0.75)",
    };
    const endIdx = sp.end < series.length - 1 ? sp.end + 1 : sp.end;
    const showLabel = sp.end - sp.start + 1 >= minLabelSpan;
    return [
      {
        name: showLabel ? cfg.label : "",
        xAxis: sp.start,
        itemStyle: { color: cfg.bg },
        label: {
          show: showLabel,
          position: "insideTopLeft",
          distance: 4,
          color: cfg.text,
          fontSize: 10,
          fontWeight: 600,
        },
      },
      { xAxis: endIdx },
    ];
  });
}

function findLastIndex<T>(items: T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) if (test(items[i])) return i;
  return -1;
}

/** Index of the first slot at or after the deadline, only when the deadline falls inside the chart. */
function deadlineIndex(timestamps: string[], tz: string, deadlineMinute: number): number {
  let previous: number | null = null;
  for (let i = 0; i < timestamps.length; i++) {
    const minute = localMinuteOfDay(timestamps[i], tz);
    if (minute === deadlineMinute || (previous !== null && previous < deadlineMinute && minute > deadlineMinute)) return i;
    previous = minute;
  }
  return -1;
}

/** Adds empty slots up to the deadline, so that the chart also shows where the charge has to go. */
function withFutureSlots(series: any[], tz: string, plan: TodayPlan | null): string[] {
  const timestamps = series.map((p) => String(p.timestamp));
  if (!plan?.active || series.length < 2) return timestamps;
  const last = Date.parse(timestamps[timestamps.length - 1]);
  const step = last - Date.parse(timestamps[timestamps.length - 2]);
  const missingMin = plan.deadlineMinute - localMinuteOfDay(timestamps[timestamps.length - 1], tz);
  if (!(step > 0) || missingMin <= 0) return timestamps;
  for (let t = last + step; t < last + missingMin * 60000 + step; t += step) timestamps.push(new Date(t).toISOString());
  return timestamps;
}

export function buildLiveChartOption(
  series: any[],
  timezone: string,
  chartPalette: ChartPalette,
  plan: TodayPlan | null = null,
  extendToDeadline = false,
): EChartsOption {
  const tz = timezone || "Europe/Rome";
  const strategyAreas = buildStrategyMarkAreas(series);
  const timestamps = withFutureSlots(series, tz, extendToDeadline ? plan : null);
  const xLabels = timestamps.map((iso) =>
    new Date(iso).toLocaleTimeString("it-IT", { timeZone: tz, hour: "2-digit", minute: "2-digit" }),
  );
  const targetIdx = plan ? deadlineIndex(timestamps, tz, plan.deadlineMinute) : -1;
  const lastIdx = findLastIndex(series, (p) => typeof p.soc === "number");
  const planLine =
    plan?.active && targetIdx > lastIdx && lastIdx >= 0
      ? timestamps.map((_, i) => (i === lastIdx ? series[i].soc : i === targetIdx ? plan.targetPct : null))
      : null;
    return {
    grid: { top: 36, right: 44, bottom: 28, left: 46 },
    tooltip: bklitTooltipConfig(chartPalette),
    legend: {
      top: 0,
      left: 0,
      itemWidth: 12,
      itemHeight: 8,
      textStyle: { color: chartPalette.axisLabel, fontSize: 11.5 },
    },
    xAxis: {
      type: "category",
      ...bklitAxisLineClean,
      data: xLabels,
      axisLabel: { color: chartPalette.axisLabel, fontSize: 10.5 },
    },
    yAxis: [
      {
        type: "value",
        ...bklitAxisLineClean,
        axisLabel: {
          color: chartPalette.axisLabel,
          fontSize: 10.5,
          formatter: (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)} W`),
        },
        splitLine: { lineStyle: { color: "rgba(148, 163, 184, 0.08)", type: "dashed" } },
      },
      {
        type: "value",
        min: 0,
        max: 100,
        ...bklitAxisLineClean,
        axisLabel: { color: chartPalette.axisLabel, fontSize: 10.5, formatter: "{value}%" },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: "FV",
        type: "line",
        ...bklitLineEnhancement(chartPalette.pv, 0.34),
        connectNulls: false,
        lineStyle: { color: chartPalette.pv, width: 2.2 },
        itemStyle: { color: chartPalette.pv },
        areaStyle: { color: bklitAreaGradient(chartPalette.pv, 0.30, 0.0) },
        markArea: strategyAreas.length > 0 ? { silent: true, data: strategyAreas } : undefined,
        markLine:
          targetIdx >= 0
            ? {
                symbol: "none",
                silent: true,
                lineStyle: { color: "rgba(56, 189, 248, 0.65)", type: "dashed", width: 1.3 },
                label: { formatter: `Scadenza ${plan?.deadlineLabel}`, color: "#38bdf8", fontSize: 10.5, position: "insideEndTop" },
                data: [{ xAxis: targetIdx }],
              }
            : undefined,
        data: series.map((p) => p.pv_w),
      },
      {
        name: "Casa",
        type: "line",
        ...bklitLineEnhancement(chartPalette.home, 0.34),
        connectNulls: false,
        lineStyle: { color: chartPalette.home, width: 2 },
        itemStyle: { color: chartPalette.home },
        areaStyle: { color: bklitAreaGradient(chartPalette.home, 0.12, 0.0) },
        data: series.map((p) => p.load_w),
      },
      {
        name: "Batteria",
        type: "line",
        ...bklitLineEnhancement(chartPalette.battery, 0.34),
        connectNulls: false,
        lineStyle: { color: chartPalette.battery, width: 2 },
        itemStyle: { color: chartPalette.battery },
        areaStyle: { color: bklitAreaGradient(chartPalette.battery, 0.14, 0.0) },
        data: series.map((p) => p.battery_w),
      },
      {
        name: "Rete",
        type: "line",
        ...bklitLineEnhancement(chartPalette.grid, 0.32),
        connectNulls: false,
        lineStyle: { color: chartPalette.grid, width: 1.8 },
        itemStyle: { color: chartPalette.grid },
        data: series.map((p) => p.grid_w),
      },
      {
        name: "SOC",
        type: "line",
        yAxisIndex: 1,
        ...bklitLineEnhancement(chartPalette.soc, 0.3),
        connectNulls: false,
        lineStyle: { color: chartPalette.soc, width: 1.6, type: "dashed" },
        itemStyle: { color: chartPalette.soc },
        data: series.map((p) => p.soc),
      },
      ...(planLine
        ? [
            {
              name: "SOC richiesto",
              type: "line" as const,
              yAxisIndex: 1,
              connectNulls: true,
              showSymbol: false,
              lineStyle: { color: "#38bdf8", width: 1.8, type: "dotted" as const },
              itemStyle: { color: "#38bdf8" },
              data: planLine,
            },
          ]
        : []),
    ],
  };
}

export function buildDashboardViewModels(
  live: LiveResponse,
  histSeries: any[],
  chartPalette: ChartPalette,
  chartRange: LiveChartRange,
  policy: { deadline_minute?: number; soc_target?: number } | null = null,
): DashboardViewModels {
  const tel = live.telemetry;
  const dec = live.decision;
  const kpi = live.kpi_today ?? {};
  const yest = live.kpi_yesterday ?? {};
  const cov = live.coverage;
  const sparksRaw = live.sparklines ?? [];
  const comps = live.system?.components ?? {};
  const socPct = tel?.soc ?? dec?.soc ?? null;
  const safetyReasonCode = dec?.safety_reason ?? null;
  const hasSafetyLimit = Boolean(safetyReasonCode && safetyReasonCode !== "NONE");

  const decisionReason = humanDecisionDetail(
    dec?.safety_reason,
    dec?.reason,
    socPct,
    dec?.safety_min_w,
    dec?.safety_max_w,
  );

  const energyFlow = buildEnergyFlowModel(
    tel,
    dec?.effective_soc_min ?? 20,
    dec?.safety_min_w,
    dec?.safety_max_w,
    kpi.self_consumption_pct,
  );

  const rawHa =
    comps.home_assistant?.detail && Object.keys(comps.home_assistant.detail).length > 0
      ? (comps.home_assistant.detail as any)
      : dec?.ha_inputs;
  const fsData = rawHa?.forecast_solar?.data ?? rawHa?.forecast_solar;
  const frData = rawHa?.forecast_ratio?.data ?? rawHa?.forecast_ratio;
  const wxData = rawHa?.weather?.data ?? rawHa?.weather;
  const lpData = rawHa?.load_profile?.data ?? rawHa?.load_profile;
  const haInputs: HaInputsSummary | null = rawHa
    ? {
        forecastTodayKwh: typeof fsData?.today_total_kwh === "number" ? fsData.today_total_kwh : null,
        forecastTomorrowKwh: typeof fsData?.tomorrow_total_kwh === "number" ? fsData.tomorrow_total_kwh : null,
        forecastRatioPct: typeof frData?.ratio === "number" ? Math.round(frData.ratio * 100) : null,
        fog: typeof wxData?.fog === "boolean" ? wxData.fog : null,
        tempC: typeof wxData?.temperature_c === "number" ? wxData.temperature_c : null,
        visibilityKm: typeof wxData?.visibility === "number" ? wxData.visibility : null,
        radiationWm2: typeof wxData?.radiation_w_m2 === "number" ? wxData.radiation_w_m2 : null,
        loadProfileTodayKw: typeof lpData?.today_kw === "number" ? lpData.today_kw : null,
      }
    : null;

  const decision: DecisionViewModel = {
    season: dec?.season === "WINTER" ? "Inverno" : dec?.season === "SUMMER" ? "Estate" : null,
    fogActive: typeof dec?.fog_active === "boolean" && dec?.season !== "UNKNOWN" ? dec.fog_active : null,
    fogSource: dec?.fog_source,
    surplusWh: typeof dec?.expected_surplus_wh === "number" ? dec.expected_surplus_wh : null,
    holdSeconds: typeof dec?.hold_remaining_s === "number" ? dec.hold_remaining_s : null,
    appliedW: dec?.executed === true && typeof dec?.applied === "number" ? dec.applied : null,
    noSurplus: dec?.disposition === "NO_PV_SURPLUS",
    configuredStrategyLabel: strategyLabel(dec?.configured_strategy),
    effectiveStrategyLabel: strategyLabel(dec?.strategy),
    simulatedW: dec?.simulated_w ?? null,
    candidateW: dec?.candidate_w ?? null,
    limitedW: dec?.limited_w ?? null,
    safetyMinW: dec?.safety_min_w ?? null,
    safetyMaxW: dec?.safety_max_w ?? null,
    safetyReasonCode,
    reasonCode: dec?.reason ?? null,
    hasSafetyLimit,
    safetyStatusText: hasSafetyLimit
      ? decisionReason.title
      : "Nessuna limitazione",
    humanTitle: decisionReason.title,
    humanSubtitle: decisionReason.subtitle,
    tone: decisionReason.tone,
    timestamp: dec?.source_timestamp ?? dec?.timestamp ?? null,
    timezone: live.timezone,
    seq: dec?.seq ?? null,
    detailUrl: dec?.id ? `/decisioni?id=${encodeURIComponent(dec.id)}` : "/decisioni",
    socPct,
    haInputs,
  };

  const kpis: DailyKpiViewModel = {
    selfConsumptionPct: kpi.self_consumption_pct ?? null,
    selfSufficiencyPct: kpi.self_sufficiency_pct ?? null,
    pvNotCalculable: kpi.pv_kwh == null || kpi.pv_kwh <= 0.001,
    loadNotCalculable: kpi.load_kwh == null || kpi.load_kwh <= 0.001,
    pvKwh: kpi.pv_kwh ?? null,
    loadKwh: kpi.load_kwh ?? null,
    selfConsumedKwh: kpi.self_consumed_pv_kwh ?? null,
    gridImportKwh: kpi.grid_import_kwh ?? null,
    gridExportKwh: kpi.grid_export_kwh ?? null,
    batteryChargeKwh: kpi.battery_charge_kwh ?? null,
    batteryDischargeKwh: kpi.battery_discharge_kwh ?? null,
    batteryThroughputKwh: kpi.battery_throughput_kwh ?? null,
    batteryCycles: kpi.equivalent_cycles ?? kpi.estimated_equivalent_cycles ?? null,
    batteryVoltageV: tel?.battery_v ?? null,
    socPct,
    yesterdayAvailable: Boolean(live.comparison_yesterday?.available),
    yesterday: {
      selfConsumptionPct: yest.self_consumption_pct ?? null,
      selfSufficiencyPct: yest.self_sufficiency_pct ?? null,
      pvKwh: yest.pv_kwh ?? null,
      loadKwh: yest.load_kwh ?? null,
      gridImportKwh: yest.grid_import_kwh ?? null,
      batteryChargeKwh: yest.battery_charge_kwh ?? null,
    },
    sparks: {
      pv: sparksRaw.map((p) => ({ hour: p.hour, value: p.pv_kwh })),
      load: sparksRaw.map((p) => ({ hour: p.hour, value: p.load_kwh })),
      grid: sparksRaw.map((p) => ({ hour: p.hour, value: p.imp_kwh })),
      battery: sparksRaw.map((p) => ({ hour: p.hour, value: p.chg_kwh })),
    },
  };

  const coverage: CoverageViewModel = {
    pct: cov?.coverage_since_first_sample_pct ?? kpi.data_availability_pct ?? null,
    firstSampleAt: cov?.first_sample_at ?? null,
    monitoringStartedToday: Boolean(cov?.monitoring_started_today),
    unmonitoredPreInstallSec: cov?.unmonitored_pre_install_seconds ?? 0,
    gapSeconds: cov?.gap_seconds ?? 0,
    invalidSamples: cov?.invalid_samples ?? 0,
    unavailableSeconds: cov?.unavailable_seconds ?? 0,
    legacyExcluded: cov?.legacy_stride_gaps_excluded ?? 0,
  };

  const semOnline = Boolean(
    comps.home_assistant?.status === "online" &&
      (live.config?.sem_topic_present || Object.keys(comps).includes("home_assistant")),
  );

  const control = espControlStatus(comps.aux1);
  const plan = buildTodayPlan(policy, dec, live.generated_at, live.timezone);
  const auxDetail = comps.aux1?.detail ?? {};
  const isLiveMode = auxDetail.operating_mode === "LIVE";
  const writeCount = typeof auxDetail.modbus_write_count === "number" ? auxDetail.modbus_write_count : 0;

  const system: SystemHealthViewModel = {
    components: comps,
    anyOffline: Object.values(comps).some((c) => c?.status === "offline"),
    resources: live.resources ?? {},
    modalitaEsp: `${control.modeLabel} · ${strategyLabel(dec?.strategy)}`,
    controlloReale: isLiveMode ? `Abilitato (${writeCount} scritture Modbus)` : `Disabilitato (${writeCount} scritture Modbus)`,
    aux1State: String(comps.aux1?.detail?.aux1 ?? "OFF"),
    semOnline,
  };

  return {
    raw: live,
    telemetry: tel,
    telStateClass: !tel ? "warn" : tel.stale ? "warn" : tel.fault ? "err" : "ok",
    status: describePlant({
      telemetry: tel,
      strategy: dec?.strategy,
      reservePct: dec?.effective_soc_min ?? live.config?.soc_min ?? null,
      controlLabel: control.modeLabel,
      blockedDischarge: live.blocked_discharge,
    }),
    plan,
    energyFlow,
    decision,
    kpis,
    coverage,
    system,
    liveChart: {
      title: CHART_RANGE_TITLES[chartRange],
      option: buildLiveChartOption(histSeries, live.timezone, chartPalette, plan, chartRange === "today"),
    },
    eventsTop3: (live.grouped_events ?? live.recent_events ?? []).slice(0, 3),
    generatedAt: live.generated_at,
    timezone: live.timezone,
  };
}

export function formatDeltaYesterdayPct(today: number | null, yesterday: number | null, available: boolean): string {
  if (!available || today == null || yesterday == null) return "Confronto disponibile da domani";
  const diff = today - yesterday;
  const sign = diff >= 0 ? "+" : "";
  return `vs ieri: ${sign}${fmtPct(diff)}`;
}

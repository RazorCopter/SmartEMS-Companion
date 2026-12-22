import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLiveSocket, retryDelayMs } from "../lib/liveSocket";
import { mergeRemoteForm } from "../lib/mergeForm";
import { buildTodayPlan, describePlant } from "../lib/plantStatus";
import { chartTimeLabel } from "../lib/format";
import { buildLiveChartOption } from "../viewmodels/dashboardViewModel";
import { getChartPalette } from "../theme/themeRegistry";

const base = { controlLabel: "Controllo attivo", reservePct: 20 };

describe("describePlant", () => {
  it("explains the main situations in one sentence", () => {
    const say = (t: object, extra = {}) => describePlant({ ...base, telemetry: { soc: 60, load_w: 600, ...t }, ...extra }).title;
    expect(say({ grid_w: 0, battery_w: -600, pv_w: 0 })).toBe("La batteria alimenta la casa con 0,6 kW");
    expect(say({ grid_w: 10, battery_w: 1500, pv_w: 2200 })).toBe("Il sole copre la casa e carica la batteria con 1,5 kW");
    expect(say({ grid_w: 2100, battery_w: 1500, pv_w: 0 })).toBe("La batteria si carica anche dalla rete, con 1,5 kW");
    expect(say({ grid_w: -900, battery_w: 0, pv_w: 1500 })).toBe("Produzione in eccesso: 0,9 kW ceduti alla rete");
    expect(say({ soc: 20, grid_w: 600, battery_w: 0, pv_w: 0 })).toBe("Batteria alla riserva: la casa usa 0,6 kW dalla rete");
    expect(say({ stale: true, age_s: 120 })).toBe("Dati fermi");
  });

  it("warns when the house buys energy with a charged battery", () => {
    const status = describePlant({
      ...base,
      telemetry: { soc: 75, grid_w: 600, battery_w: 0 },
      strategy: "CHARGE_FIRST",
      blockedDischarge: { since: "", duration_s: 5400, imported_kwh: 0.92 },
    });
    expect(status.tone).toBe("warn");
    expect(status.title).toContain("75%");
    expect(status.detail).toContain("1 h 30 min");
    expect(status.detail).toContain("0,92 kWh");
  });
});

describe("today plan", () => {
  const now = "2026-12-10T12:00:00Z"; // 13:00 in Rome
  const palette = getChartPalette("emerald", "dark");
  const series = [0, 5, 10].map((m) => ({ timestamp: new Date(Date.parse(now) + (m - 10) * 60000).toISOString(), soc: 50, pv_w: 1 }));

  it("uses the deadline set on the ESP32 and draws the required line up to it", () => {
    const plan = buildTodayPlan({ deadline_minute: 14 * 60, soc_target: 90 }, { strategy: "TARGET_SOC", missing_wh: 4000 }, now, "Europe/Rome");
    expect(plan).toMatchObject({ deadlineLabel: "14:00", targetPct: 90, active: true, minutesLeft: 60 });
    const option = buildLiveChartOption(series, "Europe/Rome", palette, plan, true) as any;
    const labels = option.xAxis.data as string[];
    expect(labels[labels.length - 1]).toBe("14:00");
    const line = option.series.find((s: any) => s.name === "SOC richiesto").data;
    expect(line[2]).toBe(50);
    expect(line[labels.indexOf("14:00")]).toBe(90);
    expect(option.series[0].markLine.label.formatter).toBe("Scadenza 14:00");
  });

  it("draws no line without a charge in progress", () => {
    const plan = buildTodayPlan({ deadline_minute: 840 }, { strategy: "SELF_USE" }, now, "Europe/Rome");
    const option = buildLiveChartOption(series, "Europe/Rome", palette, plan, true) as any;
    expect(plan?.active).toBe(false);
    expect(option.xAxis.data).toHaveLength(3);
    expect(option.series.some((s: any) => s.name === "SOC richiesto")).toBe(false);
  });
});

describe("mergeRemoteForm", () => {
  it("follows the device on untouched fields and reports real conflicts", () => {
    const merged = mergeRemoteForm({ a: 1, b: 1, c: 1, d: 1 }, { a: 1, b: 2, c: 2, d: 2 }, { a: 9, b: 1, c: 9, d: 2 });
    expect(merged.form).toEqual({ a: 9, b: 2, c: 2, d: 2 });
    expect(merged.conflicts).toEqual(["c"]);
  });
});

describe("chartTimeLabel", () => {
  it("adds the day when the period is longer than one day", () => {
    expect(chartTimeLabel("2026-12-10T12:00:00Z", "today")).toBe("13:00");
    expect(chartTimeLabel("2026-12-10T12:00:00Z", "7d")).toBe("10/12 13:00");
    expect(chartTimeLabel("2026-12-10T12:00:00Z", "12m")).toBe("10/12/26");
  });
});

describe("openLiveSocket", () => {
  const sockets: any[] = [];
  beforeEach(() => {
    sockets.length = 0;
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", class { close = vi.fn(); constructor() { sockets.push(this); } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reconnects with growing pauses and stops when closed", () => {
    expect([0, 1, 2, 9].map((n) => retryDelayMs(n, 0.5))).toEqual([1000, 2000, 4000, 30000]);
    const close = openLiveSocket("ws://x", vi.fn(), vi.fn());
    sockets[0].onclose({ code: 1006 });
    vi.advanceTimersByTime(1300);
    expect(sockets).toHaveLength(2);
    sockets[1].onclose({ code: 1006 });
    close();
    vi.advanceTimersByTime(60000);
    expect(sockets).toHaveLength(2);
  });

  it("asks for a new login instead of retrying when the session has expired", () => {
    const expired = vi.fn();
    openLiveSocket("ws://x", vi.fn(), expired);
    sockets[0].onclose({ code: 4401 });
    vi.advanceTimersByTime(60000);
    expect(expired).toHaveBeenCalledOnce();
    expect(sockets).toHaveLength(1);
  });
});

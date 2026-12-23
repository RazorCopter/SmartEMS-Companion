import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { WaterHeaterPanel } from "../components/heater/WaterHeaterPanel";
import { configProblem, degrees, describeWaterHeater, type WaterHeaterConfig, type WaterHeaterPayload } from "../lib/waterHeater";
import type { DashboardViewModels } from "../viewmodels/dashboardViewModel";

afterEach(cleanup);

const config: WaterHeaterConfig = {
  mode: "auto", topic: "", on_surplus_w: 1600, off_surplus_w: 1100, soc_on_pct: 95, soc_off_pct: 85, max_import_w: 800,
  on_delay_min: 10, off_delay_min: 5, min_on_min: 15, min_off_min: 10, start_minute: 480, end_minute: 1140, turn_minute: 720, turn_soc_pct: 40, vacation_from: null, vacation_until: null, liters: null,
};
const NOW = Date.parse("2026-06-20T10:00:00Z");

const payload = (detail: object = {}, over: object = {}): WaterHeaterPayload => ({
  status: "online",
  recorded_at: new Date(NOW - 4000).toISOString(),
  detail: {
    mode: "auto", phase: "HEATING", wait_s: null, topic: "zigbee2mqtt/POW-HotWater", candidates: [], switch_on: true, switched_at: null,
    power_w: 1510, voltage_v: 231, current_a: 6.5, meter_at: null, rated_w: 1510, full: false, full_at: null, surplus_w: 2300,
    surplus_avg_w: 2280, share: "SOC", reserved_w: 0, soc: 97, command_failed: false, override: null, today: { kwh: 2, solar_kwh: 1.9, on_s: 4800 }, days: {},
    thresholds: config, ...detail,
  },
  ...over,
});

describe("water heater view", () => {
  it("tells what it does and how much comes from the sun", () => {
    const v = describeWaterHeater(payload(), "Europe/Rome", NOW);
    expect([v.title, v.watts, v.heating, v.solarPct]).toEqual(["Accumulo dal sole", 1510, true, 95]);
  });

  it("in shadow says what it would do, not what it is doing", () => {
    const v = describeWaterHeater(payload({ mode: "shadow", phase: "CONFIRMING", wait_s: 240, switch_on: false, power_w: 0 }), "Europe/Rome", NOW);
    expect(v.title).toBe("Si accenderebbe tra 4 min");
    expect(v.modeLabel).toBe("Solo osservazione");
  });

  it("says when the sun is shared with the battery", () => {
    const plan = describeWaterHeater(payload({ share: "PLAN", reserved_w: 900, soc: 60 }), "Europe/Rome", NOW);
    expect(plan.reason).toMatch(/tolti 900 W per la batteria/);
    expect(describeWaterHeater(payload({ share: "TURN", soc: 60 }), "Europe/Rome", NOW).reason).toMatch(/turno dell'acqua/);
  });

  it("shows the holiday and its end", () => {
    const away = { phase: "VACATION", switch_on: false, power_w: 0, thresholds: { ...config, vacation_from: "2026-07-01", vacation_until: "2026-07-11" } };
    const v = describeWaterHeater(payload(away), "Europe/Rome", NOW);
    expect([v.title, v.reason]).toEqual(["In vacanza", "Non scalda fino al rientro, 11/07."]);
    expect(describeWaterHeater(payload({ ...away, mode: "shadow", switch_on: true }), "Europe/Rome", NOW).tone).toBe("warn");
    expect(configProblem({ ...config, vacation_from: "2026-07-01", vacation_until: "2026-07-01" })).toMatch(/rientro/);
  });

  it("never shows an old or unreachable reading as current", () => {
    const old = describeWaterHeater(payload({}, { recorded_at: new Date(NOW - 120000).toISOString() }), "Europe/Rome", NOW);
    const gone = describeWaterHeater(payload({ phase: "SWITCH_OFFLINE" }, { status: "offline" }), "Europe/Rome", NOW);
    for (const v of [old, gone]) expect([v.on, v.watts, v.volts, v.heating]).toEqual([null, null, null, false]);
    expect(describeWaterHeater(null, "Europe/Rome", NOW).watts).toBeNull();
  });

  it("explains contradictory settings", () => {
    expect(configProblem(config)).toBeNull();
    expect(configProblem({ ...config, off_surplus_w: 1600 })).toMatch(/spegnimento/);
    expect(configProblem({ ...config, soc_off_pct: 99 })).toMatch(/SOC/);
    expect(configProblem({ ...config, end_minute: 480 })).toMatch(/fascia/);
  });

  it("turns energy into degrees only when the tank size is known", () => {
    expect(degrees(2, 80)).toBe(21.5);
    expect(degrees(2, null)).toBeNull();
  });

  it("renders in the dashboards without a switch", () => {
    const vm = { raw: { system: { water_heater: null } }, timezone: "Europe/Rome" } as unknown as DashboardViewModels;
    render(<MemoryRouter><WaterHeaterPanel vm={vm} /></MemoryRouter>);
    expect(screen.getByText("In attesa del collector")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Soglie e comandi" }).getAttribute("href")).toBe("/scaldabagno");
  });
});

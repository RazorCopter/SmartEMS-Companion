import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardThemeSwitcher } from "../components/dashboards/DashboardThemeSwitcher";
import { fmtValue, withUnit } from "../components/dashboards/instruments";
import { buildFlowPaint } from "../components/emerald/flowMotion";
import type { TelemetryLive } from "../components/PowerFlow";
import { buildEnergyFlowModel } from "../components/shared/energyFlowModel";
import { buildDayProfile, daySegments, niceStep, strategyBands } from "../lib/dayProfile";
import { getChartPalette } from "../theme/themeRegistry";
import { sanitizePreferences } from "../theme/themeStorage";
import { DEFAULT_THEME_PREFERENCES } from "../theme/themeTypes";
import { ThemeContext, type ThemeContextValue } from "../theme/useTheme";

afterEach(cleanup);

const point = (hm: string, over: object = {}) => ({
  timestamp: `2026-12-22T${hm}:00Z`,
  pv_w: 100,
  load_w: 300,
  battery_w: -200,
  grid_w: 0,
  soc: 50,
  strategy: "SELF_USE",
  ...over,
});

describe("dashboard theme preference", () => {
  it("keeps the standard dashboard for old or unknown stored values", () => {
    expect(sanitizePreferences({ style: "emerald", color_scheme: "dark" }).dashboard_theme).toBe("current");
    expect(sanitizePreferences({ dashboard_theme: "hologram" }).dashboard_theme).toBe("current");
    expect(sanitizePreferences({ dashboard_theme: "reactor" }).dashboard_theme).toBe("reactor");
  });

  it("offers the three themes and saves the chosen one", () => {
    const updatePreferences = vi.fn();
    const ctx: ThemeContextValue = {
      preferences: DEFAULT_THEME_PREFERENCES,
      effectiveStyle: "emerald",
      resolvedScheme: "dark",
      reducedMotion: false,
      chartPalette: getChartPalette("emerald", "dark"),
      syncing: false,
      updatePreferences,
      toggleColorScheme: () => {},
      resetToDefault: () => {},
    };
    render(<ThemeContext.Provider value={ctx}><DashboardThemeSwitcher /></ThemeContext.Provider>);
    expect(screen.getByRole("button", { name: "Attuale" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Unifilare" }));
    expect(updatePreferences).toHaveBeenCalledWith({ dashboard_theme: "schematic" });
    expect(screen.getAllByRole("button")).toHaveLength(3);
  });
});

describe("flow paint", () => {
  const paint = (t: object) => buildFlowPaint(buildEnergyFlowModel({ quality: {}, ...t } as unknown as TelemetryLive, 20), 20);

  it("colors each branch by where the energy comes from", () => {
    const mixed = paint({ pv_w: 600, load_w: 1900, battery_w: -700, grid_w: 600 });
    expect(mixed.home.sources.map((s) => s.id)).toEqual(["pv", "batt", "grid"]);
    expect(mixed.home.multi).toBe(true);
    expect(mixed.battery.color).toBe("var(--battery-color)");
    expect(mixed.grid.color).toBe("var(--grid-color)");

    const exporting = paint({ pv_w: 2900, load_w: 500, battery_w: 900, grid_w: -1500 });
    expect(exporting.grid.color).toBe("var(--pv-color)");
    expect(exporting.battery.color).toBe("var(--pv-color)");
  });

  it("has no source when data is old", () => {
    const old = paint({ pv_w: 2900, load_w: 500, battery_w: 900, grid_w: -1500, stale: true });
    expect([old.home, old.grid, old.battery].flatMap((p) => p.sources)).toEqual([]);
  });
});

describe("day profile", () => {
  it("places samples on the local clock and never turns a missing reading into zero", () => {
    const [p] = buildDayProfile([point("12:30", { pv_w: null })], "Europe/Rome");
    expect(p.hour).toBe(13.5);
    expect(p.pv).toBeNull();
    expect(fmtValue(p.pv)).toBe("N/D");
    expect(withUnit(-0.4, "W")).toBe("0 W");
    expect(withUnit(-838, "W", 0, true)).toBe("−838 W");
  });

  it("breaks traces and strategy bands where data is missing", () => {
    const day = buildDayProfile(
      [point("08:00"), point("08:05"), point("08:10", { load_w: null }), point("08:15"), point("10:00", { strategy: "CHARGE_FIRST" })],
      "Europe/Rome",
    );
    expect(daySegments(day, "load", 5 / 60).map((s) => s.length)).toEqual([2, 1, 1]);
    expect(strategyBands(day, 5 / 60).map((b) => b.strategy)).toEqual(["SELF_USE", "CHARGE_FIRST"]);
  });

  it("picks round scale steps", () => {
    expect([400, 1900, 4000, 6500].map(niceStep)).toEqual([200, 500, 2000, 2000]);
  });
});

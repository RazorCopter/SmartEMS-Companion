import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StrategyTimeline } from "../components/StrategyTimeline";
import { clusterEvents, fmtDuration, mergeStrategyIntervals, placeCards, timeTicks, zoomView, type View } from "../lib/strategyTimeline";

afterEach(cleanup);

const T = (iso: string) => Date.parse(iso);
const bounds: View = [T("2026-12-18T16:28:00Z"), T("2026-12-25T16:28:00Z")];
const iv = (id: string, strategy: string, started_at: string, ended_at: string) =>
  ({ id, strategy, started_at, ended_at, duration_s: (T(ended_at) - T(started_at)) / 1000, decision_count: 10 });
const phases = mergeStrategyIntervals([
  iv("1", "CHARGE_FIRST", "2026-12-18T16:28:00Z", "2026-12-22T19:01:13Z"),
  iv("2", "SAFE_MODE", "2026-12-22T19:01:18Z", "2026-12-22T19:01:29Z"),
  iv("3", "SAFE_MODE", "2026-12-22T19:01:25Z", "2026-12-22T19:01:34Z"),
  iv("4", "CHARGE_FIRST", "2026-12-22T19:01:35Z", "2026-12-25T00:39:05Z"),
  iv("5", "SELF_USE", "2026-12-25T00:39:06Z", "2026-12-25T16:28:00Z"),
]);
const colors = Object.fromEntries(["CHARGE_FIRST", "SAFE_MODE", "SELF_USE", "NATIVE_INVERTER"]
  .map((s) => [s, { bg: "#000", fg: "#fff", ring: "#0ff" }]));

describe("strategy timeline scale", () => {
  it("keeps the instant under the pointer still and stays in the period", () => {
    const v = zoomView(bounds, bounds, 0.1, 0.25);
    expect(v[0] + (v[1] - v[0]) * 0.25).toBeCloseTo(bounds[0] + (bounds[1] - bounds[0]) * 0.25, -1);
    expect(zoomView(v, bounds, 1e6, 0.5)).toEqual(bounds);
    const closest = zoomView(bounds, bounds, 1e-9, 1);
    expect(closest[1] - closest[0]).toBe(10_000);
    expect(closest[1]).toBe(bounds[1]);
  });

  it("gives a card to a phase of seconds without overlapping its neighbours", () => {
    const spans = phases.map((p) => ({ from: T(p.started_at), to: T(p.ended_at), priority: T(p.ended_at) - T(p.started_at) }));
    const { cards, hidden } = placeCards(spans, bounds, 1500, 208);
    expect(hidden).toEqual([]);
    for (const a of cards) for (const b of cards) {
      if (a !== b && a.lane === b.lane) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(208);
      expect(a.stem).toBeGreaterThanOrEqual(a.x);
      expect(a.stem).toBeLessThanOrEqual(a.x + 208);
    }
  });

  it("reports the phases without room", () => {
    const crowd = Array.from({ length: 6 }, (_, i) => ({ from: bounds[0] + i * 1000, to: bounds[0] + i * 1000 + 900, priority: 0 }));
    const { cards, hidden } = placeCards(crowd, bounds, 1000, 208);
    expect([cards.length, hidden.length]).toEqual([2, 4]);
  });

  it("splits close events when zoomed in", () => {
    const events = [0, 20_000].map((d, i) => ({ id: String(i), ms: T("2026-12-22T19:01:00Z") + d, title: "x" }));
    expect(clusterEvents(events, bounds, 1000)).toHaveLength(1);
    expect(clusterEvents(events, [events[0].ms - 5000, events[1].ms + 5000], 1000)).toHaveLength(2);
  });

  it("puts day ticks on Italian midnight, also across the DST change", () => {
    const ticks = timeTicks([T("2026-10-23T12:00:00Z"), T("2026-10-27T12:00:00Z")], 500);
    expect(ticks.map((t) => new Date(t.ms).toISOString())).toEqual([
      "2026-10-23T22:00:00.000Z", "2026-10-24T22:00:00.000Z", "2026-10-25T23:00:00.000Z", "2026-10-26T23:00:00.000Z",
    ]);
    expect([fmtDuration(16_000), fmtDuration(90_000), fmtDuration(3_600_000)]).toEqual(["16 s", "1m 30s", "1h"]);
  });
});

describe("StrategyTimeline", () => {
  const segment = (name: RegExp) => screen.getByRole("button", { name });

  it("draws each phase as wide as it lasted, and zooms with the wheel", () => {
    render(<StrategyTimeline phases={phases} bounds={bounds} events={[]} colors={colors} onZoom={vi.fn()} />);
    const safe = () => parseFloat(segment(/^Ingrandisci Safe Mode, 16 s/).style.width);
    expect(safe()).toBeLessThan(0.01);
    const plot = screen.getByRole("group");
    expect(fireEvent.wheel(plot, { deltaY: 100 })).toBe(true); // whole period: the page scrolls
    expect(fireEvent.wheel(plot, { deltaY: -100 })).toBe(false);
    expect(screen.getByText("Tutto il periodo")).toBeTruthy();
    fireEvent.click(screen.getByText("Tutto il periodo"));
    fireEvent.click(segment(/^Ingrandisci Safe Mode, 16 s/));
    expect(safe()).toBeGreaterThan(40);
  });

  it("applies a phase to the page from its card", () => {
    const onZoom = vi.fn();
    render(<StrategyTimeline phases={phases} bounds={bounds} events={[]} colors={colors} onZoom={onZoom} />);
    fireEvent.click(screen.getByText("Safe Mode"));
    expect(onZoom).toHaveBeenCalledWith([T("2026-12-22T19:01:18Z"), T("2026-12-22T19:01:34Z")]);
  });
});

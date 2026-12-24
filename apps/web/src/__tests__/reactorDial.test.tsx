import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReactorDial } from "../components/dashboards/ReactorDial";
import type { TelemetryLive } from "../components/PowerFlow";
import { buildEnergyFlowModel } from "../components/shared/energyFlowModel";
import type { DayPoint } from "../lib/dayProfile";

afterEach(cleanup);

const telemetry = { pv_w: 900, load_w: 600, battery_w: 300, grid_w: 0, soc: 55, quality: {} } as unknown as TelemetryLive;
const points: DayPoint[] = [8, 8.1, 8.2].map((hour) => ({ hour, pv: 900, load: 600, battery: 300, grid: 0, soc: 55, strategy: "SELF_USE" }));

describe("reactor dial opening", () => {
  it("keeps a single beam when readings arrive while the day is being drawn", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const dial = (n: number) => (
      <ReactorDial telemetry={telemetry} flow={buildEnergyFlowModel(telemetry, 20)} points={points} nowHour={9} plan={null} reservePct={20} replay={0} live readingAt={String(n)} />
    );
    const { container, rerender } = render(dial(0));
    for (let n = 1; n < 6; n++) rerender(dial(n));
    expect(container.querySelectorAll(".dx-sweep")).toHaveLength(1);
    expect(container.querySelectorAll(".em-pulse-hub")).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

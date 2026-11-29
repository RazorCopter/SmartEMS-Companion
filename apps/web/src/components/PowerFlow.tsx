import { EmeraldEnergyMonitor } from "./emerald/EmeraldEnergyMonitor";

export interface TelemetryLive {
  age_s?: number | null;
  stale?: boolean;
  fault?: boolean | null;
  soc?: number | null;
  battery_w?: number | null;
  battery_v?: number | null;
  battery_a?: number | null;
  pv_w?: number | null;
  pv1_w?: number | null;
  pv1_v?: number | null;
  pv1_a?: number | null;
  pv2_w?: number | null;
  pv2_v?: number | null;
  pv2_a?: number | null;
  grid_w?: number | null;
  grid_v?: number | null;
  hz?: number | null;
  load_w?: number | null;
  temp_c?: number | null;
  reads?: number | null;
  errors?: number | null;
  quality?: Record<string, { age_ms?: number | null; source?: string; state?: string }>;
}

interface Props {
  telemetry: TelemetryLive | null;
  safetyMinW?: number | null;
  safetyMaxW?: number | null;
  selfConsumptionPct?: number | null;
  deadbandW?: number;
}

export function PowerFlow(props: Props) {
  return <EmeraldEnergyMonitor {...props} />;
}

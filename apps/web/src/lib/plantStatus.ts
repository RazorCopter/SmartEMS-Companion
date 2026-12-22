import { fmtAge, fmtDurationCompact } from "./format";

export type PlantTone = "ok" | "info" | "warn" | "err";

export interface PlantStatus {
  tone: PlantTone;
  title: string;
  detail: string;
}

export interface BlockedDischarge {
  since: string;
  duration_s: number;
  imported_kwh: number;
}

export interface PlantStatusInput {
  telemetry: { soc?: number | null; pv_w?: number | null; load_w?: number | null; grid_w?: number | null; battery_w?: number | null; stale?: boolean; fault?: boolean; age_s?: number | null } | null;
  strategy?: string | null;
  reservePct?: number | null;
  controlLabel: string;
  blockedDischarge?: BlockedDischarge | null;
}

const MOVING_W = 50;

function kw(w: number): string {
  return `${(Math.abs(w) / 1000).toLocaleString("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} kW`;
}

/** One sentence that says what the plant is doing now, and whether something needs attention. */
export function describePlant({ telemetry: t, strategy, reservePct, controlLabel, blockedDischarge }: PlantStatusInput): PlantStatus {
  if (!t) return { tone: "warn", title: "In attesa dei dati dell'impianto", detail: "Nessuna misura ricevuta finora." };
  if (t.stale) {
    return { tone: "warn", title: "Dati fermi", detail: `Ultima misura ${fmtAge(t.age_s)}: i valori qui sotto non sono attuali.` };
  }
  if (t.fault) return { tone: "err", title: "L'inverter segnala un guasto", detail: "Controlla il display dell'inverter e la pagina Decisioni." };

  const { soc, pv_w: pv, load_w: load, grid_w: grid, battery_w: battery } = t;
  if (blockedDischarge) {
    const cause =
      strategy === "CHARGE_FIRST" || strategy === "TARGET_SOC"
        ? "La strategia attuale tiene ferma la batteria per caricarla."
        : "La batteria non si sta scaricando.";
    return {
      tone: "warn",
      title: `Stai comprando energia con la batteria al ${soc != null ? Math.round(soc) : "?"}%`,
      detail: `${cause} Succede da ${fmtDurationCompact(blockedDischarge.duration_s)}: ${blockedDischarge.imported_kwh.toLocaleString("it-IT", { maximumFractionDigits: 2 })} kWh presi dalla rete.`,
    };
  }

  if (grid == null || battery == null) {
    return { tone: "info", title: "Misure incomplete", detail: "Mancano i dati di rete o batteria." };
  }

  const atReserve = soc != null && reservePct != null && soc <= reservePct + 1;
  let title: string;
  if (battery > MOVING_W && grid > MOVING_W && (pv ?? 0) < battery) title = `La batteria si carica anche dalla rete, con ${kw(battery)}`;
  else if (battery > MOVING_W) title = `Il sole copre la casa e carica la batteria con ${kw(battery)}`;
  else if (battery < -MOVING_W && grid > MOVING_W) title = `Batteria e rete alimentano la casa: ${kw(battery)} e ${kw(grid)}`;
  else if (battery < -MOVING_W) title = `La batteria alimenta la casa con ${kw(battery)}`;
  else if (grid > MOVING_W) title = atReserve ? `Batteria alla riserva: la casa usa ${kw(grid)} dalla rete` : `La casa usa ${kw(grid)} dalla rete`;
  else if (grid < -MOVING_W) title = `Produzione in eccesso: ${kw(grid)} ceduti alla rete`;
  else title = "Casa in equilibrio: quasi nulla dalla rete";

  const parts = [controlLabel];
  if (load != null) parts.push(`casa ${kw(load)}`);
  if (battery > MOVING_W && grid < -MOVING_W) parts.push(`${kw(grid)} ceduti alla rete`);
  return { tone: atReserve && grid > MOVING_W ? "info" : "ok", title, detail: parts.join(" · ") };
}

export interface TodayPlan {
  deadlineMinute: number;
  deadlineLabel: string;
  targetPct: number;
  /** True while the EMS is charging towards the target and the deadline is still ahead. */
  active: boolean;
  minutesLeft: number;
  missingWh: number | null;
  averageW: number | null;
  surplusWh: number | null;
  unreachable: boolean;
}

export function localMinuteOfDay(iso: string, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

export function buildTodayPlan(
  policy: { deadline_minute?: number; soc_target?: number } | null | undefined,
  decision: any,
  nowIso: string,
  timezone: string,
): TodayPlan | null {
  if (typeof policy?.deadline_minute !== "number") return null;
  const minute = policy.deadline_minute;
  const minutesLeft = minute - localMinuteOfDay(nowIso, timezone);
  const charging = decision?.strategy === "CHARGE_FIRST" || decision?.strategy === "TARGET_SOC";
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    deadlineMinute: minute,
    deadlineLabel: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
    targetPct: decision?.strategy === "CHARGE_FIRST" ? 100 : policy.soc_target ?? 100,
    active: charging && minutesLeft > 0,
    minutesLeft,
    missingWh: num(decision?.missing_wh),
    averageW: num(decision?.average_w),
    surplusWh: num(decision?.expected_surplus_wh),
    unreachable: decision?.unreachable === true,
  };
}

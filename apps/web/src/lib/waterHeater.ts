import type { DashboardViewModels } from "../viewmodels/dashboardViewModel";
import { fmtDurationCompact } from "./format";

export interface WaterHeaterThresholds {
  on_surplus_w: number;
  off_surplus_w: number;
  soc_on_pct: number;
  soc_off_pct: number;
  max_import_w: number;
  on_delay_min: number;
  off_delay_min: number;
  min_on_min: number;
  min_off_min: number;
  start_minute: number;
  end_minute: number;
  /** Null = the battery always goes first. */
  turn_minute: number | null;
  turn_soc_pct: number;
  /** Days as YYYY-MM-DD: first day away and day of return. */
  vacation_from: string | null;
  vacation_until: string | null;
  liters: number | null;
}

export interface WaterHeaterConfig extends WaterHeaterThresholds {
  mode: "shadow" | "auto";
  topic: string;
}

export interface WaterHeaterDay {
  kwh: number;
  solar_kwh: number;
  on_s: number;
}

export interface WaterHeaterDetail {
  mode: "shadow" | "auto";
  phase: string;
  wait_s: number | null;
  topic: string | null;
  candidates: string[];
  switch_on: boolean | null;
  switched_at: string | null;
  power_w: number | null;
  voltage_v: number | null;
  current_a: number | null;
  meter_at: string | null;
  rated_w: number | null;
  full: boolean;
  full_at: string | null;
  surplus_w: number | null;
  surplus_avg_w: number | null;
  /** Why the heater may use the surplus: battery charged, water's turn, or what the battery leaves. */
  share: "SOC" | "TURN" | "PLAN" | null;
  /** Part of the surplus kept for the battery. */
  reserved_w: number;
  soc: number | null;
  command_failed: boolean;
  override: { on: boolean; until: string } | null;
  today: Partial<WaterHeaterDay>;
  days: Record<string, WaterHeaterDay>;
  thresholds: WaterHeaterThresholds;
}

export interface WaterHeaterPayload {
  status: string;
  recorded_at: string | null;
  detail: WaterHeaterDetail;
}

export type HeaterTone = "ok" | "warn" | "err" | "info" | "shadow" | "neutral";

export interface WaterHeaterView {
  detail: WaterHeaterDetail | null;
  /** False when the collector is not updating or the switch does not answer: no reading is current. */
  reachable: boolean;
  on: boolean | null;
  /** Actually drawing power, not just switched on. */
  heating: boolean;
  watts: number | null;
  volts: number | null;
  amps: number | null;
  modeLabel: string;
  modeTone: HeaterTone;
  title: string;
  reason: string;
  tone: HeaterTone;
  todayKwh: number | null;
  solarPct: number | null;
}

const MAX_AGE_MS = 60_000;
const HEATING_W = 50;

export const w = (v: number) => `${new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 }).format(v).replace("-", "−")} W`;

export const minuteLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const dayLabel = (iso: string) => iso.split("-").reverse().slice(0, 2).join("/");

export function solarPct(day: Partial<WaterHeaterDay> | undefined): number | null {
  return day?.kwh && day.kwh >= 0.01 ? Math.min(100, ((day.solar_kwh ?? 0) / day.kwh) * 100) : null;
}

/** Degrees gained by the whole tank for that energy, losses left out. */
export function degrees(kwh: number | null, liters: number | null | undefined): number | null {
  return kwh != null && liters ? (kwh * 860) / liters : null;
}

function describe(d: WaterHeaterDetail, timezone: string): { title: string; reason: string; tone: HeaterTone } {
  const t = d.thresholds;
  const auto = d.mode === "auto";
  const wait = d.wait_s != null ? fmtDurationCompact(d.wait_s) : "";
  const clock = (iso: string) => new Date(iso).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: timezone });
  if (d.command_failed) {
    return { title: "Comando non eseguito", reason: "L'interruttore non conferma il comando: nuovo tentativo ogni 5 minuti.", tone: "err" };
  }
  if (d.override) {
    return {
      title: d.override.on ? "Acceso a mano" : "Spento a mano",
      reason: `Comando manuale fino alle ${clock(d.override.until)}.`,
      tone: "info",
    };
  }
  // In shadow the sentence says what the rules would do; the switch is left to someone else.
  const say = (title: string, shadowTitle: string, reason: string, tone: HeaterTone) => ({ title: auto ? title : shadowTitle, reason, tone });
  const kept = d.share === "PLAN" && d.reserved_w > 0 ? `, tolti ${w(d.reserved_w)} per la batteria` : "";
  switch (d.phase) {
    case "HEATING":
      return d.full
        ? { title: "Acqua calda", reason: "Il termostato ha staccato: l'interruttore resta chiuso finché c'è sole.", tone: "ok" }
        : say("Accumulo dal sole", "Resterebbe acceso", d.share === "TURN" ? "È il turno dell'acqua: la batteria recupera dopo." : `Il sole disponibile resta sopra ${w(t.off_surplus_w)}${kept}.`, "ok");
    case "FADING":
      return say(`Spegnimento tra ${wait}`, `Si spegnerebbe tra ${wait}`, `Il sole disponibile è sceso sotto ${w(t.off_surplus_w)}.`, "warn");
    case "CONFIRMING":
      return say(`Accensione tra ${wait}`, `Si accenderebbe tra ${wait}`, `Sole sufficiente: attendo che sia stabile sopra ${w(t.on_surplus_w)}.`, "info");
    case "SURPLUS_FOUND":
      return say("Accensione in corso", "Si accenderebbe adesso", `Il sole disponibile è stabile sopra ${w(t.on_surplus_w)}.`, "ok");
    case "SURPLUS_LOST":
      return say("Spegnimento in corso", "Si spegnerebbe adesso", `Il sole disponibile è sotto ${w(t.off_surplus_w)}.`, "warn");
    case "GRID_IMPORT":
      return say("Spegnimento in corso", "Si spegnerebbe adesso", `Prelievo dalla rete oltre ${w(t.max_import_w)}.`, "warn");
    case "BATTERY_FIRST":
      return d.switch_on
        ? say("Spegnimento in corso", "Si spegnerebbe adesso", `Batteria sotto il ${t.soc_off_pct}% e nessuna quota per l'acqua: ha la precedenza.`, "warn")
        : { title: "Prima la batteria", reason: `Si parte al ${t.soc_on_pct}% di carica${t.turn_minute != null ? `, o dalle ${minuteLabel(t.turn_minute)} se l'EMS è in Target SOC` : ""}.`, tone: "neutral" };
    case "WAITING_SURPLUS":
      return { title: "In attesa di sole", reason: `Servono ${w(t.on_surplus_w)} dopo la casa${kept}.`, tone: "neutral" };
    case "OUTSIDE_WINDOW":
      return { title: "Fuori orario", reason: `Lavora dalle ${minuteLabel(t.start_minute)} alle ${minuteLabel(t.end_minute)}.`, tone: "neutral" };
    case "VACATION":
      return {
        title: auto || !d.switch_on ? "In vacanza" : "In vacanza, ma l'interruttore è chiuso",
        reason: t.vacation_until ? `Non scalda fino al rientro, ${dayLabel(t.vacation_until)}.` : "Non scalda finché non spegni la modalità vacanza.",
        tone: auto || !d.switch_on ? "info" : "warn",
      };
    case "MANUAL_END":
      return { title: "Spegnimento in corso", reason: "L'accensione manuale è finita.", tone: "info" };
    case "NO_DATA":
      return { title: "Misure impianto assenti", reason: "Senza telemetria non accendo; se è acceso, spengo dopo 3 minuti.", tone: "warn" };
    case "NO_SWITCH":
      return { title: "Interruttore da collegare", reason: "Non lo trovo in Zigbee2MQTT: indicalo nelle soglie.", tone: "warn" };
    default:
      return { title: "Interruttore non raggiungibile", reason: "Non arriva il suo stato via MQTT.", tone: "err" };
  }
}

export function describeWaterHeater(payload: WaterHeaterPayload | null | undefined, timezone: string, now = Date.now()): WaterHeaterView {
  const d = payload?.detail?.thresholds ? payload.detail : null;
  const fresh = Boolean(d && payload?.recorded_at && now - Date.parse(payload.recorded_at) <= MAX_AGE_MS);
  const reachable = fresh && payload?.status !== "offline" && d?.switch_on != null;
  const on = reachable ? d!.switch_on : null;
  const watts = reachable ? (on ? d!.power_w : 0) : null;
  const text = !d
    ? { title: "In attesa del collector", reason: "Lo stato arriva pochi secondi dopo l'avvio.", tone: "neutral" as const }
    : !fresh
    ? { title: "Dati non aggiornati", reason: "Il collector non sta aggiornando lo stato dello scaldabagno.", tone: "warn" as const }
    : describe(d, timezone);
  return {
    detail: d,
    reachable,
    on,
    heating: watts != null && watts >= HEATING_W,
    watts,
    volts: reachable ? d!.voltage_v : null,
    amps: reachable ? (on ? d!.current_a : 0) : null,
    modeLabel: !d ? "N/D" : d.mode === "auto" ? "Automatico" : "Solo osservazione",
    modeTone: !d ? "neutral" : d.mode === "auto" ? "ok" : "shadow",
    ...text,
    todayKwh: d?.today?.kwh ?? null,
    solarPct: solarPct(d?.today),
  };
}

export function heaterOf(vm: DashboardViewModels): WaterHeaterView {
  const system = vm.raw.system as { water_heater?: WaterHeaterPayload | null } | undefined;
  return describeWaterHeater(system?.water_heater, vm.timezone);
}

/** First contradiction in the settings, or null. Mirrors the checks of the API. */
export function configProblem(c: WaterHeaterConfig): string | null {
  if (c.off_surplus_w >= c.on_surplus_w) return "La soglia di spegnimento deve essere più bassa di quella di accensione.";
  if (c.soc_off_pct > c.soc_on_pct) return "Il SOC di spegnimento non può superare quello di accensione.";
  if (c.end_minute <= c.start_minute) return "La fascia oraria deve finire dopo l'inizio.";
  if (c.vacation_until && (!c.vacation_from || c.vacation_until <= c.vacation_from)) return "Il rientro deve essere dopo l'inizio della vacanza.";
  return null;
}

export type EspTone = "ok" | "warn" | "shadow" | "neutral";

/** The only names for who is driving the inverter: every page uses these. */
export const CONTROL_LABELS = {
  simulation: "Simulazione",
  active: "Controllo attivo",
  native: "Delegato all'inverter",
  hold: "Sospeso per sicurezza",
  unknown: "Stato sconosciuto",
} as const;

export interface EspControlStatus {
  modeLabel: string;
  modeTone: EspTone;
  realControlValue: "Abilitato" | "Disabilitato" | "Sospeso (Failsafe)" | "N/D";
  realControlTone: EspTone;
  pillTone: "ok" | "warn" | "shadow" | "info";
}

export function espControlStatus(snapshot?: {
  recorded_at: string | null;
  detail: Record<string, unknown>;
}): EspControlStatus {
  const detail = snapshot?.detail;
  const timestamp = detail?.timestamp ?? snapshot?.recorded_at;
  const ageMs = typeof timestamp === "string" ? Date.now() - Date.parse(timestamp) : NaN;
  if (!Number.isFinite(ageMs) || ageMs < -5000 || ageMs > 30000) {
    return {
      modeLabel: CONTROL_LABELS.unknown,
      modeTone: "neutral",
      realControlValue: "N/D",
      realControlTone: "neutral",
      pillTone: "info",
    };
  }
  if (detail?.runtime_state === "LIVE_FAILSAFE_HOLD") {
    return {
      modeLabel: CONTROL_LABELS.hold,
      modeTone: "warn",
      realControlValue: "Sospeso (Failsafe)",
      realControlTone: "warn",
      pillTone: "warn",
    };
  }
  if (detail?.operating_mode === "SHADOW") {
    return {
      modeLabel: CONTROL_LABELS.simulation,
      modeTone: "warn",
      realControlValue: "Disabilitato",
      realControlTone: "warn",
      pillTone: "warn",
    };
  }
  if (detail?.operating_mode !== "LIVE") {
    return {
      modeLabel: CONTROL_LABELS.unknown,
      modeTone: "neutral",
      realControlValue: "N/D",
      realControlTone: "neutral",
      pillTone: "info",
    };
  }
  const nativeDelegated = detail.live_delegated_native === true;
  const modeLabel = nativeDelegated ? CONTROL_LABELS.native : CONTROL_LABELS.active;
  const liveTone = nativeDelegated ? "shadow" : "ok";
  return {
    modeLabel,
    modeTone: liveTone,
    realControlValue: "Abilitato",
    realControlTone: liveTone,
    pillTone: liveTone,
  };
}

export function espModeLabel(snapshot?: { recorded_at: string | null; detail: Record<string, unknown> }): string {
  return espControlStatus(snapshot).modeLabel;
}

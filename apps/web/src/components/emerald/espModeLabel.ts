export type EspTone = "ok" | "warn" | "shadow" | "neutral";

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
      modeLabel: "ESP · stato sconosciuto",
      modeTone: "neutral",
      realControlValue: "N/D",
      realControlTone: "neutral",
      pillTone: "info",
    };
  }
  if (detail?.runtime_state === "LIVE_FAILSAFE_HOLD") {
    return {
      modeLabel: "ESP · LIVE · Failsafe Hold",
      modeTone: "warn",
      realControlValue: "Sospeso (Failsafe)",
      realControlTone: "warn",
      pillTone: "warn",
    };
  }
  if (detail?.operating_mode === "SHADOW") {
    return {
      modeLabel: "ESP · SHADOW",
      modeTone: "warn",
      realControlValue: "Disabilitato",
      realControlTone: "warn",
      pillTone: "warn",
    };
  }
  if (detail?.operating_mode !== "LIVE") {
    return {
      modeLabel: "ESP · stato sconosciuto",
      modeTone: "neutral",
      realControlValue: "N/D",
      realControlTone: "neutral",
      pillTone: "info",
    };
  }
  const nativeDelegated = detail.live_delegated_native === true;
  const modeLabel = nativeDelegated
    ? "ESP · LIVE · Self-Use nativo"
    : detail.live_trainer === true
      ? "ESP · LIVE · Trainer"
      : "ESP · LIVE · ExtEMS";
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

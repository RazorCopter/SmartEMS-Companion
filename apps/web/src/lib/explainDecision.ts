import type { DecisionViewModel } from "../viewmodels/dashboardViewModel";

export interface ControlContext {
  operatingMode?: string | null;
  runtimeState?: string | null;
  delegatedNative?: boolean;
}

/** One plain sentence on what the EMS is doing with the battery, shared by every dashboard theme. */
export function explainDecision(
  decision: DecisionViewModel,
  { operatingMode, runtimeState, delegatedNative }: ControlContext,
): string {
  const strat = decision.effectiveStrategyLabel;
  const seasonTag = decision.fogActive ? "Protezione nebbia" : decision.tone === "safety" ? "Limite Safety attivo" : null;
  if (runtimeState === "LIVE_FAILSAFE_HOLD") {
    return "Controllo sospeso: riprende da solo dopo 45 secondi di dati regolari.";
  }
  if (operatingMode !== "LIVE" && operatingMode !== "SHADOW") {
    return "Stato ESP non disponibile. La modalità di controllo non è confermata.";
  }
  if (operatingMode === "LIVE" && delegatedNative) {
    return `${strat}: casa e batteria sono gestite dall'inverter.`;
  }
  if (decision.holdSeconds != null) {
    return "Verifica carica completa · " + Math.floor(decision.holdSeconds / 60) + " min " + decision.holdSeconds % 60 + " s consecutivi rimanenti";
  }
  if (decision.noSurplus && strat.includes("Charge First")) {
    return "In attesa di surplus FV · Scarica bloccata";
  }
  if (strat.includes("Charge First")) {
    return `${seasonTag ? `${seasonTag} · ` : ""}Priorità alla ricarica batteria e blocco scarica fino al 100%.`;
  }
  if (strat.includes("Target SOC")) {
    return "Ricarica modulata in base al tempo residuo e alla potenza disponibile.";
  }
  if (operatingMode === "LIVE") {
    return `${strat}: l'ESP32 comanda la batteria.`;
  }
  return "Simulazione: l'ESP32 calcola le decisioni ma non comanda l'inverter.";
}

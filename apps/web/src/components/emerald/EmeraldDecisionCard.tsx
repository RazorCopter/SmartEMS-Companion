import { Link } from "react-router-dom";
import { ArrowRight, CloudFog, Home, ShieldAlert, ShieldCheck, Sun, Thermometer } from "lucide-react";
import { fmtTime, fmtWatts } from "../../lib/format";
import type { DecisionViewModel } from "../../viewmodels/dashboardViewModel";
import { HelpTip } from "../HelpTip";
import { EmeraldStatusPill } from "./EmeraldChrome";
import { EmsCoreBadgeSvg } from "./EmsCoreBadgeSvg";
import { CONTROL_LABELS } from "./espModeLabel";

interface Props {
  decision: DecisionViewModel;
  cooldownSeconds?: number | null;
  batteryW?: number | null;
  gridW?: number | null;
  operatingMode?: string | null;
  runtimeState?: string | null;
  delegatedNative?: boolean;
}

export function EmeraldDecisionCard({
  decision,
  batteryW,
  gridW,
  operatingMode,
  runtimeState,
  delegatedNative,
  cooldownSeconds,
}: Props) {
  const applied = operatingMode === "LIVE" && !delegatedNative && runtimeState === "LIVE_ACTIVE"
    ? decision.appliedW : null;
  const source = decision.fogSource === "HA" ? "Home Assistant"
    : decision.fogSource === "LOCAL_LOW_VISIBILITY" ? "stazione e visibilità ridotta"
    : decision.fogSource === "LOCAL" ? "stazione locale"
    : decision.fogSource === "HYSTERESIS" ? "in attesa di schiarita" : null;
  const limitsText =
    decision.safetyMinW != null && decision.safetyMaxW != null
      ? `${Math.round(decision.safetyMinW)} / ${Math.round(decision.safetyMaxW)} W`
      : "N/D";

  const setpointToneClass =
    decision.tone === "safety"
      ? "em-setpoint-safety"
      : decision.tone === "warn"
      ? "em-setpoint-warn"
      : "em-setpoint-normal";

  const ha = decision.haInputs;
  const hasHa = Boolean(
    ha &&
      (ha.forecastTodayKwh != null ||
        ha.forecastTomorrowKwh != null ||
        ha.fog != null ||
        ha.tempC != null ||
        ha.radiationWm2 != null),
  );

  return (
    <article className="em-card em-decision-card" aria-label="Decisione EMS corrente">
      <div className="em-card-head">
        <div className="em-dec-head-left">
          <EmsCoreBadgeSvg />
          <div>
            <h2 className="em-card-title">Decisione EMS</h2>
            <p className="em-card-sub">Strategia e limiti di potenza</p>
          </div>
        </div>
        {runtimeState === "LIVE_FAILSAFE_HOLD" ? (
          <EmeraldStatusPill tone="warn" label={CONTROL_LABELS.hold} />
        ) : operatingMode === "LIVE" && delegatedNative ? (
          <EmeraldStatusPill tone="ok" label={CONTROL_LABELS.native} />
        ) : operatingMode === "LIVE" ? (
          <EmeraldStatusPill tone="ok" label={CONTROL_LABELS.active} />
        ) : operatingMode === "SHADOW" ? (
          <EmeraldStatusPill tone="shadow" label={CONTROL_LABELS.simulation} />
        ) : (
          <EmeraldStatusPill tone="neutral" label={CONTROL_LABELS.unknown} />
        )}
      </div>

      {/* Primary Hero Block: Strategia attiva + Setpoint simulato */}
      <div className="em-dec-hero">
        <div className="em-dec-strategy-block">
          <div className="em-dec-kicker label-with-tip">
            Strategia attiva
            <HelpTip
              id="tip-em-strat"
              title="Strategia attiva"
              text="Modalità effettiva applicata dal controllore EMS locale. Se diversa da quella salvata di base, è il modello predittivo che sta proteggendo o caricando la batteria."
              align="left"
            />
          </div>
          <div className="em-dec-strategy-val">{decision.effectiveStrategyLabel}</div>
          {decision.configuredStrategyLabel !== decision.effectiveStrategyLabel && (
            <div className="em-dec-strategy-base">Base: {decision.configuredStrategyLabel}</div>
          )}
        </div>

        <div className={`em-dec-setpoint-block ${setpointToneClass}`}>
          <div className="em-dec-kicker label-with-tip">
            {applied != null ? "Setpoint confermato" : "Setpoint simulato"}
            <HelpTip
              id="tip-em-sim"
              title={applied != null ? "Comando confermato dall’ESP" : "Setpoint simulato"}
              text="Potenza target finale calcolata dopo deadband (±20 W) e rampa graduale. In LIVE può differire leggermente dal valore confermato dall'ESP."
              align="right"
            />
          </div>
          <div className="em-dec-setpoint-val mono">{fmtWatts(applied ?? decision.simulatedW ?? null, "W")}</div>
        </div>
      </div>

      {/* Explainability summary in plain Italian */}
      {(() => {
        const strat = decision.effectiveStrategyLabel;
        const seasonTag = decision.fogActive ? "Protezione nebbia" : decision.tone === "safety" ? "Limite Safety attivo" : null;
        let explain = "";
        if (runtimeState === "LIVE_FAILSAFE_HOLD") {
          explain = "Controllo sospeso: riprende da solo dopo 45 secondi di dati regolari.";
        } else if (operatingMode !== "LIVE" && operatingMode !== "SHADOW") {
          explain = "Stato ESP non disponibile. La modalità di controllo non è confermata.";
        } else if (operatingMode === "LIVE" && delegatedNative) {
          explain = `${strat}: casa e batteria sono gestite dall'inverter.`;
        } else if (decision.holdSeconds != null) {
          explain = "Verifica carica completa · " + Math.floor(decision.holdSeconds / 60) + " min " + decision.holdSeconds % 60 + " s consecutivi rimanenti";
        } else if (decision.noSurplus && strat.includes("Charge First")) {
          explain = "In attesa di surplus FV · Scarica bloccata";
        } else if (strat.includes("Charge First")) {
          explain = `${seasonTag ? `${seasonTag} · ` : ""}Priorità alla ricarica batteria e blocco scarica fino al 100%.`;
        } else if (strat.includes("Target SOC")) {
          explain = "Ricarica modulata in base al tempo residuo e alla potenza disponibile.";
        } else if (operatingMode === "LIVE") {
          explain = `${strat}: l'ESP32 comanda la batteria.`;
        } else {
          explain = "Simulazione: l'ESP32 calcola le decisioni ma non comanda l'inverter.";
        }
        return (
          <div className="em-dec-explain">
            <ShieldCheck size={14} style={{ color: "var(--accent-teal)", flexShrink: 0 }} aria-hidden="true" />
            <span>{decision.season && <strong>{decision.season} · </strong>}{explain}
              {decision.fogActive != null && <small style={{ display: "block", marginTop: 4 }}>
                Protezione nebbia ESP {decision.fogActive ? "attiva" : "inattiva"}
                {decision.fogActive && source ? " · " + source : ""}
                {decision.surplusWh != null && " · Surplus previsto entro il target " + (decision.surplusWh / 1000).toLocaleString("it-IT", { maximumFractionDigits: 2 }) + " kWh"}
              </small>}
              {operatingMode === "LIVE" && !delegatedNative && cooldownSeconds != null && cooldownSeconds > 0 &&
                <small> · Attesa cambio modalità {cooldownSeconds} s</small>}
            </span>
          </div>
        );
      })()}

      {/* Compressed 2x2 Telemetry & Safety Grid */}
      <dl className="em-dec-compare-grid em-dec-compact-grid" aria-label="Misure e vincoli">
        <div className="em-dec-tile">
          <dt className="em-dec-tile-k">Batteria / Rete</dt>
          <dd className="em-dec-tile-v mono">
            {fmtWatts(batteryW ?? null, "W")} <span className="em-dec-sep">·</span> {fmtWatts(gridW ?? null, "W")}
          </dd>
        </div>

        <div className="em-dec-tile">
          <dt className="em-dec-tile-k">Richiesta / Limite</dt>
          <dd className="em-dec-tile-v mono">
            {fmtWatts(decision.candidateW, "W")} <span className="em-dec-sep">/</span> {fmtWatts(decision.limitedW, "W")}
          </dd>
        </div>

        <div className="em-dec-tile">
          <dt className="em-dec-tile-k">Safety</dt>
          <dd className="em-dec-tile-v em-dec-safety-row">
            {decision.hasSafetyLimit ? (
              <ShieldAlert size={14} className="em-tone-text-warn" aria-hidden="true" />
            ) : (
              <ShieldCheck size={14} className="em-tone-text-ok" aria-hidden="true" />
            )}
            <span>{decision.hasSafetyLimit ? "Limitato" : "Libero"}</span>
          </dd>
          <div className="em-dec-tile-sub mono">{limitsText}</div>
        </div>

        <div className={`em-dec-tile em-dec-reason-compact em-dec-reason-${decision.tone}`}>
          <dt className="em-dec-tile-k">Motivazione</dt>
          <dd className="em-dec-reason-title">{decision.humanTitle}</dd>
        </div>
      </dl>

      {/* Home Assistant Forecast & Weather Inputs Table */}
      {hasHa && ha && (
        <div className="em-dec-ha-box" aria-label="Dati Home Assistant">
          <div className="em-dec-ha-head">
            <span className="em-dec-kicker">Contesto Home Assistant</span>
            {ha.forecastRatioPct != null && (
              <span className="em-dec-ha-badge mono">Resa vs Forecast: {ha.forecastRatioPct}%</span>
            )}
          </div>
          <div className="em-dec-ha-table" role="table" aria-label="Tabella input Home Assistant">
            {(ha.forecastTodayKwh != null || ha.forecastTomorrowKwh != null) && (
              <div className="em-dec-ha-row" role="row">
                <span className="em-dec-ha-key" role="cell">
                  <span className="em-dec-ha-ico em-ha-ico-sun" aria-hidden="true"><Sun size={13} /></span>
                  <span>Forecast FV (Oggi / Domani)</span>
                </span>
                <span className="em-dec-ha-val mono" role="cell">
                  {ha.forecastTodayKwh != null ? `${ha.forecastTodayKwh.toFixed(1)}` : "N/D"} /{" "}
                  {ha.forecastTomorrowKwh != null ? `${ha.forecastTomorrowKwh.toFixed(1)} kWh` : "N/D"}
                </span>
              </div>
            )}
            {ha.fog != null && (
              <div className={`em-dec-ha-row ${ha.fog ? "em-dec-ha-row-warn" : ""}`} role="row">
                <span className="em-dec-ha-key" role="cell">
                  <span className={`em-dec-ha-ico ${ha.fog ? "em-ha-ico-warn" : "em-ha-ico-sky"}`} aria-hidden="true">
                    <CloudFog size={13} />
                  </span>
                  <span>Nebbia HA e visibilità</span>
                </span>
                <span className="em-dec-ha-val mono" role="cell">
                  {ha.fog ? "Presente" : "Assente"}
                  {ha.visibilityKm != null ? ` · ${ha.visibilityKm.toFixed(1)} km` : ""}
                </span>
              </div>
            )}
            {(ha.tempC != null || ha.radiationWm2 != null) && (
              <div className="em-dec-ha-row" role="row">
                <span className="em-dec-ha-key" role="cell">
                  <span className="em-dec-ha-ico em-ha-ico-cyan" aria-hidden="true"><Thermometer size={13} /></span>
                  <span>Meteo &amp; Irraggiamento</span>
                </span>
                <span className="em-dec-ha-val mono" role="cell">
                  {ha.tempC != null ? `${ha.tempC.toFixed(1)} °C` : ""}
                  {ha.tempC != null && ha.radiationWm2 != null ? " · " : ""}
                  {ha.radiationWm2 != null ? `${Math.round(ha.radiationWm2)} W/m²` : ""}
                </span>
              </div>
            )}
            {ha.loadProfileTodayKw != null && (
              <div className="em-dec-ha-row" role="row">
                <span className="em-dec-ha-key" role="cell">
                  <span className="em-dec-ha-ico em-ha-ico-home" aria-hidden="true"><Home size={13} /></span>
                  <span>Carico atteso oggi</span>
                </span>
                <span className="em-dec-ha-val mono" role="cell">
                  {ha.loadProfileTodayKw.toFixed(2)} kW
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="em-dec-footer">
        <span className="em-dec-meta mono">
          {decision.seq != null ? `#${decision.seq} · ` : ""}
          {decision.timestamp ? fmtTime(decision.timestamp, decision.timezone) : "In attesa"}
        </span>
        <Link to={decision.detailUrl} className="em-dec-link">
          <span>Dettaglio</span>
          <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

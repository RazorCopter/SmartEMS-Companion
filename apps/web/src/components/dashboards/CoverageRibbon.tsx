import { fmtDurationCompact, fmtPct, fmtShortTime } from "../../lib/format";
import type { CoverageViewModel } from "../../viewmodels/dashboardViewModel";
import { EmeraldStatusPill } from "../emerald/EmeraldChrome";
import { HelpTip } from "../HelpTip";

function formatStartedAtLabel(iso: string | null | undefined, startedToday: boolean, tz: string): string {
  if (!iso) return "In attesa del primo campione";
  const hm = fmtShortTime(iso, tz);
  if (startedToday) return `Monitoraggio iniziato oggi alle ${hm}`;
  const d = new Date(iso).toLocaleDateString("it-IT", { timeZone: tz, day: "2-digit", month: "2-digit" });
  return `Attivo dal ${d} alle ${hm}`;
}

export function CoverageRibbon({ coverage: cov, timezone }: { coverage: CoverageViewModel; timezone: string }) {
  return (
    <section className="em-coverage-ribbon" aria-label="Copertura e qualità acquisizione dati">
      <div className="em-cov-left">
        <EmeraldStatusPill
          tone={cov.pct != null && cov.pct >= 95 ? "ok" : cov.pct == null ? "neutral" : "warn"}
          label={`Copertura: ${cov.pct != null ? fmtPct(cov.pct) : "N/D"}`}
        />
        <span className="label-with-tip em-cov-note">
          {formatStartedAtLabel(cov.firstSampleAt, cov.monitoringStartedToday, timezone)}
          <HelpTip
            id="tip-em-coverage"
            title="Copertura telemetrica"
            text="Percentuale di secondi con dati validi dal primo avvio del Companion."
            align="left"
          />
        </span>
      </div>
      <div className="em-cov-pills">
        {cov.monitoringStartedToday && (
          <span className="em-cov-chip">Pre-avvio escluso ({fmtDurationCompact(cov.unmonitoredPreInstallSec)})</span>
        )}
        <span className="em-cov-chip">Gap: {fmtDurationCompact(cov.gapSeconds)}</span>
        <span className="em-cov-chip">Invalidi: {cov.invalidSamples}</span>
        {cov.unavailableSeconds > 0 && (
          <span className="em-cov-chip em-cov-chip-err">Non disponibili: {fmtDurationCompact(cov.unavailableSeconds)}</span>
        )}
      </div>
    </section>
  );
}

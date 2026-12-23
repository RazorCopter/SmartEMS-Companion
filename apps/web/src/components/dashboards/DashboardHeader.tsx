import { useState } from "react";
import { Calendar, Clock, Server } from "lucide-react";
import type { DashboardViewModels } from "../../viewmodels/dashboardViewModel";
import { EmeraldDetailDrawer, EmeraldPageHeader, EmeraldStatusPill } from "../emerald/EmeraldChrome";
import { EmeraldSystemPanel } from "../emerald/EmeraldSystemPanel";
import type { DashboardContext } from "./dashboardContext";
import { DashboardThemeSwitcher } from "./DashboardThemeSwitcher";

/** Header shared by every dashboard theme: date, live state, theme choice and full diagnostics on phones. */
export function DashboardHeader({ vm, context }: { vm: DashboardViewModels; context: DashboardContext }) {
  const [sysDrawerOpen, setSysDrawerOpen] = useState(false);
  const dateLabel = new Date(vm.generatedAt).toLocaleDateString("it-IT", {
    timeZone: vm.timezone,
    weekday: "short",
    day: "2-digit",
    month: "short",
  });

  return (
    <>
      <EmeraldPageHeader
        title="Dashboard Live"
        badges={
          <>
            <span className="em-header-clock mono">
              <Calendar size={14} aria-hidden="true" />
              <span>{dateLabel}</span>
              <Clock size={14} aria-hidden="true" />
              <strong>{new Date(vm.generatedAt).toLocaleTimeString("it-IT", { timeZone: vm.timezone })}</strong>
            </span>
            <EmeraldStatusPill tone={vm.telStateClass} label={context.telemetryLabel} />
            <EmeraldStatusPill tone={context.strategy.tone} label={context.strategy.label} title={context.strategy.title} />
            <EmeraldStatusPill tone={context.esp.pillTone} label={context.esp.modeLabel} />
          </>
        }
        toolbar={<DashboardThemeSwitcher />}
        actions={
          <button
            type="button"
            className="btn em-mobile-only-btn"
            onClick={() => setSysDrawerOpen(true)}
            aria-label="Mostra stato impianto completo"
          >
            <Server size={15} />
            <span>Diagnostica</span>
          </button>
        }
      />
      <EmeraldDetailDrawer
        open={sysDrawerOpen}
        title="Stato impianto"
        subtitle="Sottosistemi locali e risorse"
        onClose={() => setSysDrawerOpen(false)}
      >
        <EmeraldSystemPanel system={vm.system} variant="drawer" />
      </EmeraldDetailDrawer>
    </>
  );
}

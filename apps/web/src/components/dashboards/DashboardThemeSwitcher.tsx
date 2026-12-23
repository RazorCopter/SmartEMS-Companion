import { CircuitBoard, LayoutDashboard, Orbit, type LucideIcon } from "lucide-react";
import type { DashboardTheme } from "../../theme/themeTypes";
import { useOptionalTheme } from "../../theme/useTheme";

const OPTIONS: Array<{ id: DashboardTheme; label: string; description: string; icon: LucideIcon }> = [
  { id: "current", label: "Attuale", description: "Monitor energia, KPI e grafico", icon: LayoutDashboard },
  { id: "reactor", label: "Reattore", description: "Flussi al centro e 24 ore attorno all'inverter", icon: Orbit },
  { id: "schematic", label: "Unifilare", description: "Schema elettrico con le misure sul punto", icon: CircuitBoard },
];

export function DashboardThemeSwitcher() {
  const { preferences, updatePreferences } = useOptionalTheme();
  return (
    <div className="dx-theme-switch" role="group" aria-label="Tema della dashboard">
      {OPTIONS.map(({ id, label, description, icon: Icon }) => {
        const active = preferences.dashboard_theme === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            title={description}
            className={active ? "active" : undefined}
            onClick={() => updatePreferences({ dashboard_theme: id })}
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

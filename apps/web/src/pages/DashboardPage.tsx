import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmsPolicy } from "../components/dashboards/dashboardContext";
import { apiFetch } from "../lib/api";
import { useTheme } from "../theme/useTheme";
import {
  buildDashboardViewModels,
  type LiveChartRange,
  type LiveResponse,
} from "../viewmodels/dashboardViewModel";

const EmeraldDashboardLayout = lazy(() =>
  import("../components/emerald/EmeraldDashboardLayout").then((m) => ({
    default: m.EmeraldDashboardLayout,
  })),
);

const ReactorDashboardLayout = lazy(() =>
  import("../components/dashboards/ReactorDashboardLayout").then((m) => ({
    default: m.ReactorDashboardLayout,
  })),
);

const SchematicDashboardLayout = lazy(() =>
  import("../components/dashboards/SchematicDashboardLayout").then((m) => ({
    default: m.SchematicDashboardLayout,
  })),
);

export function DashboardPage() {
  const { chartPalette, preferences } = useTheme();
  const [chartRange, setChartRange] = useState<LiveChartRange>("6h");

  const { data: live, isLoading, error } = useQuery({
    queryKey: ["live"],
    queryFn: () => apiFetch<LiveResponse>("/api/v1/live"),
    refetchInterval: 5000,
  });

  const { data: hist } = useQuery({
    queryKey: ["history-live-compact", chartRange],
    queryFn: () => apiFetch<{ series: any[] }>(`/api/v1/history?range=${chartRange}&bucket=auto`),
    refetchInterval: 30000,
    // The reactor draws the whole day from its own query and has no range chart.
    enabled: preferences.dashboard_theme !== "reactor",
  });

  const { data: emsPolicyData } = useQuery({
    queryKey: ["esp32-ems-policy"],
    queryFn: () => apiFetch<{ policy: EmsPolicy }>("/api/v1/ems/policy"),
    refetchInterval: 30000,
    staleTime: 10000,
    retry: false,
  });

  const vm = useMemo(() => {
    if (!live) return null;
    return buildDashboardViewModels(live, hist?.series ?? [], chartPalette, chartRange, emsPolicyData?.policy ?? null);
  }, [live, hist, chartPalette, chartRange, emsPolicyData]);

  if (isLoading) {
    return <div className="card">Caricamento telemetria live...</div>;
  }

  if (error || !live || !vm) {
    return (
      <div className="card" role="alert">
        Impossibile caricare la Dashboard Live: {error instanceof Error ? error.message : "Errore sconosciuto"}
      </div>
    );
  }

  const emsPolicy = emsPolicyData?.policy ?? null;
  const chartProps = { chartRange, onChangeChartRange: setChartRange };

  return (
    <Suspense fallback={<div className="card">Caricamento dashboard...</div>}>
      {preferences.dashboard_theme === "reactor" ? (
        <ReactorDashboardLayout vm={vm} emsPolicy={emsPolicy} />
      ) : preferences.dashboard_theme === "schematic" ? (
        <SchematicDashboardLayout vm={vm} emsPolicy={emsPolicy} {...chartProps} />
      ) : (
        <EmeraldDashboardLayout vm={vm} emsPolicy={emsPolicy} {...chartProps} />
      )}
    </Suspense>
  );
}

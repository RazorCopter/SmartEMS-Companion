import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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

export function DashboardPage() {
  const { chartPalette } = useTheme();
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
  });

  const { data: emsPolicyData } = useQuery({
    queryKey: ["esp32-ems-policy"],
    queryFn: () => apiFetch<{ policy: { surplus_only?: number; grid_charge?: number; deadline_minute?: number; soc_target?: number } }>("/api/v1/ems/policy"),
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

  return (
    <Suspense fallback={<div className="card">Caricamento Dashboard Emerald Control...</div>}>
      <EmeraldDashboardLayout
        vm={vm}
        chartRange={chartRange}
        onChangeChartRange={setChartRange}
        emsPolicy={emsPolicyData?.policy ?? null}
      />
    </Suspense>
  );
}

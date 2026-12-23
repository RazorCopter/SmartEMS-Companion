import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "../../lib/api";
import { buildDayProfile, type DayPoint } from "../../lib/dayProfile";

/** Today's history in 5-minute buckets, from local midnight to now. */
export function useDayProfile(timezone: string): DayPoint[] {
  const { data } = useQuery({
    queryKey: ["history-day-profile"],
    queryFn: () => apiFetch<{ series: any[] }>("/api/v1/history?range=today&bucket=5m"),
    refetchInterval: 60000,
  });
  return useMemo(() => buildDayProfile(data?.series, timezone), [data, timezone]);
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { qk } from "@/lib/queries/keys";
import { apiFetch } from "@/lib/api";
import type { OverviewWidgets } from "@/lib/queries/dashboard/_shared";
import { ZONE_LOWER, ZONE_PLURAL } from "@/lib/labels";
import { msg } from "@/lib/i18n/core";
// Labels here stay English (cached); GenericOverview translates them. ZONE_PLURAL is "Zones" and
// ZONE_LOWER is "zone", so the catalogue keys are "Zones Covered" and "No zones yet".

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";
const FIVE_MIN = 5 * 60_000;

type Role = "FELLOW" | "PROGRAM_MANAGER" | "ZONAL_MANAGER" | "GOVERNMENT" | "FUNDING_PARTNER";

type InsightsResponse = {
  kpis: {
    students_reached: { value: number };
    districts_covered: { value: number };
    ug_pg_split: { ug: number; pg: number };
    avg_score: { value: number };
  };
  trend: Array<{ month: string; new_enrolments: number; avg_score: number | null }>;
};

const EMPTY: OverviewWidgets = {
  stats: [
    { key: "students", label: msg("Students Reached"), value: 0, helper: msg("No students yet") },
    { key: "avg", label: msg("Avg Score %"), value: 0, helper: msg("No scores yet") },
    { key: "districts", label: `${ZONE_PLURAL} Covered`, value: 0, helper: `No ${ZONE_LOWER}s yet` }, // i18n-ignore
    { key: "ug", label: msg("UG Students"), value: 0, helper: msg("No UG students") },
  ],
  chart: {
    title: msg("New enrolments (12 mo)"),
    variant: "line",
    data: { labels: [], datasets: [] },
    emptyHelper: msg("Series appears after first enrolments"),
  },
};

function toWidgets(r: InsightsResponse): OverviewWidgets {
  const k = r.kpis;
  const trend = r.trend ?? [];
  return {
    stats: [
      { key: "students", label: msg("Students Reached"), value: k.students_reached.value, helper: msg("No students yet") },
      { key: "avg", label: msg("Avg Score %"), value: Math.round(k.avg_score.value), helper: msg("No scores yet") },
      { key: "districts", label: `${ZONE_PLURAL} Covered`, value: k.districts_covered.value, helper: `No ${ZONE_LOWER}s yet` }, // i18n-ignore
      { key: "ug", label: msg("UG Students"), value: k.ug_pg_split.ug, helper: msg("No UG students") },
    ],
    chart: {
      title: msg("New enrolments (12 mo)"),
      variant: "line",
      data: {
        labels: trend.map((t) => t.month),
        datasets: trend.length
          ? [{ label: msg("New enrolments"), data: trend.map((t) => t.new_enrolments) }]
          : [],
      },
      emptyHelper: msg("Series appears after first enrolments"),
    },
  };
}

/**
 * Role-overview backed by /analytics/insights, which auto-resolves scope
 * server-side from the caller's role (no params needed). Shared by the
 * GOVERNMENT / FELLOW / PROGRAM_MANAGER / ZONAL_MANAGER / FUNDING_PARTNER
 * overview tabs.
 */
export function useInsightsOverview(role: Role, userId: string) {
  const query = useQuery<OverviewWidgets, Error>({
    queryKey: qk.dashboardWidget(role, "overview", userId),
    enabled: !!userId,
    staleTime: FIVE_MIN,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const res = await apiFetch(`${API_BASE}/analytics/insights`);
      if (!res.ok) return EMPTY;
      const raw = (await res.json()) as InsightsResponse;
      return toWidgets(raw);
    },
  });

  return {
    widgets: query.data ?? EMPTY,
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refetch: () => query.refetch(),
  };
}

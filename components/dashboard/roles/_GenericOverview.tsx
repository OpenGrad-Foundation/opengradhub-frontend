"use client";

import React from "react";
import StatCard from "@/components/dashboard/primitives/StatCard";
import ChartCard from "@/components/dashboard/primitives/ChartCard";
import RefreshButton from "@/components/dashboard/primitives/RefreshButton";
import WidgetError from "@/components/dashboard/primitives/WidgetError";
import { qk } from "@/lib/queries/keys";
import type { OverviewWidgets } from "@/lib/queries/dashboard/_shared";
import { useT } from "@/lib/i18n";

type Role = "FELLOW" | "PROGRAM_MANAGER" | "ZONAL_MANAGER" | "SUPER_ADMIN" | "GOVERNMENT" | "FUNDING_PARTNER";

type Props = {
  role: Role;
  widgets: OverviewWidgets;
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
};

export default function GenericOverview({ role, widgets, isLoading, error, refetch }: Props) {
  const t = useT();
  const chartData = React.useMemo(
    () => ({
      ...widgets.chart.data,
      datasets: widgets.chart.data.datasets.map((d) => ({ ...d, label: t(d.label) })),
    }),
    [widgets.chart.data, t],
  );
  if (error) return <WidgetError message={t(error)} onRetry={refetch} />;
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <RefreshButton queryKey={qk.dashboard(role, "overview")} onRefresh={refetch} />
      </div>
      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
        {widgets.stats.map((s) => (
          <StatCard
            key={s.key}
            label={t(s.label)}
            value={s.value}
            isLoading={isLoading}
            helperText={s.value === 0 && s.helper ? t(s.helper) : undefined}
            href={s.href}
            tone={s.tone}
          />
        ))}
      </div>
      <ChartCard
        title={t(widgets.chart.title)}
        variant={widgets.chart.variant}
        data={chartData}
        isLoading={isLoading}
        emptyHelper={t(widgets.chart.emptyHelper)}
      />
    </div>
  );
}

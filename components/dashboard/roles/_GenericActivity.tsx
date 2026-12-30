"use client";

import React from "react";
import ListCard from "@/components/dashboard/primitives/ListCard";
import FeedItem from "@/components/dashboard/primitives/FeedItem";
import RefreshButton from "@/components/dashboard/primitives/RefreshButton";
import WidgetError from "@/components/dashboard/primitives/WidgetError";
import { qk } from "@/lib/queries/keys";
import type { FeedRow } from "@/lib/queries/dashboard/_shared";
import { useT } from "@/lib/i18n";

type Role = "FELLOW" | "PROGRAM_MANAGER" | "ZONAL_MANAGER" | "SUPER_ADMIN" | "GOVERNMENT" | "FUNDING_PARTNER";

type Props = {
  role: Role;
  items: FeedRow[];
  isLoading: boolean;
  error: string | null;
  refetch: () => void;
  emptyHelper: string;
};

export default function GenericActivity({ role, items, isLoading, error, refetch, emptyHelper }: Props) {
  const t = useT();
  if (error) return <WidgetError message={t(error)} onRetry={refetch} />;
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RefreshButton queryKey={qk.dashboard(role, "activity")} onRefresh={refetch} />
      </div>
      <ListCard title={t("Recent activity")} isLoading={isLoading} emptyHelper={emptyHelper}>
        {items.map((it, i) => (
          <FeedItem
            key={`${it.ts}-${i}`}
            icon={it.kind}
            text={it.tpl ? t(it.tpl.text, it.tpl.params) : it.text}
            timestamp={new Date(it.ts).toLocaleString(t.dateLocale())}
            href={it.href}
          />
        ))}
      </ListCard>
    </div>
  );
}

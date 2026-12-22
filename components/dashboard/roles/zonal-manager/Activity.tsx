"use client";
import { IN_CHARGE_LOWER } from "@/lib/labels";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useDoubtsActivity } from "@/lib/queries/dashboard/_doubts-activity";

export default function ZMActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useDoubtsActivity("ZONAL_MANAGER", userId);
  return (
    <GenericActivity
      role="ZONAL_MANAGER"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No {role} updates or zonal escalations", { role: t(IN_CHARGE_LOWER) })}
    />
  );
}

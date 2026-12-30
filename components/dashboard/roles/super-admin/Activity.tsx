"use client";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useDoubtsActivity } from "@/lib/queries/dashboard/_doubts-activity";

export default function SuperAdminActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useDoubtsActivity("SUPER_ADMIN", userId);
  return (
    <GenericActivity
      role="SUPER_ADMIN"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No recent signups or system events")}
    />
  );
}

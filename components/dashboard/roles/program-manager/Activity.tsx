"use client";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useDoubtsActivity } from "@/lib/queries/dashboard/_doubts-activity";

export default function PMActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useDoubtsActivity("PROGRAM_MANAGER", userId);
  return (
    <GenericActivity
      role="PROGRAM_MANAGER"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No recent program activity")}
    />
  );
}

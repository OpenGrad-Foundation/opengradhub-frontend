"use client";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useDoubtsActivity } from "@/lib/queries/dashboard/_doubts-activity";

export default function FellowActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useDoubtsActivity("FELLOW", userId);
  return (
    <GenericActivity
      role="FELLOW"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No recent submissions or escalations")}
    />
  );
}

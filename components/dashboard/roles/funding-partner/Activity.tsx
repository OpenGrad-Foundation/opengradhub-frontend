"use client";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useAnnouncementsFeed } from "@/lib/queries/dashboard/_announcements-feed";

export default function FundingPartnerActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useAnnouncementsFeed("FUNDING_PARTNER", userId);
  return (
    <GenericActivity
      role="FUNDING_PARTNER"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No recent program updates")}
    />
  );
}

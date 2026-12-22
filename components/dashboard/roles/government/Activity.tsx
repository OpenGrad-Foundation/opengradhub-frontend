"use client";

import React from "react";
import { useT } from "@/lib/i18n";
import GenericActivity from "../_GenericActivity";
import { useAnnouncementsFeed } from "@/lib/queries/dashboard/_announcements-feed";

export default function GovernmentActivity({ userId }: { userId: string }) {
  const t = useT();
  const { items, isLoading, error, refetch } = useAnnouncementsFeed("GOVERNMENT", userId);
  return (
    <GenericActivity
      role="GOVERNMENT"
      items={items}
      isLoading={isLoading}
      error={error}
      refetch={refetch}
      emptyHelper={t("No recent announcements")}
    />
  );
}

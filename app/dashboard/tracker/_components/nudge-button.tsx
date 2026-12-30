"use client";

import { Bell, Loader2 } from "lucide-react";
import { useNudge } from "@/lib/queries/tracker";
import { useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n/core";

function hoursAgo(iso: string, t: Translate): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return t("{n}m ago", { n: mins });
  return t("{n}h ago", { n: Math.round(mins / 60) });
}

export function NudgeButton({
  doerId,
  templateId,
  lastNudgedAt,
  label,
  cooldownHours = 24,
}: {
  doerId: string;
  templateId?: string;
  lastNudgedAt: string | null;
  label?: string;
  cooldownHours?: number;
}) {
  const t = useT();
  const nudge = useNudge();
  const within = lastNudgedAt != null && Date.now() - new Date(lastNudgedAt).getTime() < cooldownHours * 3600_000;

  if (within) {
    return (
      <button type="button" disabled className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-400" title={t("Reminded {when}", { when: hoursAgo(lastNudgedAt!, t) })}>
        <Bell className="h-3.5 w-3.5" aria-hidden="true" /> {t("Reminded {when}", { when: hoursAgo(lastNudgedAt!, t) })}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); nudge.mutate({ doerId, templateId }); }}
      disabled={nudge.isPending}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-100 disabled:opacity-50"
    >
      {nudge.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Bell className="h-3.5 w-3.5" aria-hidden="true" />} {label ?? t("Remind")}
    </button>
  );
}

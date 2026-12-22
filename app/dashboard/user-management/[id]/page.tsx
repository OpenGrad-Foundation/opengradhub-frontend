"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { UserDetailPanel } from "@/app/dashboard/_components/UserDetailPanel";
import { useCurrentUser } from "@/lib/queries/current-user";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { useStaffProfile } from "@/lib/queries/users";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useT } from "@/lib/i18n";
import { RoleBadge } from "../_components/role-badge";
import { card, Kpi, BRAND, muted, formatDate } from "./_components/section-card";
import {
  OrgSection, TasksSection, DoubtsSection, SchoolsSection, AttendanceSection, ContentSection, ActivitySection,
} from "./_components/profile-sections";

const backLinkStyle: React.CSSProperties = { fontSize: "13px", fontWeight: 700, color: "#0abe62", textDecoration: "none" };

/**
 * One page per non-student user: identity, reporting line, and whatever sections
 * the server returned. Presence of a key == the caller is allowed to see it; the
 * page never decides permissions itself.
 */
export default function StaffProfilePage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, isPending, error } = useStaffProfile(id);
  const { data: me } = useCurrentUser();
  const invalidate = useInvalidate();
  const { has } = usePermissions();
  const [editing, setEditing] = useState(false);

  if (error) {
    return (
      <div>
        <BackLink fallback="/dashboard/user-management" style={backLinkStyle} />
        <p style={{ color: BRAND.red, fontWeight: 600, marginTop: "16px" }}>
          {t(error instanceof Error ? error.message : "User not found.")}
        </p>
      </div>
    );
  }
  if (isPending || !data) {
    return (
      <div>
        <BackLink fallback="/dashboard/user-management" style={backLinkStyle} />
        <p style={{ ...muted, marginTop: "16px" }}>{t("Loading profile…")}</p>
      </div>
    );
  }

  const { user, org, tracker, doubts, schools, attendance, content, activity } = data;
  const meta = [
    ...user.programmes.map((p) => p.name),
    user.zone, user.district, user.state,
    user.status === "ACTIVE" ? null : t(user.status),
  ].filter(Boolean) as string[];
  const callerId = me?.user?.id ?? "";
  // The per-person list (TeamPanel) only exists for tracker authors; everyone else
  // has just their own My Tasks. Link only where the click can land on this person.
  const tasksHref = user.id === callerId
    ? "/dashboard/tracker?tab=myTasks"
    : has(PERM.tracker.author) ? `/dashboard/tracker?tab=myTasks&owner=${user.id}` : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <BackLink fallback="/dashboard/user-management" style={backLinkStyle} />

      <div style={card}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
          <h1 style={{ fontFamily: "var(--font-heading)", fontSize: "24px", fontWeight: 700, color: BRAND.dark, margin: 0 }}>
            {user.name}
          </h1>
          <RoleBadge role={user.role} />
          {data.caps.manage && data.edit_user && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              style={{ marginLeft: "auto", padding: "8px 14px", borderRadius: "10px", border: "1px solid rgba(3,72,82,0.15)",
                       background: "#fff", fontWeight: 700, fontSize: "13px", color: BRAND.dark, cursor: "pointer" }}
            >
              {t("Manage user")}
            </button>
          )}
        </div>
        {meta.length > 0 && (
          <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.6)", margin: "8px 0 0" }}>{meta.join(" · ")}</p>
        )}
        <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.6)", margin: "4px 0 0" }}>
          {t("Joined {joined} · Last check-in {checkIn}", { joined: formatDate(user.created_at, t), checkIn: formatDate(user.last_check_in_at, t) })}
          {user.email !== undefined && <> · {user.email ?? t("no email")}</>}
          {user.phone !== undefined && <> · {user.phone ?? t("no phone")}</>}
        </p>
      </div>

      <div style={{ display: "grid", gap: "16px", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))" }}>
        {tracker && <Kpi label={t("Open tasks")} value={String(tracker.counts.total - tracker.counts.done)} />}
        {tracker && <Kpi label={t("Overdue")} value={String(tracker.counts.overdue)} />}
        {doubts && <Kpi label={t("Open doubts")} value={String(doubts.open_for_responsibility)} />}
        {schools && <Kpi label={t("Schools")} value={String(schools.total)} />}
        <Kpi label={t("Direct reports")} value={String(org.reports_total)} />
      </div>

      <OrgSection org={org} />
      {tracker && <TasksSection tracker={tracker} viewAllHref={tasksHref} />}
      {doubts && <DoubtsSection doubts={doubts} />}
      {schools && <SchoolsSection schools={schools} />}
      {attendance && <AttendanceSection attendance={attendance} />}
      {content && <ContentSection content={content} />}
      <ActivitySection activity={activity} />

      {editing && data.edit_user && callerId && (
        <UserDetailPanel
          user={data.edit_user}
          callerId={callerId}
          onClose={() => setEditing(false)}
          onUpdated={() => { invalidate("users"); }}
          onDeleted={() => { setEditing(false); invalidate("users"); router.push("/dashboard/user-management"); }}
          onAssignCourse={() => {}}
          onAssignBundle={() => {}}
          onAssignBatch={() => {}}
        />
      )}
    </div>
  );
}

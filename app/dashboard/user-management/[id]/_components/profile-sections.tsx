"use client";

import Link from "next/link";
import type { StaffProfile } from "@/lib/api";
import { PERM } from "@/lib/permissions";
import { roleLabel } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n/core";
import { EntityLink } from "@/app/dashboard/programmes/_components/entity-link";
import { TASK_STATE_META, taskStateFromLifecycle, type StateTone } from "@/lib/tracker-status";
import { SectionCard, BRAND, th, td, muted, link, formatDate } from "./section-card";

const TONE_COLOR: Record<StateTone, string> = { green: "#0abe62", gray: "rgba(3,72,82,0.55)", amber: "#b7791f", red: BRAND.red };
const viewAll = (href: string, t: Translate) => <Link href={href} style={{ ...link, fontSize: "12px" }}>{t("View all →")}</Link>;
const profileHref = (id: string) => `/dashboard/user-management/${id}`;

export function OrgSection({ org }: { org: StaffProfile["org"] }) {
  const t = useT();
  return (
    <SectionCard title={t("Reporting line")}>
      <p style={{ fontSize: "13px", color: BRAND.dark, margin: "0 0 12px" }}>
        {t("Reports to:")}{" "}
        {org.manager ? (
          <Link href={profileHref(org.manager.id)} style={link}>{org.manager.name}</Link>
        ) : org.manager_hidden ? (
          <span style={muted}>{t("manager outside your scope")}</span>
        ) : (
          <span style={muted}>{t("none")}</span>
        )}
      </p>
      {org.reports.length === 0 ? <p style={muted}>{t("No direct reports.")}</p> : (
        <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
          {org.reports.map((r) => (
            <li key={r.id}>
              <Link href={profileHref(r.id)} style={link}>{r.name}</Link>
              <span style={muted}> · {t(roleLabel(r.role))}</span>
            </li>
          ))}
          {org.reports_total > org.reports.length && <li style={muted}>{t("+{count} more", { count: org.reports_total - org.reports.length })}</li>}
        </ul>
      )}
    </SectionCard>
  );
}

/** `viewAllHref` is null when the caller has no tracker surface that can show this person's list. */
export function TasksSection({ tracker, viewAllHref }: { tracker: NonNullable<StaffProfile["tracker"]>; viewAllHref: string | null }) {
  const t = useT();
  return (
    <SectionCard title={t("Tracker tasks")} action={viewAllHref ? viewAll(viewAllHref, t) : undefined}>
      {tracker.tasks.length === 0 ? <p style={muted}>{t("No tasks in the current period.")}</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr><th style={th}>{t("Task")}</th><th style={th}>{t("Target")}</th><th style={th}>{t("Deadline")}</th><th style={th}>{t("task::State")}</th></tr>
            </thead>
            <tbody>
              {tracker.tasks.map((task) => {
                const meta = TASK_STATE_META[taskStateFromLifecycle(task.lifecycle)];
                return (
                  <tr key={task.record_id}>
                    <td style={{ ...td, fontWeight: 600 }}>
                      <Link href={`/dashboard/tracker?task=${task.template_id}`} style={{ color: BRAND.dark, textDecoration: "none" }}>{task.name}</Link>
                    </td>
                    <td style={td}>{task.target_name ?? task.school_name ?? "—"}</td>
                    <td style={td}>{formatDate(task.deadline, t)}</td>
                    <td style={td}><span style={{ fontSize: "11px", fontWeight: 700, color: TONE_COLOR[meta.tone] }}>{t(meta.label)}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

export function DoubtsSection({ doubts }: { doubts: NonNullable<StaffProfile["doubts"]> }) {
  const t = useT();
  return (
    <SectionCard title={t("Doubts")} action={viewAll("/dashboard/doubts", t)}>
      <p style={{ fontSize: "13px", color: BRAND.dark, margin: "0 0 10px" }}>
        {t("{open} open under their students · {answered} answered by them", { open: doubts.open_for_responsibility, answered: doubts.answered_by_user })}
      </p>
      {doubts.recent.length === 0 ? <p style={muted}>{t("No recent doubts.")}</p> : (
        <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
          {doubts.recent.map((d) => (
            <li key={d.id}>
              <Link href={`/dashboard/doubts?focus=${d.id}`} style={link}>{d.subject}</Link>
              <span style={muted}> · {d.student_name ?? t("student")} · {t(d.status.toLowerCase())} · {formatDate(d.created_at, t)}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function SchoolsSection({ schools }: { schools: NonNullable<StaffProfile["schools"]> }) {
  const t = useT();
  return (
    <SectionCard title={t("Schools ({count})", { count: schools.total })}>
      <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
        {schools.items.map((s) => (
          <li key={s.id}>
            <EntityLink href={`/dashboard/schools/${s.id}`} permissions={[PERM.schools.view]} style={link}>{s.name}</EntityLink>
            <span style={muted}> · {s.district ?? "—"}{s.student_count != null ? ` · ${t.n(s.student_count, "{count} student", "{count} students")}` : ""}</span>
          </li>
        ))}
        {schools.total > schools.items.length && <li style={muted}>{t("+{count} more", { count: schools.total - schools.items.length })}</li>}
      </ul>
    </SectionCard>
  );
}

export function AttendanceSection({ attendance }: { attendance: NonNullable<StaffProfile["attendance"]> }) {
  const t = useT();
  return (
    <SectionCard title={t("Attendance marked · last 30 days")} action={viewAll("/dashboard/attendance", t)}>
      <p style={{ fontSize: "13px", color: BRAND.dark, margin: 0 }}>
        {t("{classes} live classes · {registers} registers · last {date}", { classes: attendance.live_classes_marked_30d, registers: attendance.registers_uploaded_30d, date: formatDate(attendance.last_marked_at, t) })}
      </p>
    </SectionCard>
  );
}

export function ContentSection({ content }: { content: NonNullable<StaffProfile["content"]> }) {
  const t = useT();
  const hrefFor = (r: NonNullable<StaffProfile["content"]>["recent"][number]) =>
    r.kind === "course" ? `/dashboard/courses/${r.id}` : r.kind === "quiz" ? `/dashboard/quiz-builder/${r.id}` : `/dashboard/batches/${r.id}`;
  const counts = [
    content.courses != null && t.n(content.courses, "{count} course", "{count} courses"),
    content.quizzes != null && t.n(content.quizzes, "{count} quiz", "{count} quizzes"),
    content.batches != null && t.n(content.batches, "{count} batch", "{count} batches"),
  ].filter(Boolean).join(" · ");
  return (
    <SectionCard title={t("Content created")}>
      <p style={{ fontSize: "13px", color: BRAND.dark, margin: "0 0 10px" }}>{counts || "—"}</p>
      {content.recent.length === 0 ? <p style={muted}>{t("Nothing created yet.")}</p> : (
        <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px" }}>
          {content.recent.map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              <Link href={hrefFor(r)} style={link}>{r.title}</Link>
              <span style={muted}> · {t(r.kind)} · {formatDate(r.created_at, t)}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function ActivitySection({ activity }: { activity: StaffProfile["activity"] }) {
  const t = useT();
  return (
    <SectionCard title={t("Recent activity")}>
      {activity.length === 0 ? <p style={muted}>{t("No visible activity.")}</p> : (
        <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px", color: BRAND.dark }}>
          {activity.map((a, i) => (
            <li key={`${a.kind}-${a.at}-${i}`}>
              <span style={muted}>{new Date(a.at).toLocaleString(t.dateLocale(undefined))}</span>{" — "}
              {a.link ? <Link href={a.link} style={link}>{a.label}</Link> : a.label}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

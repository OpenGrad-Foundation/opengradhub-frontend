"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Loader2, Plus } from "lucide-react";
import { useTrackerTeam, useTrackerFellowTasks, useTrackerFellows } from "@/lib/queries/tracker";
import type { TrackerTeamMember } from "@/lib/tracker-api";
import { roleLabel } from "@/lib/labels";
import { TaskListView } from "./my-tasks";
import { NudgeButton } from "./nudge-button";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useT } from "@/lib/i18n";

type Person = { id: string; name: string; role?: string | null };

/** Tasks are delegated down to zonal managers and in-charges only — the server drops a
 *  programme manager or admin from any assignment, so offering "Assign task" on them would
 *  create a task nobody holds. Unknown role (a bare deep link) stays permissive. */
const canReceiveTask = (role?: string | null) => role !== "PROGRAM_MANAGER" && role !== "SUPER_ADMIN";

function Loading() {
  return <div className="flex min-h-40 items-center justify-center rounded-lg border border-gray-200 bg-white"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>;
}

/** Tasks tab › By team. One drill down the reporting line: every level lists a
 *  manager's direct reports (any staff role, badge on each row). A row with reports
 *  opens as the next level — their own tasks plus their reports — and a row without
 *  goes straight to that person's task list. The root is whatever the server says the
 *  caller's team is: direct reports for a manager, the tops of every tree for an admin. */
export function TeamView({ onOpen, onAssign, initialOwnerId }: {
  onOpen: (templateId: string, ownerId: string, ownerName?: string) => void;
  /** Jump to the task builder with this person pre-selected as the audience. */
  onAssign?: (person: Person) => void;
  /** `?owner=` deep link (e.g. from a staff profile): open this person's tasks once resolved. */
  initialOwnerId?: string | null;
}) {
  const t = useT();
  const [path, setPath] = useState<Person[]>([]);
  const [person, setPerson] = useState<Person | null>(null);
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const canAuthor = usePermissions().has(PERM.tracker.author);

  const TEAM_LIMIT = 50;
  const current = path[path.length - 1] ?? null;
  const level = useTrackerTeam(current?.id ?? null, !person, {
    limit: TEAM_LIMIT,
    offset,
    q: q.trim() || undefined,
    role: roleFilter || undefined,
  });
  const ownTasks = useTrackerFellowTasks(person?.id ?? current?.id);

  // Deep link: the flat in-scope staff list resolves the id to a name, then the leaf
  // opens directly without walking the tree. Seeded once so "back" can leave it.
  const flat = useTrackerFellows(Boolean(initialOwnerId));
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded || !initialOwnerId) return;
    const hit = (flat.data ?? []).find((f) => f.id === initialOwnerId);
    if (!hit) return;
    setPerson({ id: hit.id, name: hit.name, role: hit.role });
    setSeeded(true);
  }, [flat.data, initialOwnerId, seeded]);

  const goTo = (depth: number) => { setPerson(null); setPath((p) => p.slice(0, depth)); setQ(""); setRoleFilter(""); setOffset(0); };
  const openRow = (m: TrackerTeamMember) => {
    if (m.report_count > 0) { setPath((p) => [...p, { id: m.id, name: m.name, role: m.role }]); setQ(""); setRoleFilter(""); setOffset(0); }
    else setPerson({ id: m.id, name: m.name, role: m.role });
  };

  const crumbs = (
    <nav aria-label={t("Team path")} className="flex flex-wrap items-center gap-1 text-sm">
      <button type="button" onClick={() => goTo(0)} className={"font-medium " + (path.length === 0 && !person ? "text-gray-950" : "text-teal-700 hover:underline")}>{t("Your team")}</button>
      {path.map((p, i) => (
        <span key={p.id} className="flex items-center gap-1">
          <ChevronRight className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
          <button type="button" onClick={() => goTo(i + 1)} className={"font-medium " + (i === path.length - 1 && !person ? "text-gray-950" : "text-teal-700 hover:underline")}>{p.name}</button>
        </span>
      ))}
      {person && (
        <span className="flex items-center gap-1">
          <ChevronRight className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
          <span className="font-medium text-gray-950">{person.name}</span>
        </span>
      )}
    </nav>
  );

  if (person) {
    return (
      <div className="flex flex-col gap-3">
        {crumbs}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-gray-950">{t("{name}'s tasks", { name: person.name })}</h3>
          {canAuthor && onAssign && canReceiveTask(person.role) && <AssignTaskButton onClick={() => onAssign(person)} />}
        </div>
        {ownTasks.isLoading ? <Loading /> : <TaskListView tasks={ownTasks.data ?? []} onOpen={(tid) => onOpen(tid, person.id, person.name)} emptyTitle={t("No tasks")} emptyDetail={t("{name} has no tasks yet.", { name: person.name })} />}
      </div>
    );
  }

  const rawLevel = level.data;
  const isPaged = Boolean(rawLevel && !Array.isArray(rawLevel));
  const rows: TrackerTeamMember[] = Array.isArray(rawLevel) ? rawLevel : (rawLevel?.items ?? []);
  const teamTotal = Array.isArray(rawLevel) ? rawLevel.length : (rawLevel?.total ?? 0);
  const roles = Array.isArray(rawLevel)
    ? Array.from(new Set(rows.map((m) => m.role))).sort()
    : (rawLevel?.roles ?? []);
  const shown = isPaged
    ? rows
    : rows.filter((m) => (!roleFilter || m.role === roleFilter) && m.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-4">
      {crumbs}

      {current && (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-gray-950">{t("{name}'s own tasks", { name: current.name })}</h3>
            {canAuthor && onAssign && canReceiveTask(current.role) && <AssignTaskButton onClick={() => onAssign(current)} />}
          </div>
          {ownTasks.isLoading ? <Loading /> : <TaskListView tasks={ownTasks.data ?? []} onOpen={(tid) => onOpen(tid, current.id, current.name)} emptyTitle={t("No tasks")} emptyDetail={t("{name} has no tasks assigned directly.", { name: current.name })} />}
        </div>
      )}

      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
          <h3 className="text-base font-semibold text-gray-950">{current ? t("Reports to {name}", { name: current.name }) : t("Your team")}</h3>
          <div className="flex flex-wrap items-center gap-2">
            {roles.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs font-medium text-gray-600">{t("Role")}
                <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setOffset(0); }} className="h-9 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-900 outline-none focus:border-teal-500">
                  <option value="">{t("All")}</option>
                  {roles.map((r) => <option key={r} value={r}>{t(roleLabel(r))}</option>)}
                </select>
              </label>
            )}
            <input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder={t("Search team…")} className="h-9 w-48 rounded-md border border-gray-300 bg-white px-3 text-sm outline-none focus:border-teal-500" />
          </div>
        </div>
        {level.isLoading && !rawLevel ? (
          <div className="flex min-h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
        ) : teamTotal === 0 && !q.trim() && !roleFilter ? (
          <p className="px-4 py-8 text-center text-sm text-gray-500">{current ? t("Nobody reports to {name}.", { name: current.name }) : t("Staff you manage will appear here.")}</p>
        ) : shown.length === 0 ? (
          <p className="px-4 py-8 text-sm text-gray-500">{t("No team members match.")}</p>
        ) : (
          <>
            <ul className="divide-y divide-gray-100">
            {shown.map((m) => (
              <li key={m.id} className="flex items-center gap-2 px-1">
                <button type="button" onClick={() => openRow(m)}
                  className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-3.5 text-left text-sm transition-colors hover:bg-teal-50">
                  <span className="flex min-w-0 items-center gap-2 font-medium text-gray-900">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-100 text-xs font-semibold text-teal-700">
                      {m.name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
                    </span>
                    <span className="truncate">{m.name}</span>
                    <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-600">{t(roleLabel(m.role))}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="hidden items-center gap-2 text-xs sm:flex">
                      {m.report_count > 0 && (<><span className="text-gray-500">{t.n(m.report_count, "{count} report", "{count} reports")}</span><span className="text-gray-300">·</span></>)}
                      <span className="font-semibold text-emerald-700">{t("{count} done", { count: m.own_done })}</span>
                      <span className="text-gray-300">·</span>
                      <span className="font-semibold text-amber-700">{t("{count} left", { count: m.own_pending })}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700 transition group-hover:bg-teal-100">
                      {m.report_count > 0 ? t("Open") : t("View tasks")} <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </span>
                </button>
                {canAuthor && m.own_pending > 0 && (
                  <NudgeButton doerId={m.id} lastNudgedAt={m.last_nudged_all_at} label={t("Nudge all")} />
                )}
                {canAuthor && onAssign && canReceiveTask(m.role) && (
                  <button type="button" onClick={() => onAssign({ id: m.id, name: m.name })} aria-label={t("Assign task to {name}", { name: m.name })} title={t("Assign task")}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-600 transition hover:border-teal-400 hover:text-teal-700">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {isPaged && teamTotal > TEAM_LIMIT && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 bg-gray-50 px-4 py-2.5 text-xs text-gray-600">
              <span>
                {t("Showing {from}–{to} of {total}", {
                  from: offset + 1,
                  to: Math.min(offset + shown.length, teamTotal),
                  total: teamTotal,
                })}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOffset((o) => Math.max(0, o - TEAM_LIMIT))}
                  disabled={offset === 0}
                  className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                >
                  {t("Previous")}
                </button>
                <button
                  type="button"
                  onClick={() => setOffset((o) => o + TEAM_LIMIT)}
                  disabled={offset + TEAM_LIMIT >= teamTotal}
                  className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                >
                  {t("Next")}
                </button>
              </div>
            </div>
          )}
        </>
        )}
      </section>
    </div>
  );
}

/** "Assign task" affordance shown above a person's task list — hands the caller off to the
 *  builder with that person already picked, so an empty list is a starting point, not a wall. */
export function AssignTaskButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700"
    >
      <Plus className="h-4 w-4" aria-hidden="true" /> {t("Assign task")}
    </button>
  );
}

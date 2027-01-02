"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  LayoutList,
  Loader2,
  PencilRuler,
  Send,
  Settings2,
  Table2,
  X,
  Users,
} from "lucide-react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import {
  useAddBlockerComment,
  useBlockerThread,
  useClearTrackerBlocker,
  useTrackerGrid,
  useTrackerMineBlockers,
  useTrackerOverview,
  useTrackerQueueBlockers,
  useTrackerTemplate,
  useTrackerTemplates,
} from "@/lib/queries/tracker";
import type { TrackerBlocker, TrackerEvent, TrackerGrid, TrackerTaskSummaryRow, TrackerTemplate } from "@/lib/tracker-api";
import { roleLabel, TRACKER_NAME } from "@/lib/labels";
import { getBackHref } from "@/lib/nav";
import { useT } from "@/lib/i18n";
import { msg, type Translate } from "@/lib/i18n/core";
import { TrackerBuilder, type TrackerAssignPrefill } from "./_components/tracker-builder";
import { StudentFieldsManager } from "./_components/student-fields-manager";
import { TrackerEditableGrid } from "./_components/tracker-grid";
import { StatusCards } from "./_components/status-cards";
import { countByTaskState, rollupFromCounts, TASK_STATE_META, type StateCounts, type TaskState } from "@/lib/tracker-status";
import { TaskDetail } from "./_components/task-detail";
import { MyTasksList } from "./_components/my-tasks";
import { AllTasksPanel } from "./_components/all-tasks";
import { TaskBreakdown } from "./_components/task-breakdown";
import { TEMPLATE_STATUS_LABEL } from "./_components/end-task";
import { useUrlFilters, useLocalFilters, type FilterControls } from "@/lib/filters/use-url-filters";
import { applyFilters } from "@/lib/filters";
import { taskStateFromLifecycle } from "@/lib/tracker-status";
import { FilterBar } from "./_components/filter-bar";
import { allTasksFilterSpec, gridFilterSpec, myTasksGroupFilterSpec, myTasksRecordFilterSpec } from "./_components/filter-specs";

/** Filter state plus setters, as the grid panel consumes it. */
type GridFilterControls = FilterControls;
import { TeamView } from "./_components/team-view";
import PushNudge from "@/components/PushNudge";
import { HierarchicalStudentsPanel } from "./_components/hierarchical-students";
import { GraduationCap } from "lucide-react";

/** URL vocabulary for each filterable surface. Options are filled in by the panels
 *  themselves (they need facets); the hook only needs the keys and kinds. */
const ALL_TASKS_URL_SPEC = allTasksFilterSpec();
const MY_TASKS_URL_SPEC = [...myTasksGroupFilterSpec, ...myTasksRecordFilterSpec] as never;

type TrackerTab = "allTasks" | "myTasks" | "blockers" | "builder" | "studentDetails" | "myStudents";

const tabLabels: Record<TrackerTab, string> = {
  allTasks: msg("All Tasks"),
  myTasks: msg("Tasks"),
  blockers: msg("Blockers"),
  myStudents: msg("Team & Students"),
  builder: msg("New task"),
  studentDetails: msg("Fields Setup"),
};

export default function TrackerPage() {
  const t = useT();
  const { data: currentUser, isLoading: userLoading } = useCurrentUser();
  const { has, isLoading: permLoading } = usePermissions();
  const canAuthor = has(PERM.tracker.author);
  const canFill = has(PERM.tracker.fill);
  const canViewStudents = has(PERM.students.view);
  const canOverrideFill = has(PERM.tracker.fill_override);
  const canClear = has(PERM.tracker.blocker_clear);
  const canAdmin = has(PERM.tracker.admin);
  const isManagerView = canAuthor || canClear || canAdmin;
  const roleCode = currentUser?.role?.code ?? "";
  // Which tabs exist is an authorization question, so it is asked of
  // permissions — and of the SAME ones the backend uses, so the screen cannot
  // offer a surface the API will refuse. `assertPmOrAdmin` checks
  // tracker.all_tasks and `assertManager` checks tracker.author
  // (src/tracker/pm-view.guard.ts).
  const canAllTasks = has(PERM.tracker.all_tasks);

  const tabs = useMemo<TrackerTab[]>(() => {
    const next: TrackerTab[] = [];
    // tracker.all_tasks is PM/Admin; tracker.author additionally covers ZM,
    // which is exactly the pair the backend's two guards accept.
    if (canAllTasks || canAuthor) next.push("allTasks");
    if (canFill || isManagerView) next.push("myTasks");   // own task list — fellows + managers
    next.push("blockers");
    if (canViewStudents) next.push("myStudents"); // own students list
    if (canAuthor) next.push("builder");                   // create only — managing lives in Tasks › Manage
    if (canAuthor) next.push("studentDetails");            // student additional details setup
    return next;
  }, [canAuthor, canFill, isManagerView, canAllTasks, canViewStudents]);

  // Task and tab navigation update the URL. Filter-only changes must not reset
  // the open task, while new deep links and browser history must restore it.
  const router = useRouter();
  const searchParams = useSearchParams();
  const deepLinkTask = searchParams.get("task");
  const deepLinkDrill = searchParams.get("drill");
  const deepLinkTab = searchParams.get("tab") as TrackerTab | null;
  // `?owner=` carries WHOSE rows a drilled grid is showing. Without it a copied grid
  // link would silently open the reader's own rows instead. The server validates the
  // id against the caller's staff scope, so an edited one is refused, not honoured.
  const deepLinkOwner = searchParams.get("owner");
  // Where the deep link came from, so "back" returns there instead of dropping the
  // user in a tracker list they never chose. Validated against internal dashboard
  // paths by getBackHref.
  const deepLinkFrom = searchParams.get("from");

  const [activeTab, setActiveTab] = useState<TrackerTab>(deepLinkTab ?? "myTasks");
  // One URL-backed filter state per filterable surface. Two surfaces would otherwise
  // fight over `status` and `q` in the same query string.
  const allTasksFilters = useUrlFilters(ALL_TASKS_URL_SPEC);
  const myTasksFilters = useUrlFilters(MY_TASKS_URL_SPEC);
  // Legacy `?view=zm|fellow` links predate the merged By-team drill and land there.
  const deepLinkView = searchParams.get("view");
  const initialView: "my" | "team" | "manage" =
    deepLinkView === "my" || deepLinkView === "manage" ? deepLinkView : "team";
  const [teamView, setTeamView] = useState<"my" | "team" | "manage">(initialView);
  const [sectionVersion, setSectionVersion] = useState(0);
  // The task open in the Tasks tab's Manage view (edit / archive / delete). Lives here so a
  // freshly-created task can land straight on its own detail from the New task tab.
  const [manageDetailId, setManageDetailId] = useState<string | null>(searchParams.get("manage"));
  // Manager overview: when a status card is clicked, show only the tasks in that state
  // (replacing the team roster) until cleared. Null = no filter, show the roster.
  const [overviewState, setOverviewState] = useState<TaskState | null>(null);
  const [fillTemplateId, setFillTemplateId] = useState<string | null>(deepLinkTask);
  // Set when a manager drills into a task from one fellow's list, so the grid scopes to that
  // fellow's rows instead of the manager's whole scope. Null = caller's own scope.
  const [fillFellowId, setFillFellowId] = useState<string | null>(deepLinkOwner);
  // Their name, carried alongside the id purely so the fill-on-behalf banner can say WHO the
  // manager is writing as. Not every drill-in surface knows the id AND the name, so it is
  // optional and the banner falls back to a generic phrase.
  const [fillFellowName, setFillFellowName] = useState<string | null>(null);
  // The task whose org-tree drill-down is open on the All Tasks tab. Null = task list.
  const [drillTask, setDrillTask] = useState<TrackerTaskSummaryRow | null>(null);
  // Set when "Assign task" is clicked on someone's task list: seeds the builder's audience with
  // that person so the author lands on a form already pointed at them. Cleared on tab change so
  // a later visit to the builder starts blank.
  const [assignPrefill, setAssignPrefill] = useState<TrackerAssignPrefill | null>(null);
  const assignTo = (person: { id: string; name: string }) => {
    selectTab("builder");
    setAssignPrefill({ targetType: "fellow", ids: [person.id], label: person.name });
  };
  const safeActiveTab = tabs.includes(activeTab) ? activeTab : tabs[0];

  const { data: templates = [], error: templatesError } = useTrackerTemplates();
  const drillTemplate = useTrackerTemplate(deepLinkDrill ?? undefined);
  const drillDefinition = drillTemplate.data?.template;
  const currentDrill = drillTask ?? (deepLinkDrill && drillDefinition ? {
    template_id: deepLinkDrill, name: drillDefinition.name, target_type: drillDefinition.target_type,
  } : null);
  const navigationKey = (params: { get: (key: string) => string | null }) =>
    JSON.stringify(["tab", "task", "owner", "from", "view", "manage", "drill"].map(key => params.get(key)));
  const urlKey = navigationKey(searchParams);
  const appliedUrlKey = useRef(urlKey);

  // In-app actions apply state immediately. URL changes from Back/Forward or a
  // different deep link apply it here; changing a filter leaves it alone.
  useEffect(() => {
    if (appliedUrlKey.current === urlKey) return;
    appliedUrlKey.current = urlKey;
    setActiveTab(deepLinkTab ?? "myTasks");
    setFillTemplateId(deepLinkTask);
    setFillFellowId(deepLinkOwner);
    setFillFellowName(null);
    setDrillTask(null);
    setAssignPrefill(null);
    setOverviewState(null);
    setManageDetailId(searchParams.get("manage"));
    setTeamView(initialView);
    setSectionVersion(v => v + 1);
  }, [urlKey, deepLinkTab, deepLinkTask, deepLinkOwner, initialView, searchParams]);

  function writeNavigation(params: URLSearchParams) {
    appliedUrlKey.current = navigationKey(params);
    router.push(`/dashboard/tracker?${params}`, { scroll: false });
  }

  function selectTab(tab: TrackerTab) {
    setActiveTab(tab);
    setFillTemplateId(null);
    setFillFellowId(null);
    setFillFellowName(null);
    setDrillTask(null);
    setManageDetailId(null);
    setOverviewState(null);
    setAssignPrefill(null);
    setTeamView("team");
    // Reselecting a tab also resets state held by its nested panels.
    setSectionVersion(v => v + 1);
    writeNavigation(new URLSearchParams({ tab }));
  }

  function openTask(id: string, owner?: string, ownerName?: string) {
    setFillTemplateId(id);
    setFillFellowId(owner ?? null);
    setFillFellowName(ownerName ?? null);
    if (owner && safeActiveTab === "myTasks") setTeamView("team");
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", safeActiveTab);
    params.set("task", id);
    if (owner && safeActiveTab === "myTasks") params.set("view", "team");
    owner ? params.set("owner", owner) : params.delete("owner");
    params.delete("from");
    params.delete("manage");
    writeNavigation(params);
  }

  function closeTask() {
    setFillTemplateId(null);
    setFillFellowId(null);
    setFillFellowName(null);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("task");
    params.delete("from");
    // Keep the owner so a team task returns to that person's list.
    writeNavigation(params);
  }

  function selectTeamView(view: "my" | "team" | "manage") {
    setTeamView(view);
    setManageDetailId(null);
    setSectionVersion(v => v + 1);
    writeNavigation(new URLSearchParams({ tab: "myTasks", view }));
  }

  function openManageDetail(id: string | null) {
    setManageDetailId(id);
    const params = new URLSearchParams({ tab: "myTasks", view: "manage" });
    if (id) params.set("manage", id);
    writeNavigation(params);
  }

  function openDrill(task: TrackerTaskSummaryRow | null) {
    setDrillTask(task);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", "allTasks");
    task ? params.set("drill", task.template_id) : params.delete("drill");
    writeNavigation(params);
  }

  const mine = useTrackerMineBlockers();
  const queue = useTrackerQueueBlockers();

  if (userLoading || permLoading) {
    return <TrackerLoading />;
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      {isManagerView && <PushNudge />}
      <header className="flex flex-col gap-4 border-b border-gray-200 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="mt-2 text-3xl font-semibold text-gray-950">{t(TRACKER_NAME)}</h1>
          <p className="mt-2 text-sm text-gray-500">
            {t("{role} workspace", { role: t(roleLabel(currentUser?.role.name, "Team")) })}
          </p>
        </div>
      </header>

      <nav className="flex gap-2 overflow-x-auto border-b border-gray-200" aria-label={t("{name} sections", { name: t(TRACKER_NAME) })}>
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => selectTab(tab)}
            aria-current={safeActiveTab === tab ? "page" : undefined}
            className={
              "flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition-colors " +
              (safeActiveTab === tab
                ? "border-teal-600 text-teal-700"
                : "border-transparent text-gray-500 hover:text-gray-900")
            }
          >
            <TabIcon tab={tab} />
            {t(tabLabels[tab])}
          </button>
        ))}
      </nav>

      <section key={sectionVersion}>
      {templatesError ? (
        <ErrorPanel message={templatesError instanceof Error ? t(templatesError.message) : t("Failed to load tracker.")} />
      ) : safeActiveTab === "allTasks" ? (
        <>
        {fillTemplateId && (
          <div className="flex flex-col gap-3">
            <BackFromTask
              from={deepLinkFrom}
              /* Only while still on the task the link sent us to — once the user picks a
                 different task inside the tracker, the origin is no longer where "back"
                 means, and the normal in-tracker back applies. */
              active={fillTemplateId === deepLinkTask}
              label={currentDrill ? t("Back to {name}", { name: currentDrill.name }) : t("Back to all tasks")}
              onStay={closeTask}
            />
            <GridPanel template={templates.find((tpl) => tpl.id === fillTemplateId) ?? null} canFill={canFill} canClear={canClear} canOverrideFill={canOverrideFill} owner={fillFellowId ? { id: fillFellowId, name: fillFellowName ?? t("this team member") } : null} />
          </div>
        )}
        {currentDrill ? (
          /* Stays mounted under an open grid so "Back" lands on the same ZM / in-charge list. */
          <div hidden={!!fillTemplateId}>
            <TaskBreakdown
              task={currentDrill}
              currentUserId={currentUser?.user.id ?? ""}
              role={roleCode}
              canNudge={canAuthor}
              canEnd={canAuthor}
              onBack={() => openDrill(null)}
              onOpenTask={openTask}
            />
          </div>
        ) : fillTemplateId ? null : deepLinkDrill ? (
          <div className="flex flex-col gap-3">
            <button type="button" onClick={() => openDrill(null)} className="self-start text-sm text-teal-700">{t("Back to all tasks")}</button>
            {drillTemplate.isLoading ? <TrackerLoading /> : <ErrorPanel message={t("Could not load this task.")} />}
          </div>
        ) : (
          <AllTasksPanel
            onOpenDrill={openDrill}
            onOpenTask={openTask}
            role={roleCode}
            filters={allTasksFilters}
          />
        )}
        </>
      ) : safeActiveTab === "myTasks" ? (
        fillTemplateId ? (
          <div className="flex flex-col gap-3">
            <BackFromTask
              from={deepLinkFrom}
              /* Only while still on the task the link sent us to — once the user picks a
                 different task inside the tracker, the origin is no longer where "back"
                 means, and the normal in-tracker back applies. */
              active={fillTemplateId === deepLinkTask}
              label={fillFellowId ? t("Back to team tasks") : t("Back to my tasks")}
              onStay={closeTask}
            />
            <GridPanel template={templates.find((tpl) => tpl.id === fillTemplateId) ?? null} canFill={canFill} canClear={canClear} canOverrideFill={canOverrideFill} owner={fillFellowId ? { id: fillFellowId, name: fillFellowName ?? t("this team member") } : null} />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {canAuthor ? (
              <>
              <OverviewStrip activeState={overviewState} onSelect={(s) => setOverviewState((prev) => (prev === s ? null : s))} />
              {overviewState ? (
                <OverviewFilteredTasks
                  state={overviewState}
                  onClear={() => setOverviewState(null)}
                  onOpen={openTask}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  {/* Two people-views in the pill group; "Manage tasks" sits apart because it is
                      a different axis — task definitions, not whose tasks — so it reads as a
                      tool, not a third way of listing people. */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
                      <button type="button" onClick={() => selectTeamView("my")} className={"rounded-md px-3 py-1.5 text-sm font-medium transition " + (teamView === "my" ? "bg-teal-600 text-white" : "text-gray-600 hover:text-gray-900")}>{t("My tasks")}</button>
                      <button type="button" onClick={() => selectTeamView("team")} className={"rounded-md px-3 py-1.5 text-sm font-medium transition " + (teamView === "team" ? "bg-teal-600 text-white" : "text-gray-600 hover:text-gray-900")}>{t("By team")}</button>
                    </div>
                    <button type="button" onClick={() => selectTeamView("manage")} aria-pressed={teamView === "manage"} className={"inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition " + (teamView === "manage" ? "border-teal-600 bg-teal-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}>
                      <Settings2 className="h-4 w-4" aria-hidden="true" /> {t("Manage tasks")}
                    </button>
                  </div>
                  {teamView === "manage" ? (
                    <ManageTasksPanel
                      canAuthor={canAuthor}
                      canShareExternally={has(PERM.tracker.share_external)}
                      canFill={canFill}
                      canClear={canClear}
                      canOverrideFill={canOverrideFill}
                      detailId={manageDetailId}
                      onDetailChange={openManageDetail}
                    />
                  ) : teamView === "my" ? (
                    <MyTasksList
                      filters={myTasksFilters}
                      onOpen={openTask}
                    />
                  ) : (
                    <TeamView onOpen={openTask} onAssign={canAuthor ? assignTo : undefined} initialOwnerId={deepLinkOwner} />
                  )}
                </div>
              )}
              </>
            ) : (
              <MyTasksList
                filters={myTasksFilters}
                onOpen={openTask}
              />
            )}
          </div>
        )
      ) : safeActiveTab === "blockers" ? (
        <BlockersPanel
          mine={mine.data ?? []}
          queue={queue.data ?? []}
          mineLoading={mine.isLoading}
          queueLoading={queue.isLoading}
          mineError={mine.error}
          queueError={queue.error}
          isManagerView={isManagerView}
          canClear={canClear}
        />
      ) : safeActiveTab === "studentDetails" ? (
        <div className="flex flex-col gap-4">
          <StudentFieldsManager canAuthor={canAuthor} />
        </div>
      ) : safeActiveTab === "myStudents" ? (
        <HierarchicalStudentsPanel />
      ) : (
        <NewTaskPanel
          canAuthor={canAuthor}
          canShareExternally={has(PERM.tracker.share_external)}
          prefill={assignPrefill}
          // Land the author on the task they just made — in the Tasks tab's Manage view, where
          // editing, archiving and deleting live.
          onCreated={(id) => {
            setAssignPrefill(null); setFillTemplateId(null); setFillFellowId(null); setFillFellowName(null);
            setManageDetailId(id); setTeamView("manage"); setOverviewState(null); setActiveTab("myTasks");
            writeNavigation(new URLSearchParams({ tab: "myTasks", view: "manage", manage: id }));
          }}
        />
      )}
      </section>
    </div>
  );
}

function TasksPanel({
  templates,
  loading,
  selectedId,
  onSelect,
}: {
  templates: TrackerTemplate[];
  loading: boolean;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const overview = useTrackerOverview();
  if (loading) return <TrackerLoading />;
  if (templates.length === 0) {
    return <EmptyPanel title={t("No tasks yet")} detail={t("Create your first one in the “New task” tab, then assign it to staff, schools, or students.")} />;
  }

  const perTask = new Map((overview.data?.perTask ?? []).map((p) => [p.template_id, p]));

  return (
    <div className="flex flex-col gap-4">
      <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-4 py-3 font-semibold">{t("Task")}</th>
                <th className="px-4 py-3 font-semibold">{t("Priority")}</th>
                <th className="px-4 py-3 font-semibold">{t("Due by")}</th>
                <th className="px-4 py-3 font-semibold">{t("Done")}</th>
                <th className="px-4 py-3 font-semibold">{t("Pending")}</th>
                <th className="px-4 py-3 font-semibold">{t("Blocked")}</th>
                <th className="px-4 py-3 font-semibold">{t("Overdue")}</th>
                <th className="px-4 py-3 font-semibold">{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((template) => {
                const c = perTask.get(template.id);
                return (
                  <tr
                    key={template.id}
                    onClick={() => onSelect(template.id)}
                    className={
                      "cursor-pointer border-t border-gray-100 transition-colors hover:bg-teal-50/50 " +
                      (template.id === selectedId ? "bg-teal-50" : "bg-white")
                    }
                  >
                    <td className="px-4 py-3 font-medium text-gray-950">{template.name}</td>
                    <td className="px-4 py-3"><span className="text-xs font-semibold capitalize text-gray-600">{t(template.priority)}</span></td>
                    <td className="px-4 py-3 text-gray-600">{template.deadline ? formatDate(template.deadline, t) : "—"}</td>
                    <td className="px-4 py-3 text-gray-700">{c?.done ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-700">{c?.pending ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-700">{c?.blocked ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-700">{c?.overdue ?? "—"}</td>
                    <td className="px-4 py-3">
                      <StatusPill label={t(TEMPLATE_STATUS_LABEL[template.status])} tone={template.status === "active" ? "green" : "gray"} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function NewTaskPanel({ canAuthor, canShareExternally, prefill, onCreated }: {
  canAuthor: boolean;
  /** Sharing outside the organisation is its own permission — see the builder. */
  canShareExternally: boolean;
  /** Audience carried in from an "Assign task" click, which also opens the builder. */
  prefill?: TrackerAssignPrefill | null;
  /** Called with the new task's id once it is created. */
  onCreated: (templateId: string) => void;
}) {
  return (
    <TrackerBuilder
      canShareExternally={canShareExternally}
      // Remount when the pre-selected audience changes — the builder only reads it on mount.
      key={prefill ? `prefill:${prefill.ids.join(",")}` : "blank"}
      canAuthor={canAuthor}
      prefill={prefill ?? undefined}
      onCreated={onCreated}
    />
  );
}

/** Tasks tab › Manage: every task the author can see (active or archived), opening into its
 *  detail — edit, archive, delete, share — and from there into its grid. This is where an
 *  existing task is managed; the New task tab only creates. */
function ManageTasksPanel({ canAuthor, canShareExternally, canFill, canClear, canOverrideFill, detailId, onDetailChange }: {
  canAuthor: boolean;
  /** Sharing outside the organisation is its own permission — see the builder. */
  canShareExternally: boolean;
  canFill: boolean;
  canClear: boolean;
  /** tracker.fill.override. Passed here too, so a task's own grid behaves like every other
   *  route into it — the ROW's capabilities decide whether the control is usable. */
  canOverrideFill: boolean;
  /** The open task, or null for the list. Owned by the page so creation can land here. */
  detailId: string | null;
  onDetailChange: (id: string | null) => void;
}) {
  const t = useT();
  const [listView, setListView] = useState<"active" | "archived">("active");
  const { data: templates = [], isLoading } = useTrackerTemplates(listView === "archived" ? "archived" : undefined);
  const [gridId, setGridId] = useState<string | null>(null);

  const tabCls = (on: boolean) =>
    "rounded-md px-3 py-1.5 text-sm font-medium transition " + (on ? "bg-teal-600 text-white" : "text-gray-600 hover:text-gray-900");

  if (gridId) {
    return (
      <div className="flex flex-col gap-3">
        <button type="button" onClick={() => setGridId(null)} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Back to task")}
        </button>
        <GridPanel template={templates.find((tpl) => tpl.id === gridId) ?? null} canFill={canFill} canClear={canClear} canOverrideFill={canOverrideFill} embedded />
      </div>
    );
  }
  if (detailId) {
    return (
      <TaskDetailRoute
        templateId={detailId}
        fallback={templates.find((tpl) => tpl.id === detailId) ?? null}
        canAuthor={canAuthor}
        canShareExternally={canShareExternally}
        onBack={() => onDetailChange(null)}
        onOpenGrid={() => setGridId(detailId)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="inline-flex self-start rounded-lg border border-gray-200 bg-white p-1">
        <button type="button" onClick={() => setListView("active")} className={tabCls(listView === "active")}>{t("Active")}</button>
        <button type="button" onClick={() => setListView("archived")} className={tabCls(listView === "archived")}>{t("Ended")}</button>
      </div>
      <TasksPanel templates={templates} loading={isLoading} selectedId={undefined} onSelect={onDetailChange} />
    </div>
  );
}

/** Opens one task by id. Resolving from the detail endpoint (not the cached list) means a
 *  freshly-created task — including a draft — opens right away, before the list refetch lands. */
function TaskDetailRoute({
  templateId,
  fallback,
  canAuthor,
  canShareExternally,
  onBack,
  onOpenGrid,
}: {
  templateId: string;
  fallback: TrackerTemplate | null;
  canAuthor: boolean;
  /** Sharing outside the organisation is its own permission — see the builder. */
  canShareExternally: boolean;
  onBack: () => void;
  onOpenGrid: () => void;
}) {
  const t = useT();
  const { data, isLoading, error } = useTrackerTemplate(templateId);
  const template = data?.template ?? fallback;

  if (!template) {
    if (isLoading) return <TrackerLoading />;
    return (
      <div className="flex flex-col gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Back to tasks")}
        </button>
        <ErrorPanel message={error instanceof Error ? t(error.message) : t("Could not open that task.")} />
      </div>
    );
  }

  return <TaskDetail template={template} canAuthor={canAuthor} canShareExternally={canShareExternally} onBack={onBack} onOpenGrid={onOpenGrid} />;
}

/** Global strip: counts TASKS (not records) bucketed by each task's rolled-up state.
 *  Cards are filter toggles — clicking one shows only that state's tasks below. */
function OverviewStrip({ activeState, onSelect }: { activeState: TaskState | null; onSelect: (s: TaskState) => void }) {
  const overview = useTrackerOverview();
  const counts: StateCounts = { done: 0, pending: 0, blocked: 0, overdue: 0 };
  for (const task of overview.data?.perTask ?? []) {
    const state = rollupFromCounts(task); // null for a task with no records in scope — skip it
    if (state) counts[state] += 1;
  }
  return <StatusCards counts={counts} activeState={activeState} onSelect={onSelect} />;
}

/** Tasks whose rolled-up state matches the clicked overview card. Program-wide for PM/Admin,
 *  team-wide for a ZM — both come from the same overview endpoint, so counts match the card
 *  exactly. Opening a task drills into its whole-scope grid. */
function OverviewFilteredTasks({
  state,
  onOpen,
  onClear,
}: {
  state: TaskState;
  onOpen: (templateId: string) => void;
  onClear: () => void;
}) {
  const t = useT();
  const overview = useTrackerOverview();
  const meta = TASK_STATE_META[state];
  const tasks = (overview.data?.perTask ?? []).filter((row) => rollupFromCounts(row) === state);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-gray-950">{t("{status} tasks", { status: t(meta.label) })}</h3>
        <button type="button" onClick={onClear} className="inline-flex items-center gap-1 text-sm font-medium text-gray-600 hover:text-gray-900">
          <X className="h-4 w-4" aria-hidden="true" /> {t("Clear filter")}
        </button>
      </div>
      {overview.isLoading ? (
        <TrackerLoading />
      ) : tasks.length === 0 ? (
        <EmptyPanel title={t("No {status} tasks", { status: t(meta.label).toLowerCase() })} detail={t("Nothing matches this status right now.")} />
      ) : (
        <ul className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          {tasks.map((task) => {
            const total = task.done + task.pending + task.blocked + task.overdue;
            return (
              <li key={task.template_id}>
                <button
                  type="button"
                  onClick={() => onOpen(task.template_id)}
                  className="flex w-full items-center justify-between gap-3 border-b border-gray-100 px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-teal-50/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-950">{task.name}</p>
                    <p className="mt-0.5 text-xs text-gray-500">{t.n(total, "{done}/{total} done · {count} target", "{done}/{total} done · {count} targets", { done: task.done, total })}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusPill label={t(meta.label)} tone={meta.tone} />
                    <ChevronRight className="h-4 w-4 text-gray-400" aria-hidden="true" />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * The back control above a task's grid.
 *
 * Arriving from another page (a student profile, say) and arriving from the tracker's
 * own list are different journeys, so "back" cannot be one fixed destination: it either
 * leaves for where the link came from, or clears the task and stays.
 */
function BackFromTask({
  from,
  active,
  label,
  onStay,
}: {
  from: string | null;
  active: boolean;
  label: string;
  onStay: () => void;
}) {
  const t = useT();
  const className =
    "inline-flex items-center gap-1.5 self-start text-sm font-medium text-gray-600 hover:text-gray-900";
  if (active && from) {
    const href = getBackHref(from, "");
    if (href) {
      return (
        <Link href={href} className={className}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Back")}
        </Link>
      );
    }
  }
  return (
    <button type="button" onClick={onStay} className={className}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {label}
    </button>
  );
}

const GRID_PAGE_SIZE = 50;

function GridPanel({
  template,
  grid: gridProp,
  embedded,
  loading: loadingProp,
  error: errorProp,
  canFill,
  canClear,
  canOverrideFill = false,
  owner = null,
}: {
  template: TrackerTemplate | null;
  grid?: TrackerGrid | undefined;
  /** Set where this grid is embedded in another view and must not own the URL. */
  embedded?: boolean;
  loading?: boolean;
  error?: unknown;
  canFill: boolean;
  canClear: boolean;
  /** Drilled into another person's rows (a manager reviewing a fellow). */
  /** May the viewer take those rows over and fill them in the owner's name? */
  canOverrideFill?: boolean;
  /** Who those rows belong to, for the fill-on-behalf banner. */
  owner?: { id: string; name: string } | null;
}) {
  const t = useT();
  const perms = usePermissions();
  const [offset, setOffset] = useState(0);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(GRID_PAGE_SIZE);
  const [serverFilters, setServerFilters] = useState<{ q?: string; status?: string; state?: string; district?: string; schoolId?: string }>({});

  const templateId = template?.id;
  const ownerId = owner?.id;
  useEffect(() => {
    setOffset(0);
  }, [templateId, ownerId, pageSize, serverFilters.q, serverFilters.status, serverFilters.state, serverFilters.district, serverFilters.schoolId]);

  const query = useTrackerGrid(
    gridProp ? undefined : templateId,
    ownerId,
    { limit: pageSize, offset, ...serverFilters },
  );
  const grid = gridProp ?? query.data;
  const loading = loadingProp ?? query.isLoading;
  const error = errorProp ?? query.error;

  const canOverrideGeo = perms.has(PERM.tracker.geo_override);
  const canGrantExtension = perms.has(PERM.tracker.extension_grant);
  // Managers only. A doer already has the fill template download; the export is the
  // reporting pull, and it carries every row plus its audit trail.
  const canExport = perms.has(PERM.tracker.author) || perms.has(PERM.tracker.admin)
    || perms.has(PERM.tracker.blocker_clear);
  if (!template) return <EmptyPanel title={t("No task selected")} detail={t("Choose a task type to view rows.")} />;
  if (loading && !grid) return <TrackerLoading />;
  if (error) return <ErrorPanel message={error instanceof Error ? t(error.message) : t("Failed to load grid.")} />;
  const hasActiveServerFilter = Boolean(
    serverFilters.q || serverFilters.status || serverFilters.state || serverFilters.district || serverFilters.schoolId,
  );
  // A repeating task keeps its list (and the earlier-day picker) even when today has no rows —
  // e.g. after its end date — so past days stay viewable and exportable.
  if (!grid || (grid.rows.length === 0 && !hasActiveServerFilter && !template.recurrence_frequency))
    return <EmptyPanel title={t("No rows")} detail={t("Assigned rows will appear here.")} />;

  return (
    <GridPanelBody
      template={template} grid={grid} embedded={embedded}
      canFill={canFill} canClear={canClear}
      canOverrideGeo={canOverrideGeo} canGrantExtension={canGrantExtension}
      canOverrideFill={canOverrideFill} canExport={canExport} owner={owner}
      offset={offset} onPageChange={setOffset}
      pageSize={pageSize} onPageSizeChange={(n) => setPageSize(n as 25 | 50 | 100)}
      fetching={query.isFetching}
      onServerFiltersChange={setServerFilters}
    />
  );
}

/** Split out so the filter hooks run unconditionally, after GridPanel's early returns. */
function GridPanelBody({
  template, grid, filters, canFill, canClear,
  canOverrideGeo, canGrantExtension, canOverrideFill, canExport, owner, embedded,
  offset = 0, onPageChange, pageSize = GRID_PAGE_SIZE, onPageSizeChange, fetching = false, onServerFiltersChange,
}: {
  template: TrackerTemplate;
  grid: TrackerGrid;
  filters?: GridFilterControls;
  canFill: boolean;
  canClear: boolean;
  canOverrideGeo: boolean;
  canGrantExtension: boolean;
  canOverrideFill: boolean;
  canExport: boolean;
  owner: { id: string; name: string } | null;
  /** True where this grid is not the page's main surface and must not own the URL. */
  embedded?: boolean;
  offset?: number;
  onPageChange?: (nextOffset: number) => void;
  pageSize?: number;
  onPageSizeChange?: (nextSize: number) => void;
  fetching?: boolean;
  onServerFiltersChange?: (next: { q?: string; status?: string; state?: string; district?: string; schoolId?: string }) => void;
}) {
  const t = useT();
  const spec = useMemo(
    () => gridFilterSpec(grid.rows, grid.columns, template, t, grid.facets),
    [grid.rows, grid.columns, template, t, grid.facets],
  );
  // Built here, not by the page: the value filters are derived from THIS template's
  // columns, so only this component knows the full key set to read out of the URL.
  const urlFilters = useUrlFilters(spec);
  const local = useLocalFilters();
  const f = filters ?? (embedded ? local : urlFilters);
  const statusFilter = (f.state.status ?? "") as TaskState | "";
  const qVal = typeof f.state.q === "string" ? f.state.q.trim() : "";
  const stateVal = typeof f.state.state === "string" ? f.state.state.trim() : "";
  const districtVal = typeof f.state.district === "string" ? f.state.district.trim() : "";
  const schoolVal = typeof f.state.schoolId === "string" ? f.state.schoolId.trim() : "";

  useEffect(() => {
    onServerFiltersChange?.({
      q: qVal || undefined,
      status: statusFilter || undefined,
      state: stateVal || undefined,
      district: districtVal || undefined,
      schoolId: schoolVal || undefined,
    });
  }, [qVal, statusFilter, stateVal, districtVal, schoolVal, onServerFiltersChange]);

  const isServerPaginated = grid.total !== undefined;

  // When server-paginated, q/status/state/district/schoolId are already filtered in SQL;
  // any remaining client-only dynamic field filters still apply to the current page.
  const beforeStatus = useMemo(
    () => (isServerPaginated ? grid.rows : applyFilters(grid.rows, spec, f.state)),
    [isServerPaginated, grid.rows, spec, f.state],
  );
  const visibleRows = useMemo(
    () => (isServerPaginated || !statusFilter
      ? beforeStatus
      : beforeStatus.filter((r) => taskStateFromLifecycle(r.lifecycle) === statusFilter)),
    [isServerPaginated, beforeStatus, statusFilter],
  );

  // Per-task breakdown of THIS task's targets. Skipped for a single-target task (1/0/0/0 is noise).
  const counts = useMemo(() => {
    if (grid.counts) {
      const c = grid.counts;
      const totalAll = c.done + c.not_started + c.in_progress + c.overdue + c.blocked;
      if (totalAll <= 1) return null;
      return { done: c.done, pending: c.not_started + c.in_progress, overdue: c.overdue, blocked: c.blocked };
    }
    return grid.rows.length > 1 ? countByTaskState(beforeStatus.map((r) => r.lifecycle)) : null;
  }, [grid.counts, grid.rows.length, beforeStatus]);

  return (
    <div className="flex flex-col gap-4">
      {counts && (
        <StatusCards
          counts={counts}
          activeState={statusFilter || null}
          onSelect={(s) => f.set({ status: statusFilter === s ? undefined : s })}
        />
      )}
      <TrackerEditableGrid
        // One instance per task and person: a picked earlier day never carries over.
        key={`${template.id}:${owner?.id ?? ""}`}
        template={template}
        visibleRows={visibleRows}
        statusFilter={statusFilter}
        onStatusFilterChange={(s) => f.set({ status: s || undefined })}
        filterBar={(
          <FilterBar
            spec={spec as never} state={f.state} set={f.set}
            clear={f.clear} activeCount={f.activeCount}
            primaryKeys={["q"]}
          />
        )}
        grid={grid}
        canFill={canFill}
        canClear={canClear}
        pagination={
          onPageChange && grid.total !== undefined
            ? { total: grid.total, limit: grid.limit ?? pageSize, offset, onPageChange, onPageSizeChange, loading: fetching }
            : undefined
        }
        canOverrideGeo={canOverrideGeo}
        canGrantExtension={canGrantExtension}
        canOverrideFill={canOverrideFill}
        canExport={canExport}
        owner={owner}
      />
    </div>
  );
}

function BlockersPanel({
  mine,
  queue,
  mineLoading,
  queueLoading,
  mineError,
  queueError,
  isManagerView,
  canClear,
}: {
  mine: TrackerBlocker[];
  queue: TrackerBlocker[];
  mineLoading: boolean;
  queueLoading: boolean;
  mineError: unknown;
  queueError: unknown;
  isManagerView: boolean;
  canClear: boolean;
}) {
  const t = useT();
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <BlockerList title={t("Raised by me")} blockers={mine} loading={mineLoading} error={mineError} canClear={canClear} onOpen={setOpenId} />
        {isManagerView && (
          <BlockerList title={t("Needs my attention")} blockers={queue} loading={queueLoading} error={queueError} canClear={canClear} onOpen={setOpenId} />
        )}
      </div>
      {openId && <BlockerDrawer blockerId={openId} canClear={canClear} onClose={() => setOpenId(null)} />}
    </>
  );
}

function BlockerList({
  title,
  blockers,
  loading,
  error,
  canClear,
  onOpen,
}: {
  title: string;
  blockers: TrackerBlocker[];
  loading: boolean;
  error: unknown;
  canClear: boolean;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const clear = useClearTrackerBlocker();
  if (loading) return <TrackerLoading />;
  if (error) return <ErrorPanel message={error instanceof Error ? t(error.message) : t("Failed to load blockers.")} />;

  return (
    <section className="rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-100 px-4 py-3">
        <h2 className="text-base font-semibold text-gray-950">{title}</h2>
      </div>
      {blockers.length === 0 ? (
        <p className="px-4 py-8 text-sm text-gray-500">{t("No blockers.")}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {blockers.map((blocker) => (
            <li
              key={blocker.id}
              onClick={() => onOpen(blocker.id)}
              className="flex cursor-pointer items-start justify-between gap-3 px-4 py-3 hover:bg-gray-50"
            >
              <div>
                {blocker.task_name && (
                  <p className="text-xs font-medium text-teal-700">
                    {blocker.task_name}{blocker.target_name ? ` · ${blocker.target_name}` : ""}
                  </p>
                )}
                <p className="text-sm font-medium text-gray-950">{blocker.text}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {t("Raised {date}", { date: formatDate(blocker.raised_at, t) })}
                  {blocker.escalated_to_pm_at ? ` ${t("· escalated to PM")}` : blocker.escalated_to_zm_at ? ` ${t("· escalated to ZM")}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onOpen(blocker.id); }}
                  className="rounded-md border border-teal-300 bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-100"
                >
                  {t("Respond")}
                </button>
                {canClear && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); clear.mutate(blocker.id); }}
                    disabled={clear.isPending}
                    className="rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {t("Clear")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}


function StatusPill({ label, tone }: { label: string; tone: "green" | "gray" | "red" | "amber" }) {
  const toneClass = {
    green: "bg-emerald-50 text-emerald-700",
    gray: "bg-gray-100 text-gray-700",
    red: "bg-red-50 text-red-700",
    amber: "bg-amber-50 text-amber-700",
  }[tone];
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${toneClass}`}>{label}</span>;
}

function BlockerDrawer({ blockerId, canClear, onClose }: { blockerId: string; canClear: boolean; onClose: () => void }) {
  const { data, isLoading, error } = useBlockerThread(blockerId);
  const comment = useAddBlockerComment();
  const clear = useClearTrackerBlocker();
  const t = useT();
  const [text, setText] = useState("");

  async function send() {
    if (!text.trim()) return;
    await comment.mutateAsync({ blockerId, text: text.trim() });
    setText("");
  }

  const blocker = data?.blocker;
  const open = blocker?.status === "open";

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t("Blocker")}>
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h3 className="text-base font-semibold text-gray-950">{t("Blocker")}</h3>
          <button type="button" onClick={onClose} aria-label={t("Close")} className="rounded p-1 text-gray-400 hover:text-gray-700"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>
        {isLoading ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
        ) : error || !blocker ? (
          <p className="p-4 text-sm text-red-700">{error instanceof Error ? t(error.message) : t("Failed to load.")}</p>
        ) : (
          <>
            <div className="border-b border-gray-100 px-4 py-3">
              {blocker.task_name && (
                <p className="text-xs font-medium text-teal-700">
                  {blocker.task_name}{blocker.target_name ? ` · ${blocker.target_name}` : ""}
                </p>
              )}
              <p className="mt-0.5 text-sm font-medium text-gray-950">{blocker.text}</p>
              <p className="mt-1 text-xs text-gray-500">
                {t("Raised by {name}", { name: blocker.raised_by_name ?? t("someone") })} · {formatDate(blocker.raised_at, t)}
                {blocker.escalated_to_pm_at ? ` ${t("· escalated to PM")}` : blocker.escalated_to_zm_at ? ` ${t("· escalated to ZM")}` : ""}
                {blocker.status === "cleared" ? ` ${t("· cleared")}` : ""}
              </p>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3">
              <ol className="flex flex-col gap-3">
                {data!.events.map((ev) => (
                  <li key={ev.id} className="flex gap-3">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal-500" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-sm text-gray-900">{describeBlockerEvent(ev, t)}</p>
                      <p className="mt-0.5 text-xs text-gray-500">{ev.actor_name ? `${ev.actor_name} · ` : ""}{formatDate(ev.at, t)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="border-t border-gray-100 p-3">
              {open ? (
                <>
                  <div className="flex items-end gap-2">
                    <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={t("How can this be cleared? Write a response…")} className="flex-1 rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-teal-500" />
                    <button type="button" onClick={send} disabled={comment.isPending || !text.trim()} className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                      {comment.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />} {t("Send")}
                    </button>
                  </div>
                  {canClear && (
                    <button type="button" onClick={() => clear.mutate(blocker.id, { onSuccess: onClose })} disabled={clear.isPending} className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                      {t("Mark cleared")}
                    </button>
                  )}
                </>
              ) : (
                <p className="text-sm text-gray-500">{t("This blocker is cleared.")}</p>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function describeBlockerEvent(ev: TrackerEvent, t: Translate): string {
  const d = ev.detail as Record<string, unknown>;
  switch (ev.event_type) {
    case "blocker_raised": return t('Flagged stuck: "{text}"', { text: String(d.text ?? "") });
    case "blocker_comment": return String(d.text ?? "");
    case "blocker_escalated": return t("Escalated to {role}", { role: t(roleLabel(d.to_role as string | null, "manager")) });
    case "blocker_cleared": return t("Blocker cleared");
    default: return ev.event_type;
  }
}

function TabIcon({ tab }: { tab: TrackerTab }) {
  const props = { className: "h-4 w-4", "aria-hidden": true };
  if (tab === "allTasks") return <LayoutList {...props} />;
  if (tab === "myTasks") return <Table2 {...props} />;
  if (tab === "blockers") return <AlertCircle {...props} />;
  if (tab === "myStudents") return <GraduationCap {...props} />;
  if (tab === "studentDetails") return <Users {...props} />;
  return <PencilRuler {...props} />;
}

function TrackerLoading() {
  return (
    <div className="flex min-h-40 items-center justify-center rounded-lg border border-gray-200 bg-white">
      <Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" />
    </div>
  );
}

function ErrorPanel({ message }: { message: string }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-red-100 bg-red-50 px-5 text-center">
      <AlertCircle className="h-6 w-6 text-red-600" aria-hidden="true" />
      <p className="text-sm font-medium text-red-800">{message}</p>
    </div>
  );
}

function EmptyPanel({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-5 text-center">
      <CheckCircle2 className="h-6 w-6 text-gray-400" aria-hidden="true" />
      <p className="text-sm font-semibold text-gray-950">{title}</p>
      <p className="text-sm text-gray-500">{detail}</p>
    </div>
  );
}

function formatDate(value: string, t: Translate): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(t.dateLocale(undefined), { day: "2-digit", month: "short", year: "numeric" });
}

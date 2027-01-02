"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Clock, Download, ExternalLink, FileUp, Loader2, Save, ShieldAlert, UserCog, X } from "lucide-react";
import {
  useClearTrackerBlocker,
  useRaiseTrackerBlocker,
  useRecordGeoVerification,
  useSaveTrackerBatch,
  useSaveTrackerBatchOnBehalf,
  useTemplateGeoVerifications,
  useTrackerRecordHistory,
} from "@/lib/queries/tracker";
import { fetchTaskExport, getTaskPeriods, getTrackerGrid } from "@/lib/tracker-api";
import type { TrackerBatchEdit, TrackerEvent, TrackerGrid, TrackerGridRow, TrackerTemplate } from "@/lib/tracker-api";
import { TASK_STATE_META, TASK_STATE_ORDER, type TaskState } from "@/lib/tracker-status";
import { IN_CHARGE, roleLabel } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import { msg, type Translate } from "@/lib/i18n/core";
import { RecordProofs } from "./record-proofs";
import { ExtensionPanel } from "./extension-panel";
import { PeriodHistory } from "./period-history";
import { GeoStatusChip, GeoVerificationModal } from "./geo-verification-modal";
import { StudentDetailsForm } from "./student-details-form";
import { displayCellValue as display, trackerLinkHref } from "@/lib/tracker-value";
import { groupEditsByAuthority, rowAuthority } from "@/lib/tracker-authority";
import { TrackerBulkUploadPanel } from "./tracker-bulk-upload-panel";

type RowDraft = { values: Record<string, unknown>; status?: string };

/** Is this draft still exactly what was sent? Values are flat scalars from the cell editors,
 *  so a key-by-key comparison is the whole test. */
function sameDraft(draft: RowDraft, sent: TrackerBatchEdit): boolean {
  if (draft.status !== sent.status) return false;
  const sentValues = sent.values ?? {};
  const keys = new Set([...Object.keys(draft.values), ...Object.keys(sentValues)]);
  for (const key of keys) if (draft.values[key] !== sentValues[key]) return false;
  return true;
}

const menuClass = "absolute right-0 top-full z-30 mt-1 w-64 rounded-md border border-gray-200 bg-white py-1 shadow-lg";
const menuItemClass = "flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-xs hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50";

/** Records and the event log are separate downloads; one format picker serves both. */
const EXPORT_ITEMS = [
  { part: "records", label: msg("Records") },
  { part: "history", label: msg("History") },
] as const;

export function TrackerEditableGrid({
  template,
  grid: currentGrid,
  canFill: canFillProp,
  canClear: canClearProp,
  statusFilter = "",
  onStatusFilterChange,
  visibleRows: visibleRowsProp,
  filterBar,
  canOverrideGeo: canOverrideGeoProp = false,
  canGrantExtension: canGrantExtensionProp = false,
  canOverrideFill: canOverrideFillProp = false,
  canExport = false,
  owner = null,
  pagination,
}: {
  template: TrackerTemplate;
  grid: TrackerGrid;
  canFill: boolean;
  canClear: boolean;
  /** 4-state status filter shared with the card strip above the grid. */
  statusFilter?: TaskState | "";
  onStatusFilterChange?: (state: TaskState | "") => void;
  /** The rows the active filters admit. `grid.rows` stays the WHOLE set: the
   *  school-verification map, the override count and the full export all describe
   *  the task, not the current view, and quietly narrowing them would understate
   *  how much work is really there. */
  visibleRows?: TrackerGridRow[];
  /** The filter row itself, owned by the panel above so the status cards can count
   *  the same set the table shows. */
  filterBar?: React.ReactNode;
  /** May the viewer accept an out-of-range verification? */
  canOverrideGeo?: boolean;
  /** May the viewer reopen an overdue row with a dated extension? */
  canGrantExtension?: boolean;
  /** May the viewer fill these rows in the doer's name? (tracker.fill.override, and the
   *  doer must be below them — the server checks both again.) */
  canOverrideFill?: boolean;
  /** May the viewer download the whole task as a file? Managers only: it is the one
   *  control here that hands over every row at once rather than a screenful. */
  canExport?: boolean;
  /** The person whose rows these are, when drilled in. Names the banner and resets
   *  override mode when the manager switches to someone else. */
  owner?: { id: string; name: string } | null;
  pagination?: {
    total: number;
    limit: number;
    offset: number;
    onPageChange: (nextOffset: number) => void;
    onPageSizeChange?: (nextSize: number) => void;
    loading?: boolean;
  };
}) {
  const t = useT();
  // A repeating task shows its current period; a past one can be picked to look at (and
  // export) read-only. "" = current. Fetched here, not through the page's grid query, so
  // every screen that renders this grid gets the picker without new plumbing.
  const [periods, setPeriods] = useState<string[] | null>(null);
  const [viewPeriod, setViewPeriod] = useState("");
  const [pastGrid, setPastGrid] = useState<TrackerGrid | null>(null);
  const [pastOffset, setPastOffset] = useState(0);
  const viewingPast = viewPeriod !== "";
  const grid: TrackerGrid = useMemo(
    () => (viewingPast ? (pastGrid ?? { columns: currentGrid.columns, rows: [] }) : currentGrid),
    [viewingPast, pastGrid, currentGrid],
  );
  // An earlier period is read-only everywhere: every control that writes is off, not just
  // the cells — proofs, blockers, extensions, geo overrides, student details included.
  const canFill = canFillProp && !viewingPast;
  const canOverrideFill = canOverrideFillProp && !viewingPast;
  const canClear = canClearProp && !viewingPast;
  const canOverrideGeo = canOverrideGeoProp && !viewingPast;
  const canGrantExtension = canGrantExtensionProp && !viewingPast;
  const activeLimit = pagination?.limit ?? 50;
  function loadPeriods() {
    if (template.recurrence_frequency && periods === null)
      getTaskPeriods(template.id).then(setPeriods).catch(() => setPeriods([]));
  }
  useEffect(() => {
    if (!viewPeriod) return;
    let cancelled = false;
    getTrackerGrid(template.id, owner?.id, viewPeriod, { limit: activeLimit, offset: pastOffset })
      .then((g) => { if (!cancelled) setPastGrid(g); })
      .catch(() => { if (!cancelled) setPastGrid({ columns: currentGrid.columns, rows: [] }); });
    return () => { cancelled = true; };
  }, [viewPeriod, pastOffset, activeLimit, template.id, owner?.id, currentGrid.columns]);

  function pickPeriod(p: string) {
    setViewPeriod(p);
    setPastGrid(null);
    setPastOffset(0);
  }
  const activePagination = viewingPast && pastGrid && pastGrid.total !== undefined
    ? {
        total: pastGrid.total,
        limit: pastGrid.limit ?? activeLimit,
        offset: pastOffset,
        onPageChange: (nextOffset: number) => setPastOffset(nextOffset),
        loading: false,
      }
    : (!viewingPast ? pagination : undefined);
  // Unfiltered by default: a grid rendered without a filter set shows all its rows. The
  // filters above describe the current period, so a past one shows every row.
  const visibleRows = viewingPast ? grid.rows : (visibleRowsProp ?? grid.rows);
  const save = useSaveTrackerBatch();
  const saveOnBehalf = useSaveTrackerBatchOnBehalf();
  const raise = useRaiseTrackerBlocker();
  const clear = useClearTrackerBlocker();
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  // Filling in someone else's name is a deliberate mode, never the default: a manager
  // drills in to LOOK far more often than to write, and a stray keystroke must not
  // silently become a completion in a fellow's name. Holding the reason here also means
  // one prompt per session rather than one per row.
  const [onBehalf, setOnBehalf] = useState<{ reason: string } | null>(null);
  const [reasonPrompt, setReasonPrompt] = useState<string | null>(null);
  const [blockerText, setBlockerText] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // One pending state for the whole operation: a save may now be several requests.
  const [saving, setSaving] = useState(false);
  const [historyRecordId, setHistoryRecordId] = useState<string | null>(null);
  // Open the "Additional Student Details" form for a student-target row.
  const [detailsStudent, setDetailsStudent] = useState<{ id: string; name: string } | null>(null);
  const isStudentTarget = template.target_type === "student";
  const onBehalfMode = Boolean(onBehalf);
  const doneStatus = template.completion_style === "workflow" ? (template.done_status ?? "done") : "done";

  // An override fills outstanding work AND corrects finished work — the server accepts both,
  // flagging the latter as a correction in the history. Reads the SERVER status, never the
  // draft, so the hint reflects what the save will actually be recorded as.
  const rowComplete = (row: TrackerGridRow) => row.status === doneStatus;
  const overridableRows = grid.rows.filter((r) => rowAuthority(r).override);
  const outstandingCount = overridableRows.filter((r) => !rowComplete(r)).length;

  // Authority is a property of the ROW, not of the route that reached this grid. The server
  // sends it per row because its view scope is deliberately wider than its fill scope: a
  // manager supervises rows they may not fill, and offering the ordinary controls on those
  // rows is what produced the "out of scope" error on save.
  const authorityOf = (row: TrackerGridRow) =>
    viewingPast ? { ...rowAuthority(row), self: false, override: false, evidence: false, blocker: false } : rowAuthority(row);
  /** A row whose capabilities are missing came from a payload older than this contract. */
  const staleAuthority = grid.rows.some((r) => !authorityOf(r).known);
  /** Per row: an on-behalf session may only touch outstanding rows the viewer may override. */
  const overridingRow = (row: TrackerGridRow) => onBehalfMode && authorityOf(row).override;
  const canEditRow = (row: TrackerGridRow) =>
    (canFill && authorityOf(row).self) || overridingRow(row);
  /** Does the viewer own ANY row here? Gates the doer-only menus (proofs, bulk round trip). */
  const anyOwnRow = canFill && grid.rows.some((r) => authorityOf(r).evidence);
  /** May the viewer save anything the ordinary way? Wider than `anyOwnRow`: an admin fills a
   *  row they do not own, and would otherwise get editable cells with no Save button. */
  const anyOrdinaryFill = canFill && grid.rows.some((r) => authorityOf(r).self);
  /** Everyone whose rows this grid may fill on behalf of — a drill-in has exactly one. */
  const overrideDoers = useMemo(() => {
    const names = new Map<string, string>();
    for (const r of grid.rows) {
      if (rowAuthority(r).override && r.doer_id) names.set(r.doer_id, r.doer_name ?? t("a team member"));
    }
    return names;
  }, [grid.rows, t]);
  const sessionLabel = owner?.name
    ?? (overrideDoers.size === 1 ? [...overrideDoers.values()][0] : t("{count} team members", { count: overrideDoers.size }));
  /** Only the on-behalf drafts are discarded by Exit; own-row work survives it. */
  const overrideDirtyCount = Object.entries(drafts).filter(([id, d]) => {
    if (!(Object.keys(d.values).length > 0 || d.status !== undefined)) return false;
    const row = grid.rows.find((r) => r.record_id === id);
    return row ? rowAuthority(row).override : false;
  }).length;

  // Switching to another person or another task ends the session: its reason described the
  // rows that were on screen when it was given, and must not follow the manager elsewhere.
  useEffect(() => {
    setOnBehalf(null);
    setReasonPrompt(null);
    setDrafts({});
  }, [template.id, owner?.id]);
  const canOpenDetails = (row: TrackerGridRow): row is TrackerGridRow & { target_id: string } =>
    authorityOf(row).evidence && isStudentTarget && Boolean(row.target_id);
  const [proofReady, setProofReady] = useState<Record<string, boolean>>({});
  const requiresProof = template.require_photo || template.require_location;
  // Shared school-visit verification: ONE per school, consumed by every row for that
  // school. Fetched once here (React Query dedupes with the panel's own read) so the
  // done control can show why a row is blocked. The server remains authoritative.
  const requiresGeo = Boolean(template.require_geo_verification);
  const geoQuery = useTemplateGeoVerifications(template.id, requiresGeo);
  const geoAcceptedSchools = useMemo(() => {
    // One verification exists per (template, period, school, DOER). Keying by school alone
    // would let one In-Charge's visit photo complete another In-Charge's row — invisible
    // until a grid mixes doers, which per-row authority now makes ordinary.
    const accepted = new Set<string>();
    for (const v of geoQuery.data ?? []) if (v.accepted) accepted.add(`${v.school_id}::${v.doer_id}`);
    return accepted;
  }, [geoQuery.data]);
  const geoAccepted = (row: TrackerGridRow) =>
    Boolean(row.school_id && row.doer_id && geoAcceptedSchools.has(`${row.school_id}::${row.doer_id}`));
  // The verification dialog: opened from the toolbar chip (browse/replace a photo) or
  // by the gate itself, when a row cannot reach done without its school verified.
  const [geoModal, setGeoModal] = useState<{ schoolId: string | null; blocking: boolean } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [exporting, setExporting] = useState<"records" | "history" | null>(null);
  const [exportFormat, setExportFormat] = useState<"csv" | "xlsx">("csv");
  // One open menu at a time, and one wrapper to detect a click outside either of them.
  const [menu, setMenu] = useState<"export" | "bulk" | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menu]);

  const editableKeys = useMemo(
    () => new Set(grid.columns.filter((c) => c.source !== "profile").map((c) => c.field_key)),
    [grid.columns],
  );

  const hasSchool = grid.rows.some((r) => r.school_name);
  // For student/fellow rows, show WHO the row is about (the school column already covers schools).
  const hasName = template.target_type !== "school" && grid.rows.some((r) => r.target_name);
  const nameHeader = template.target_type === "fellow" ? t(IN_CHARGE) : t("Student");
  const dirtyCount = Object.values(drafts).filter((d) => Object.keys(d.values).length > 0 || d.status !== undefined).length;
  // Save already stores whatever is marked so far; the loss to guard against is a refresh
  // or closed tab before it — hundreds of marks gone. The browser asks first.
  const hasUnsaved = dirtyCount > 0;
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  function setCell(recordId: string, key: string, value: unknown) {
    const row = grid.rows.find((r) => r.record_id === recordId);
    // Decided once, outside the updater: autoStatus keeps bookkeeping, and React may run an
    // updater twice.
    const values = { ...(drafts[recordId]?.values ?? {}), [key]: value };
    const status = autoStatus(row, values, drafts[recordId]?.status);
    setDrafts((d) => ({
      ...d,
      [recordId]: { ...d[recordId], values: { ...(d[recordId]?.values ?? {}), [key]: value }, status },
    }));
  }

  // A tick-when-done task whose required fields are all answered is done: marking a
  // student Present / Absent completes them without a second click on "Done". Only
  // drafted (the tick shows and can be undone before Save), and never where a gate
  // would refuse done anyway — the server keeps enforcing every rule regardless.
  const inputColumns = grid.columns.filter((c) => c.source !== "profile");
  const requiredKeys = inputColumns.filter((c) => c.required).map((c) => c.field_key);
  // A required question that only shows under a condition could be pending on a row whose
  // unconditional answers are all in — so such tasks never auto-complete.
  const autoDoneOn = template.completion_style === "checklist" && requiredKeys.length > 0
    && !inputColumns.some((c) => c.required && c.visible_if);
  // Rows whose Done was drafted automatically, so a cleared answer can take it back without
  // undoing a Done the user ticked themselves.
  const autoDoneRows = useRef(new Set<string>());
  function autoStatus(row: TrackerGridRow | undefined, values: Record<string, unknown>, prev: string | undefined): string | undefined {
    if (!row || !autoDoneOn || row.status === "done") return prev;
    const gated = !overridingRow(row) && (row.lifecycle === "overdue" || requiresProof || requiresGeo);
    const answered = (k: string) => {
      const v = k in values ? values[k] : row.cells.find((c) => c.field_key === k)?.value;
      return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);
    };
    if (!gated && requiredKeys.every(answered)) { autoDoneRows.current.add(row.record_id); return "done"; }
    if (autoDoneRows.current.delete(row.record_id)) return undefined;
    return prev;
  }
  function setStatus(recordId: string, status: string) {
    autoDoneRows.current.delete(recordId); // the user's own choice from here on
    setDrafts((d) => ({ ...d, [recordId]: { ...d[recordId], values: d[recordId]?.values ?? {}, status } }));
  }

  /**
   * "Fill all shown rows": one value into one column (or the status) for every row on
   * screen the viewer may edit — e.g. mark 600 students Present, then flip the absentees.
   * Only drafts; nothing is sent until Save. Reaching done in bulk skips rows a gate would
   * refuse (overdue, missing proof / visit check), so one row cannot sink the whole save.
   */
  function fillAll(key: string, value: unknown): number {
    let n = 0;
    const next: Record<string, RowDraft> = {};
    for (const row of visibleRows) {
      if (!canEditRow(row)) continue;
      if (key === STATUS_KEY) {
        const status = String(value);
        const gated = status === doneStatus && !overridingRow(row)
          && (row.lifecycle === "overdue" || requiresProof || requiresGeo);
        if (gated || (drafts[row.record_id]?.status ?? row.status) === status) continue;
        next[row.record_id] = { ...drafts[row.record_id], values: drafts[row.record_id]?.values ?? {}, status };
      } else {
        if (!editableKeys.has(key)) continue;
        const values = { ...(drafts[row.record_id]?.values ?? {}), [key]: value };
        next[row.record_id] = { ...drafts[row.record_id], values, status: autoStatus(row, values, drafts[row.record_id]?.status) };
      }
      n += 1;
    }
    setDrafts((d) => ({ ...d, ...next }));
    return n;
  }

  /**
   * One Save, several requests. A mixed grid holds rows the viewer owns and rows they may
   * only override, and those take different endpoints: the override route refuses a
   * self-override outright and accepts a single doer per request. Groups are sent in turn and
   * accounted for separately, so one refusal cannot discard another group's work.
   */
  async function onSave() {
    setError(null);
    // Snapshot at click: anything typed while the requests are in flight is a NEW draft and
    // must survive, so only these record ids are cleared on success.
    const submitted: TrackerBatchEdit[] = Object.entries(drafts)
      .filter(([, d]) => Object.keys(d.values).length > 0 || d.status !== undefined)
      .map(([record_id, d]) => ({ record_id, values: d.values, status: d.status }));
    if (submitted.length === 0) return;
    const rowsById = new Map(grid.rows.map((r) => [r.record_id, r]));
    const { own, byDoer, skipped } = groupEditsByAuthority(submitted, rowsById, Boolean(onBehalf));
    const message = (err: unknown) => (err instanceof Error ? t(err.message) : t("Save failed."));
    const saved: string[] = [];
    const failures: string[] = [];
    setSaving(true);
    try {
      if (own.length) {
        try {
          await save.mutateAsync(own);
          saved.push(...own.map((e) => e.record_id));
        } catch (err) { failures.push(t("Your own rows: {message}", { message: message(err) })); }
      }
      for (const group of byDoer) {
        // Reached only inside a session: without a reason there is nothing to record.
        if (!onBehalf) break;
        try {
          await saveOnBehalf.mutateAsync({ reason: onBehalf.reason, edits: group.edits });
          saved.push(...group.edits.map((e) => e.record_id));
        } catch (err) {
          failures.push(t("{name}'s rows: {message}", { name: group.doerName ?? t("One team member"), message: message(err) }));
        }
      }
    } finally {
      setSaving(false);
    }
    // Clear ONLY the acknowledged VERSION. Cells stay editable while the requests are in
    // flight, so a row typed into again since the click keeps its newer draft rather than
    // losing it to a save that never carried it.
    if (saved.length) setDrafts((d) => {
      const submittedById = new Map(submitted.map((e) => [e.record_id, e]));
      const next = { ...d };
      for (const id of saved) {
        const sent = submittedById.get(id);
        const current = next[id];
        if (sent && current && sameDraft(current, sent)) delete next[id];
      }
      return next;
    });
    if (skipped) {
      failures.push(t.n(
        skipped,
        "{count} row could not be saved from here — refresh and try again.",
        "{count} rows could not be saved from here — refresh and try again.",
      ));
    }
    setError(failures.length ? failures.join(" ") : null);
  }

  function startOnBehalf(reason: string) {
    const text = reason.trim();
    if (!text) return;
    setOnBehalf({ reason: text });
    setReasonPrompt(null);
  }

  function exitOnBehalf() {
    // Ending the session discards what was typed in someone else's name. The viewer's OWN
    // rows were never part of it — they take the ordinary route — so their edits stay.
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => {
      const row = grid.rows.find((r) => r.record_id === id);
      if (!row) return false;
      const auth = rowAuthority(row);
      // Anything overridable was typed in the doer's name, whatever else the viewer may do
      // with that row: an admin holds both paths, and keeping their edit would let a later
      // ordinary Save land it with no reason, no audit entry and no notification.
      return auth.self && !auth.override;
    })));
    setOnBehalf(null);
    setError(null);
  }

  async function onDownloadTemplate(format: "csv" | "xlsx") {
    setError(null);
    try {
      const { downloadGridTemplate } = await import("@/lib/tracker-bulk-file");
      await downloadGridTemplate(template.name, grid.columns, visibleRows, format);
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Could not build the file."));
    }
  }

  // The server builds this file from the same scope that produced the grid, so what
  // lands on disk is exactly what is loaded here — including the rows the on-screen
  // filters are hiding, which is what a manager chasing stragglers actually wants.
  async function onExport(part: "records" | "history", format: "csv" | "xlsx") {
    setError(null);
    setExporting(part);
    try {
      const { blob, filename } = await fetchTaskExport(template.id, { part, format, ownerId: owner?.id, period: viewPeriod || undefined });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Could not export this task."));
    } finally {
      setExporting(null);
    }
  }

  async function onRaise(recordId: string) {
    const text = (blockerText[recordId] ?? "").trim();
    if (!text) return;
    setError(null);
    try {
      await raise.mutateAsync({ recordId, text });
      setBlockerText((b) => ({ ...b, [recordId]: "" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Could not save the note."));
    }
  }

  async function onClear(blockerId: string) {
    setError(null);
    try {
      await clear.mutateAsync(blockerId);
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Could not clear the blocker."));
    }
  }

  const inputClass = "h-9 w-full rounded border border-gray-300 bg-white px-2 text-sm outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-100";

  // Shared cell renderers, reused by the desktop table and the mobile card list.
  const proofHint = template.require_photo && template.require_location ? t("Add a photo and capture your location first")
    : template.require_photo ? t("Add a photo first") : t("Capture your location first");
  const onProofReady = (recordId: string) => (ready: boolean) =>
    setProofReady((s) => (s[recordId] === ready ? s : { ...s, [recordId]: ready }));
  const proofsFor = (row: TrackerGridRow) => (
    <RecordProofs
      recordId={row.record_id}
      requirePhoto={template.require_photo}
      requireLocation={template.require_location}
      editable={row.status !== "done" && authorityOf(row).evidence}
      onReadyChange={onProofReady(row.record_id)}
    />
  );
  const statusControl = (row: TrackerGridRow, big: boolean) => {
    const currentStatus = drafts[row.record_id]?.status ?? row.status;
    // Block reaching the done status client-side until required proofs exist (the server
    // 409s regardless; this just avoids a dead-end). Applies to workflow + checklist.
    // RecordProofs only mounts on rows the viewer owns, so its readiness signal cannot be the
    // only source: on a row without that control, missing proof would silently read as met.
    const proofSeed = (!template.require_photo || row.has_photo_proof === true)
      && (!template.require_location || row.has_location_proof === true);
    const proofUnmet = requiresProof && currentStatus !== doneStatus
      && (proofReady[row.record_id] ?? proofSeed) === false;
    // A row cannot reach done until its SCHOOL has an accepted visit verification.
    // Purely a convenience: batchSave enforces the same rule inside its transaction.
    const geoUnmet = requiresGeo && currentStatus !== doneStatus && !geoAccepted(row);
    // Overdue outranks the proof/geo reasons: no photo can unblock it, only a
    // manager's extension, so the fellow is told the real blocker.
    const overdue = row.lifecycle === "overdue" && currentStatus !== doneStatus;
    const blockedHint = overdue
      ? t("Overdue — ask your ZM or PM for an extension")
      : geoUnmet ? geoHint(row, t) : proofHint;
    // A missing visit verification is the one blocker the fellow can clear from here, so
    // it does NOT disable the control: reaching for done opens the verification dialog
    // instead of dead-ending on a greyed-out checkbox. Overdue and a school-less row keep
    // disabling it — no photo can fix either.
    const gateable = authorityOf(row).evidence && geoUnmet && !overdue && !proofUnmet && Boolean(row.school_id);
    // What WOULD stop an ordinary fill. In an on-behalf session the server waives all of it,
    // so the control must not stay locked and the hint must not tell the very manager who can
    // now complete the row to go ask a manager for an extension.
    const gated = overdue || proofUnmet || (geoUnmet && !gateable);
    // Only the rows being filled in someone else's name waive anything: an own row inside a
    // mixed session still takes the ordinary route, which enforces every gate.
    const overriding = overridingRow(row);
    const blocked = gated && !overriding;
    const waiving = gated && overriding;
    const openGate = () => setGeoModal({ schoolId: row.school_id ?? null, blocking: true });
    // Rewriting a finished row is allowed but is a different act: say so before Save, since
    // the doer is told and the history names it a correction.
    const correcting = overriding && rowComplete(row);
    const hint = correcting
      ? t("Already complete — saving will be recorded as a correction with your reason")
      : waiving
        ? t("Completing this waives its requirements — recorded in the history")
        : blockedHint;
    if (template.completion_style === "workflow") {
      return (
        <div className="flex flex-col gap-1">
          <select
            value={currentStatus}
            disabled={!canEditRow(row)}
            onChange={(e) => {
              if (gateable && e.target.value === doneStatus) { openGate(); return; }
              setStatus(row.record_id, e.target.value);
            }}
            className={big ? "h-11 w-full rounded-md border border-gray-300 bg-white px-3 text-base outline-none focus:border-teal-500" : inputClass}
          >
            {(template.workflow_statuses ?? []).map((s) => <option key={s} value={s} disabled={blocked && s === doneStatus}>{s}</option>)}
          </select>
          {(blocked || waiving || gateable || correcting) && <p className="text-xs text-amber-700">{hint}</p>}
        </div>
      );
    }
    const done = currentStatus === "done";
    const proofBlocking = blocked;
    if (big) {
      return (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            disabled={!canEditRow(row) || proofBlocking}
            onClick={() => {
              if (gateable) { openGate(); return; }
              setStatus(row.record_id, done ? "not_started" : "done");
            }}
            className={"flex h-12 w-full items-center justify-center gap-2 rounded-lg text-base font-semibold transition disabled:opacity-60 " + (done ? "bg-emerald-600 text-white" : "border-2 border-gray-300 text-gray-700")}
          >
            <Check className="h-5 w-5" aria-hidden="true" /> {done ? t("Done") : t("Mark done")}
          </button>
          {(proofBlocking || waiving || gateable || correcting) && <p className="text-center text-xs text-amber-700">{hint}</p>}
        </div>
      );
    }
    return (
      <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-600" title={proofBlocking || waiving || gateable || correcting ? hint : undefined}>
        <input
          type="checkbox"
          disabled={!canEditRow(row) || proofBlocking}
          checked={done}
          onChange={(e) => {
            if (gateable) { openGate(); return; }
            setStatus(row.record_id, e.target.checked ? "done" : "not_started");
          }}
        />
        {done ? t("Done") : t("task::Open")}
      </label>
    );
  };

  const fieldControl = (row: TrackerGridRow, col: TrackerGrid["columns"][number]) => {
    const draft = drafts[row.record_id];
    const cell = row.cells.find((c) => c.field_key === col.field_key);
    const editable = canEditRow(row) && editableKeys.has(col.field_key);
    const draftVal = draft?.values[col.field_key];
    const value = draftVal !== undefined ? draftVal : cell?.value;
    if (!editable) {
      if (cell?.notSet) {
        // A locked, auto-filled cell with no value on a student row is a dead end today —
        // let a fellow who can fill open the student's details form to supply it.
        if (cell.locked && canOpenDetails(row)) {
          return (
            <button
              type="button"
              onClick={() => setDetailsStudent({ id: row.target_id, name: row.target_name ?? t("this student") })}
              title={t("Fill student details")}
              className="text-gray-500 underline decoration-dashed underline-offset-2 hover:text-teal-700"
            >
              {t("Not set")}
            </button>
          );
        }
        return <span className="text-gray-400">{t("Not set")}</span>;
      }
      const href = trackerLinkHref(value);
      return href
        ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()} className="break-all text-teal-700 underline underline-offset-2 hover:text-teal-900">{display(value, t)}</a>
        : <span>{display(value, t)}</span>;
    }
    return <EditableCell col={col} value={value} onChange={(v) => setCell(row.record_id, col.field_key, v)} inputClass={inputClass} />;
  };

  const blockerControl = (row: TrackerGridRow) => {
    if (row.blocker) {
      return (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-red-700">{row.blocker.text}</p>
          {canClear && (
            <button
              type="button"
              onClick={() => onClear(row.blocker!.id)}
              disabled={clear.isPending}
              className="inline-flex w-fit items-center gap-1 rounded border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" /> {t("Mark cleared")}
            </button>
          )}
        </div>
      );
    }
    if (!authorityOf(row).blocker) return <span className="text-gray-400">—</span>;
    return (
      <div className="flex items-center gap-1">
        <TextCell
          label={t("Blocker")}
          value={blockerText[row.record_id] ?? ""}
          onChange={(v) => setBlockerText((b) => ({ ...b, [row.record_id]: String(v) }))}
          onEnter={() => onRaise(row.record_id)}
          placeholder={t("What's stuck?")}
          inputClass={inputClass}
        />
        <button
          type="button"
          onClick={() => onRaise(row.record_id)}
          disabled={raise.isPending || !(blockerText[row.record_id] ?? "").trim()}
          className="shrink-0 rounded border border-gray-300 px-2 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {t("Save")}
        </button>
      </div>
    );
  };

  const historyButton = (row: TrackerGridRow) => (
    <button
      type="button"
      onClick={() => setHistoryRecordId(row.record_id)}
      className="inline-flex items-center gap-1 rounded border border-gray-200 px-2 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
    >
      <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {t("History")}
    </button>
  );

  const detailsButton = (row: TrackerGridRow) =>
    canOpenDetails(row) ? (
      <button
        type="button"
        onClick={() => setDetailsStudent({ id: row.target_id, name: row.target_name ?? t("this student") })}
        className="inline-flex items-center gap-1 rounded border border-gray-200 px-2 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
      >
        <UserCog className="h-3.5 w-3.5" aria-hidden="true" /> {t("Details")}
      </button>
    ) : null;

  // The card must NOT clip its own overflow: the toolbar menus are absolutely positioned
  // and an overflow-hidden here cuts them off at the card's edge, whatever their z-index.
  // The two row containers below round their own bottom corners instead.
  return (
    <section className="rounded-lg border border-gray-200 bg-white">
      {filterBar && !viewingPast ? <div className="border-b border-gray-100 px-4 py-3">{filterBar}</div> : null}
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-gray-950">{template.name}</h2>
          {/* The filters, status and visit check describe the current period; an earlier one
              shows every row as it was, so they step aside. */}
          {!viewingPast && (
          <select value={statusFilter} onChange={(e) => onStatusFilterChange?.(e.target.value as TaskState | "")} className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs outline-none focus:border-teal-500">
            <option value="">{t("All statuses")}</option>
            {TASK_STATE_ORDER.map((s) => <option key={s} value={s}>{t(TASK_STATE_META[s].label)}</option>)}
          </select>
          )}
          {template.recurrence_frequency && (
            <select
              aria-label={t("Period to view")}
              value={viewPeriod}
              onFocus={loadPeriods}
              onMouseDown={loadPeriods}
              onChange={(e) => pickPeriod(e.target.value)}
              disabled={dirtyCount > 0 || onBehalfMode || reasonPrompt !== null || bulkOpen}
              title={dirtyCount > 0 || onBehalfMode || reasonPrompt !== null || bulkOpen ? t("Save or discard your changes first") : t("View an earlier day (read-only)")}
              className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs outline-none focus:border-teal-500"
            >
              <option value="">{template.recurrence_frequency === "daily" ? t("Today") : t("Current period")}</option>
              {(periods ?? []).filter((p) => p !== currentPeriodOf(currentGrid)).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          )}
          {viewingPast && <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">{t("Earlier day — read-only")}</span>}
          {!viewingPast && <GeoStatusChip
            template={template}
            // Every school of the task, not just the filtered subset: the count must
            // reflect what still blocks the task, not what is on screen.
            rows={grid.rows}
            onOpen={() => setGeoModal({ schoolId: null, blocking: false })}
          />}
        </div>
        {/* Offered wherever an overridable row exists — the ROW says so, not the route. */}
        {!onBehalfMode && canOverrideFill && grid.rows.some((r) => rowAuthority(r).override) && (
          <button
            type="button"
            onClick={() => setReasonPrompt("")}
            title={outstandingCount === 0
              ? t("Every row here is complete — correct an entry in their name")
              : t.n(outstandingCount, "Fill {count} outstanding row in their name", "Fill {count} outstanding rows in their name")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            {t("Fill on behalf")}
          </button>
        )}
        {/* Both files are downloads and neither is the other's format, so each hides behind
            its own menu rather than sitting in the toolbar as a pair of look-alike CSV
            buttons: Export is the manager's report, Bulk fill is the doer's round-trip. */}
        <div ref={menuRef} className="flex shrink-0 items-center gap-2">
          {canExport && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenu((m) => (m === "export" ? null : "export"))}
                disabled={exporting !== null}
                aria-haspopup="menu"
                aria-expanded={menu === "export"}
                className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
                {t("Export")}
                <ChevronDown className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              </button>
              {menu === "export" && (
                <div role="menu" className={menuClass}>
                  <label className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 pb-2 pt-1 text-xs text-gray-600">
                    {t("Format")}
                    <select
                      value={exportFormat}
                      onChange={(e) => setExportFormat(e.target.value as "csv" | "xlsx")}
                      className="rounded-md border border-gray-300 px-2 py-1 text-xs text-gray-800"
                    >
                      <option value="csv">{t("CSV (.csv)")}</option>
                      <option value="xlsx">{t("Excel (.xlsx)")}</option>
                    </select>
                  </label>
                  {EXPORT_ITEMS.map(({ part, label }) => (
                    <button
                      key={part}
                      type="button"
                      role="menuitem"
                      onClick={() => { setMenu(null); void onExport(part, exportFormat); }}
                      className={menuItemClass}
                    >
                      <span className="font-medium text-gray-800">{t(label)}</span>
                      <span className="text-[11px] text-gray-500">
                        {part === "records"
                          ? (() => {
                              const exportCount = grid.counts
                                ? grid.counts.done + grid.counts.in_progress + grid.counts.not_started + grid.counts.overdue + grid.counts.blocked
                                : (grid.total ?? grid.rows.length);
                              return viewingPast
                                ? t("All {count} rows for {period} with status, evidence and last update", { count: exportCount, period: viewPeriod })
                                : t("All {count} rows with status, evidence and last update", { count: exportCount });
                            })()
                          : t("The full event log, one row per change")}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {(anyOwnRow || onBehalfMode) && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenu((m) => (m === "bulk" ? null : "bulk"))}
                aria-haspopup="menu"
                aria-expanded={menu === "bulk"}
                className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                <FileUp className="h-3.5 w-3.5" aria-hidden="true" /> {t("Bulk fill")}
                <ChevronDown className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
              </button>
              {menu === "bulk" && (
                <div role="menu" className={menuClass}>
                  {/* Carries exactly the rows on screen, so the filters above decide what goes
                      in the file. Unsaved edits are excluded, so it waits until they are saved. */}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenu(null); void onDownloadTemplate("csv"); }}
                    disabled={dirtyCount > 0 || visibleRows.length === 0}
                    title={dirtyCount > 0 ? t("Save your changes first") : undefined}
                    className={menuItemClass}
                  >
                    <span className="font-medium text-gray-800">{t("Download template (CSV)")}</span>
                    <span className="text-[11px] text-gray-500">{t("{count} rows, ready to fill in", { count: visibleRows.length })}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setMenu(null); void onDownloadTemplate("xlsx"); }}
                    disabled={dirtyCount > 0 || visibleRows.length === 0}
                    title={dirtyCount > 0 ? t("Save your changes first") : undefined}
                    className={menuItemClass}
                  >
                    <span className="font-medium text-gray-800">{t("Download template (Excel)")}</span>
                    <span className="text-[11px] text-gray-500">{t("Same rows as an .xlsx workbook")}</span>
                  </button>
                  {(anyOwnRow || onBehalfMode) && (
                    <>
                      <span className="my-1 block h-px bg-gray-100" aria-hidden="true" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { setMenu(null); setBulkOpen(true); }}
                        disabled={dirtyCount > 0}
                        title={dirtyCount > 0 ? t("Save your changes first") : undefined}
                        className={menuItemClass}
                      >
                        <span className="font-medium text-gray-800">{onBehalfMode ? t("Upload filled file on behalf…") : t("Upload filled file…")}</span>
                        <span className="text-[11px] text-gray-500">{onBehalfMode ? t("Saved in their name with your reason") : t("Check it against these rows, then save")}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          {(anyOrdinaryFill || onBehalfMode) && (
            <button
              type="button"
              onClick={onSave}
              disabled={saving || dirtyCount === 0}
              className="inline-flex items-center gap-2 rounded-md bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {onBehalfMode ? t("Save on behalf") : t("Save")}{dirtyCount > 0 ? ` (${dirtyCount})` : ""}
            </button>
          )}
        </div>
      </div>
      {(anyOrdinaryFill || onBehalfMode) && visibleRows.some(canEditRow) && (
        <FillAllBar
          columns={grid.columns.filter((c) => editableKeys.has(c.field_key) && c.field_type !== "multiselect" && !c.visible_if)}
          statuses={template.completion_style === "workflow" ? (template.workflow_statuses ?? []) : ["done", "not_started"]}
          rowCount={visibleRows.filter(canEditRow).length}
          onApply={fillAll}
        />
      )}
      {onBehalfMode && (
        <div className="flex flex-wrap items-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-xs text-amber-900">
            <span className="font-semibold">
              {t("Filling as {name}", { name: sessionLabel })}
            </span>
            {" " + t("— recorded in this task's history with your name and reason.")}
            <span className="mt-0.5 block text-amber-800">&ldquo;{onBehalf?.reason}&rdquo;</span>
          </p>
          <button
            type="button"
            onClick={exitOnBehalf}
            className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
          >
            {overrideDirtyCount > 0 ? t("Exit (discards {count})", { count: overrideDirtyCount }) : t("Exit")}
          </button>
        </div>
      )}
      {reasonPrompt !== null && (
        <ReasonPrompt
          ownerName={sessionLabel}
          value={reasonPrompt}
          onChange={setReasonPrompt}
          onCancel={() => setReasonPrompt(null)}
          onConfirm={() => startOnBehalf(reasonPrompt)}
        />
      )}
      {bulkOpen && (
        <TrackerBulkUploadPanel
          template={template}
          columns={grid.columns}
          // In a session the file may fill any row the session may edit; the panel routes each
          // to the ordinary or the override endpoint, never an overridable row down the ordinary one.
          rows={onBehalfMode ? visibleRows.filter(canEditRow) : visibleRows.filter((r) => authorityOf(r).evidence)}
          onBehalfReason={onBehalf?.reason}
          onBehalfLabel={sessionLabel}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {staleAuthority && (
        /* A payload older than per-row authority. Those rows render read-only rather than
           guessing from the route — the guess is what produced "out of scope" on save. The
           grid query refetches on focus and after its stale time, so this clears itself. */
        <p className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {t("Some rows are still loading their permissions and stay read-only until they do. Refresh if this does not clear.")}
        </p>
      )}
      {error && <p className="border-b border-red-100 bg-red-50 px-4 py-2 text-sm text-red-800">{t(error)}</p>}
      <div className="hidden overflow-x-auto rounded-b-lg md:block">
        <table className="w-full min-w-[820px] border-collapse text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-3 py-3 font-semibold">{template.completion_style === "workflow" ? t("Stage") : t("Done?")}</th>
              {hasName && <th className="px-3 py-3 font-semibold">{nameHeader}</th>}
              {hasSchool && <th className="px-3 py-3 font-semibold">{t("School")}</th>}
              {grid.columns.map((c) => (
                <th key={c.field_key} className="px-3 py-3 font-semibold">{c.label}</th>
              ))}
              <th className="px-3 py-3 font-semibold">{t("Blocker")}</th>
              <th className="px-3 py-3 font-semibold">{t("Log")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <Fragment key={row.record_id}>
                <tr className="border-t border-gray-100 align-top">
                  <td className="px-3 py-3">{statusControl(row, false)}</td>
                  {hasName && <td className="px-3 py-3 font-medium text-gray-900">{row.target_name ?? "—"}</td>}
                  {hasSchool && <td className="px-3 py-3 text-gray-700">{row.school_name ?? "—"}</td>}
                  {grid.columns.map((col) => (
                    <td key={col.field_key} className="px-3 py-3 text-gray-700">{fieldControl(row, col)}</td>
                  ))}
                  <td className="px-3 py-3">{blockerControl(row)}</td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {historyButton(row)}
                      {detailsButton(row)}
                    </div>
                  </td>
                </tr>
                {authorityOf(row).evidence && requiresProof && (
                  <tr className="border-t border-gray-50">
                    <td colSpan={99} className="px-3 pb-3">{proofsFor(row)}</td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: one card per row — big tap targets, stacked fields, no horizontal scroll. */}
      <div className="flex flex-col gap-3 overflow-hidden rounded-b-lg p-3 md:hidden">
        {visibleRows.map((row) => (
          <div key={row.record_id} className="rounded-lg border border-gray-200 p-3">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-gray-950">{row.target_name ?? "—"}</p>
                {row.school_name && <p className="truncate text-xs text-gray-500">{row.school_name}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {detailsButton(row)}
                {historyButton(row)}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              {grid.columns.map((col) => (
                <label key={col.field_key} className="flex flex-col gap-1 text-xs font-medium text-gray-600">
                  {col.label}
                  <div className="text-sm text-gray-800">{fieldControl(row, col)}</div>
                </label>
              ))}
            </div>
            {authorityOf(row).evidence && requiresProof && <div className="mt-3">{proofsFor(row)}</div>}
            <div className="mt-3">{statusControl(row, true)}</div>
            <div className="mt-3 border-t border-gray-100 pt-3">{blockerControl(row)}</div>
          </div>
        ))}
      </div>

      {activePagination && (activePagination.total > activePagination.limit || activePagination.onPageSizeChange) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 bg-gray-50 px-4 py-3 text-xs text-gray-600">
          <span>
            {t("Showing {from}–{to} of {total}", {
              from: visibleRows.length === 0 ? 0 : activePagination.offset + 1,
              to: Math.min(activePagination.offset + visibleRows.length, activePagination.total),
              total: activePagination.total,
            })}
            {activePagination.loading ? ` · ${t("Loading…")}` : ""}
          </span>
          <div className="flex items-center gap-2">
            {activePagination.onPageSizeChange && (
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                {t("Per page")}
                <select
                  value={activePagination.limit}
                  onChange={(e) => activePagination.onPageSizeChange?.(Number(e.target.value))}
                  className="rounded border border-gray-300 bg-white px-1.5 py-1 text-xs text-gray-700"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={() => activePagination.onPageChange(Math.max(0, activePagination.offset - activePagination.limit))}
              disabled={activePagination.offset === 0}
              className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              {t("Previous")}
            </button>
            <button
              type="button"
              onClick={() => activePagination.onPageChange(activePagination.offset + activePagination.limit)}
              disabled={activePagination.offset + activePagination.limit >= activePagination.total}
              className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
            >
              {t("Next")}
            </button>
          </div>
        </div>
      )}

      {historyRecordId && (
        <HistoryDrawer
          recordId={historyRecordId}
          requirePhoto={template.require_photo}
          requireLocation={template.require_location}
          requireGeo={requiresGeo}
          recurring={Boolean(template.recurrence_frequency)}
          overdue={grid.rows.find((r) => r.record_id === historyRecordId)?.lifecycle === "overdue"}
          canGrantExtension={canGrantExtension}
          onClose={() => setHistoryRecordId(null)}
        />
      )}

      {geoModal && !viewingPast && (
        <GeoVerificationModal
          template={template}
          rows={grid.rows}
          initialSchoolId={geoModal.schoolId}
          blocking={geoModal.blocking}
          canFill={anyOwnRow}
          readOnly={!anyOwnRow}
          canOverride={canOverrideGeo}
          onClose={() => setGeoModal(null)}
        />
      )}

      {detailsStudent && (
        <StudentDetailsForm
          studentId={detailsStudent.id}
          studentName={detailsStudent.name}
          onClose={() => setDetailsStudent(null)}
        />
      )}
    </section>
  );
}

/** One reason for the whole session. Asked before anything becomes editable, so the manager
 *  states why BEFORE they write rather than justifying afterwards. */
function ReasonPrompt({
  ownerName,
  value,
  onChange,
  onCancel,
  onConfirm,
}: {
  ownerName: string;
  value: string;
  onChange: (v: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
        <h3 className="text-base font-semibold text-gray-950">{t("Fill on behalf of {name}", { name: ownerName })}</h3>
        <p className="mt-1 text-sm text-gray-600">
          {t("You are about to fill these rows in their name. It is recorded in the task history with your name and this reason, and {name} is notified — along with their manager, if that is not you.", { name: ownerName })}
        </p>
        <label className="mt-4 block text-xs font-medium text-gray-700">
          {t("Why are you filling for them?")}
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder={t("e.g. On emergency leave; visit confirmed by phone with the head teacher.")}
            className="mt-1 w-full rounded-md border border-gray-300 p-2 text-sm outline-none focus:border-teal-500"
          />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!value.trim()}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {t("Start filling")}
          </button>
        </div>
      </div>
    </div>
  );
}

function HistoryDrawer({
  recordId, requirePhoto, requireLocation, requireGeo, recurring,
  overdue, canGrantExtension, onClose,
}: {
  recordId: string; requirePhoto: boolean; requireLocation: boolean;
  requireGeo: boolean; recurring: boolean;
  overdue: boolean; canGrantExtension: boolean; onClose: () => void;
}) {
  const t = useT();
  const { data, isLoading, error } = useTrackerRecordHistory(recordId);
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={t("Task history")}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h3 className="text-base font-semibold text-gray-950">{t("History")}</h3>
          <button type="button" onClick={onClose} aria-label={t("Close history")} className="rounded p-1 text-gray-400 hover:text-gray-700">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <ExtensionPanel recordId={recordId} overdue={overdue} canGrant={canGrantExtension} />
          {requireGeo && <RecordGeoSummary recordId={recordId} />}
          {/* Earlier occurrences of this same task for this same target. Only the
              previous period renders up front; older ones load on demand. */}
          <PeriodHistory recordId={recordId} recurring={recurring} />
          {(requirePhoto || requireLocation) && (
            <div className="mb-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{t("Proof")}</p>
              <RecordProofs recordId={recordId} requirePhoto={requirePhoto} requireLocation={requireLocation} editable={false} />
            </div>
          )}
          {isLoading ? (
            <div className="flex min-h-32 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
          ) : error ? (
            <p className="text-sm text-red-700">{error instanceof Error ? t(error.message) : t("Failed to load history.")}</p>
          ) : !data || data.length === 0 ? (
            <p className="text-sm text-gray-500">{t("No history yet.")}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {data.map((ev) => (
                <li key={ev.id} className="flex gap-3">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal-500" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900">{describeEvent(ev, t)}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {ev.actor_name ? `${ev.actor_name} · ` : ""}{formatDateTime(ev.at, t)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}

function describeEvent(ev: TrackerEvent, t: Translate): string {
  const d = ev.detail as Record<string, unknown>;
  switch (ev.event_type) {
    case "record_created":
      return t("Task assigned");
    case "status_changed":
      return t("Status: {from} → {to}", { from: String(d.from ?? "—"), to: String(d.to ?? "—") });
    case "values_changed": {
      const changed = (d.changed ?? {}) as Record<string, unknown>;
      const keys = Object.keys(changed);
      return keys.length ? t("Updated {fields}", { fields: keys.join(", ") }) : t("Updated fields");
    }
    case "blocker_raised":
      return t('Flagged stuck: "{text}"', { text: String(d.text ?? "") });
    case "blocker_comment":
      return t("Response: {text}", { text: String(d.text ?? "") });
    case "blocker_cleared":
      return t("Blocker cleared");
    case "blocker_escalated":
      return t("Escalated to {role}", { role: t(roleLabel(d.to_role as string | null, "manager")) });
    case "proof_photo_added":
      return t("Photo added");
    case "proof_photo_removed":
      return t("Photo removed");
    case "proof_location_captured":
      return t("Location captured");
    case "filled_on_behalf": {
      const who = String(d.doer_name ?? t("a team member"));
      const skipped = Array.isArray(d.gates_skipped) ? (d.gates_skipped as string[]) : [];
      const status = d.status as { from?: string; to?: string } | undefined;
      const changed = Object.keys((d.changed ?? {}) as Record<string, unknown>);
      const what = [
        status?.to ? t("status → {status}", { status: status.to }) : null,
        changed.length ? t("updated {fields}", { fields: changed.join(", ") }) : null,
      ].filter(Boolean).join("; ");
      // A correction rewrote a row the doer had already completed; the evidence attached to
      // it (photo, location, visit verification) was taken before this change.
      const correction = d.correction === true;
      return [
        correction ? t("Corrected a completed entry on behalf of {name}", { name: who }) : t("Filled on behalf of {name}", { name: who }),
        what ? ` (${what})` : "",
        correction ? ` · ${t("earlier proof, if any, predates this correction")}` : "",
        ` — "${String(d.reason ?? "")}"`,
        skipped.length ? ` · ${t("skipped: {gates}", { gates: skipped.map((g) => gateLabel(g, t)).join(", ") })}` : "",
      ].join("");
    }
    default:
      return ev.event_type;
  }
}

/** The completion gates an override may waive, in wording a manager reads rather than
 *  the enum the server stores. */
function gateLabel(gate: string, t: Translate): string {
  if (gate === "overdue") return t("overdue deadline");
  if (gate === "photo") return t("photo proof");
  if (gate === "location") return t("location proof");
  if (gate === "geo") return t("visit verification");
  return gate;
}

function formatDateTime(value: string, t: Translate): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(t.dateLocale(undefined), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function EditableCell({
  col,
  value,
  onChange,
  inputClass,
}: {
  col: TrackerGrid["columns"][number];
  value: unknown;
  onChange: (v: unknown) => void;
  inputClass: string;
}) {
  const t = useT();
  switch (col.field_type) {
    case "boolean":
      return <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case "number":
      return <input type="number" value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} className={inputClass} />;
    case "date":
      return <input type="date" value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value || null)} className={inputClass} />;
    case "select":
      return (
        <select value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value || null)} className={inputClass}>
          <option value="">—</option>
          {(col.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    case "multiselect":
      return (
        <MultiSelectCell
          label={col.label}
          options={col.options ?? []}
          selected={Array.isArray(value) ? (value as string[]) : []}
          onChange={onChange}
          inputClass={inputClass}
        />
      );
    case "text":
      return <TextCell label={col.label} value={value == null ? "" : String(value)} onChange={onChange} inputClass={inputClass} />;
    default: {
      const href = trackerLinkHref(value);
      return <div className="flex items-center gap-1">
        <input aria-label={col.label} type={col.field_type === "url" ? "url" : "text"} value={value == null ? "" : String(value)} onChange={(e) => onChange(e.target.value)} className={inputClass} />
        {href && <a href={href} target="_blank" rel="noopener noreferrer" aria-label={t("Open {label}", { label: col.label })} title={t("Open link in a new tab")} onClick={event => event.stopPropagation()} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md text-teal-700 hover:bg-teal-50 hover:text-teal-900">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>}
      </div>;
    }
  }
}

/**
 * A multi-line text cell. At rest it shows at most two wrapped lines, with "…" when there is
 * more; on focus it grows in place to fit the text, up to six lines, then scrolls. Text wraps
 * at the column width, so it never scrolls sideways, and nothing floats over the grid.
 */
function TextCell({
  label,
  value,
  onChange,
  inputClass,
  placeholder,
  onEnter,
}: {
  label: string;
  value: string;
  onChange: (v: unknown) => void;
  inputClass: string;
  placeholder?: string;
  /** When set, Enter submits (Shift+Enter still adds a line) instead of adding a line. */
  onEnter?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [clipped, setClipped] = useState(false);

  // ponytail: re-measured on value/focus only, not on column resize; add a ResizeObserver if
  // rows end up the wrong height after the grid's columns change width.
  useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.style.height = "auto";
    const content = ta.scrollHeight + (ta.offsetHeight - ta.clientHeight);
    const max = (focused ? 6 : 2) * 20 + 16; // leading-5 lines + py-[7px] + 1px borders
    ta.style.height = `${Math.min(content, max)}px`;
    ta.style.overflowY = focused && content > max ? "auto" : "hidden";
    if (!focused) ta.scrollTop = 0;
    setClipped(!focused && content > max);
  }, [value, focused]);

  return (
    <div className="relative w-full min-w-[10rem]">
      <textarea
        ref={ref}
        aria-label={label}
        rows={1}
        value={value}
        placeholder={placeholder ?? "—"}
        title={value || undefined}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
          else if (e.key === "Enter" && !e.shiftKey && onEnter) { e.preventDefault(); onEnter(); }
        }}
        className={inputClass + " block resize-none py-[7px] leading-5"}
      />
      {clipped && (
        <span aria-hidden="true" className="pointer-events-none absolute bottom-[4px] right-[3px] rounded bg-white pl-1 pr-1 text-sm leading-5 text-gray-500">…</span>
      )}
    </div>
  );
}

/**
 * A multiselect cell as one select-height trigger plus a checkbox menu, so a field with
 * several options no longer stacks a column of chips and stretches every row.
 *
 * The menu renders through a portal with fixed positioning: the grid scrolls inside an
 * `overflow-x-auto` wrapper, which would clip an absolutely-positioned menu.
 */
function MultiSelectCell({
  label,
  options,
  selected,
  onChange,
  inputClass,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (v: unknown) => void;
  inputClass: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = triggerRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      const openUp = below < 200 && above > below;
      const maxHeight = Math.min(280, Math.max(140, openUp ? above : below));
      // Opening upward anchors the menu's BOTTOM to the trigger: a short list would otherwise
      // be placed maxHeight above it and float with a gap.
      setPos({
        ...(openUp ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
        left: r.left,
        width: Math.max(r.width, 220),
        maxHeight,
      });
    };
    measure();
    const onPointer = (e: MouseEvent) => {
      const node = e.target as Node;
      if (triggerRef.current?.contains(node) || menuRef.current?.contains(node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    // Capture-phase scroll catches the grid's own horizontal scroller, not just the page.
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep the options' authored order rather than click order in the summary.
  const picked = options.filter((o) => selected.includes(o));
  const summary = picked.length === 0 ? "—" : picked.length === 1 ? picked[0] : `${picked[0]} +${picked.length - 1}`;
  const toggle = (o: string) => onChange(selected.includes(o) ? selected.filter((x) => x !== o) : [...selected, o]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={t("{label}: {selected}", { label, selected: picked.length ? picked.join(", ") : t("none selected") })}
        title={picked.join(", ") || undefined}
        className={inputClass + " flex min-w-[9rem] items-center justify-between gap-2 text-left"}
      >
        <span className={"truncate " + (picked.length ? "text-gray-900" : "text-gray-400")}>{summary}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
      </button>
      {open && pos && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          role="group"
          aria-label={label}
          style={{ position: "fixed", top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
          className="z-[1000] overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white py-1 shadow-lg"
        >
          {options.length === 0 ? (
            <p className="px-3 py-2 text-xs text-gray-400">{t("No options")}</p>
          ) : (
            options.map((o) => {
              const on = selected.includes(o);
              return (
                <label
                  key={o}
                  className={"flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50 " + (on ? "text-teal-800" : "text-gray-700")}
                >
                  <input type="checkbox" checked={on} onChange={() => toggle(o)} className="h-4 w-4 accent-teal-600" />
                  {o}
                </label>
              );
            })
          )}
          {picked.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mt-1 w-full border-t border-gray-100 px-3 py-2 text-left text-xs text-gray-500 hover:bg-gray-50"
            >
              {t("Clear selection")}
            </button>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Why a row is blocked by the shared school-visit verification. */
function geoHint(row: TrackerGridRow, t: Translate): string {
  if (!row.school_id) return t("This row has no school, so a visit cannot be verified");
  return t("Verify the school visit above first");
}

/**
 * The shared school-visit verification this row consumed.
 *
 * Resolved from the row rather than duplicated onto it: one verification covers the
 * whole school visit, and creating a per-record copy just to make history render would
 * multiply the evidence (and the coordinates) across every row.
 */
function RecordGeoSummary({ recordId }: { recordId: string }) {
  const t = useT();
  const { data, isLoading } = useRecordGeoVerification(recordId);
  if (isLoading) {
    return (
      <div className="mb-4 flex items-center gap-2 text-xs text-gray-500">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("Loading visit verification…")}
      </div>
    );
  }
  return (
    <div className="mb-4">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
        {t("School visit verification")}
      </p>
      {!data ? (
        <p className="text-xs text-gray-400">{t("No visit verification for this row yet.")}</p>
      ) : (
        <div className="flex flex-col gap-1 rounded-md border border-gray-200 bg-gray-50/60 p-3 text-xs">
          <p className="font-medium text-gray-800">
            {data.override_by ? t("Overridden") : data.status === "verified" ? t("Verified") : t("Outside radius")}
            {" · "}
            {t("{distance} from school (limit {radius} m)", {
              distance: data.distance_m >= 1000
                ? t("{n} km", { n: (data.distance_m / 1000).toFixed(1) })
                : t("{n} m", { n: Math.round(data.distance_m) }),
              radius: data.radius_m,
            })}
          </p>
          <p className="text-gray-500">{t("Photo taken {date}", { date: formatDateTime(data.exif_captured_at, t) })}</p>
          {data.override_reason && (
            <p className="text-amber-800">{t("Override reason: {reason}", { reason: data.override_reason })}</p>
          )}
          <p className="text-gray-400">{t("Shared across this school visit.")}</p>
        </div>
      )}
    </div>
  );
}

const STATUS_KEY = "__status__";
const STATUS_LABEL: Record<string, string> = { done: msg("Done"), not_started: msg("task::Open") };

/** Pick a column (or the status) and a value, apply it to every editable row on screen. */
function FillAllBar({
  columns, statuses, rowCount, onApply,
}: {
  columns: TrackerGrid["columns"];
  statuses: string[];
  rowCount: number;
  onApply: (key: string, value: unknown) => number;
}) {
  const t = useT();
  const [key, setKey] = useState(columns[0]?.field_key ?? STATUS_KEY);
  const [raw, setRaw] = useState("");
  const [note, setNote] = useState<number | null>(null);
  const col = columns.find((c) => c.field_key === key);
  const choices: { value: string; label: string }[] | null =
    key === STATUS_KEY ? statuses.map((s) => ({ value: s, label: STATUS_LABEL[s] ? t(STATUS_LABEL[s]) : s }))
    : col?.field_type === "select" ? (col.options ?? []).map((o) => ({ value: o, label: o }))
    : col?.field_type === "boolean" ? [{ value: "true", label: t("Yes") }, { value: "false", label: t("No") }]
    : null;
  const value = raw || (choices?.[0]?.value ?? "");
  const cls = "h-8 rounded-md border border-gray-300 bg-white px-2 text-xs outline-none focus:border-teal-500";
  function apply() {
    if (value === "") return;
    const typed: unknown = col?.field_type === "boolean" ? value === "true"
      : col?.field_type === "number" ? Number(value) : value;
    const n = onApply(key, typed);
    setNote(n);
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-gray-50/60 px-4 py-2 text-xs text-gray-600">
      <span className="font-medium text-gray-700">{t("Fill all {count} shown rows:", { count: rowCount })}</span>
      <select aria-label={t("Column to fill")} value={key} onChange={(e) => { setKey(e.target.value); setRaw(""); setNote(null); }} className={cls}>
        {columns.map((c) => <option key={c.field_key} value={c.field_key}>{c.label}</option>)}
        <option value={STATUS_KEY}>{t("Status")}</option>
      </select>
      {choices ? (
        <select aria-label={t("Value")} value={value} onChange={(e) => setRaw(e.target.value)} className={cls}>
          {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      ) : (
        <input aria-label={t("Value")} value={raw} onChange={(e) => setRaw(e.target.value)}
          type={col?.field_type === "number" ? "number" : col?.field_type === "date" ? "date" : "text"} className={cls} />
      )}
      <button type="button" onClick={apply} disabled={value === ""}
        className="rounded-md border border-teal-300 bg-white px-2.5 py-1 font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-50">
        {t("Apply")}
      </button>
      {note !== null && <span className="text-gray-500">{note ? t.n(note, "Filled {count} row — review, then Save.", "Filled {count} rows — review, then Save.") : t("Nothing to change.")}</span>}
    </div>
  );
}

/** The period the current grid shows, from its rows (the server stamps each with it). */
function currentPeriodOf(grid: TrackerGrid): string | undefined {
  return grid.rows[0]?.period_key;
}

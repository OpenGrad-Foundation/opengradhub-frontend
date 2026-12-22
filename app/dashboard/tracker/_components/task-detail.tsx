"use client";

import { useState } from "react";
import { AlertCircle, ArchiveRestore, ArrowLeft, Loader2, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import { useAddTrackerFields, useDeleteTrackerField, useDeleteTrackerTemplate, useTrackerSummary, useTrackerTemplate, useUpdateTrackerField, useUpdateTrackerTemplate } from "@/lib/queries/tracker";
import { assignTrackerDoers, profilePathLabel, type TrackerField, type TrackerFieldSource, type TrackerFieldType, type TrackerPriority, type TrackerRecurrence, type TrackerTargetType, type TrackerTemplate } from "@/lib/tracker-api";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { AudiencePicker } from "./audience-picker";
import { EndTaskButton, TEMPLATE_STATUS_LABEL } from "./end-task";
import { IN_CHARGE, IN_CHARGE_LOWER } from "@/lib/labels";
import { fieldKey } from "@/lib/tracker-key";
import { useT } from "@/lib/i18n";
import { msg, type Translate } from "@/lib/i18n/core";

const TARGET_LABEL: Record<string, string> = {
  student: msg("One entry per student, filled in by their {role}"),
  fellow: msg("One entry per staff member assigned"),
  school: msg("One entry per school, filled in by its {role}"),
};

// Mirrors the backend PROFILE_ALLOWLIST + the builder, so fields added here match new-task fields.
const FELLOW_PATHS = ["fellow.name", "fellow.email"];
const STUDENT_PATHS = ["student.name", "student.category", "student.district", "student.contact", "school.name", "school.code"];
const pathsFor = (t: TrackerTargetType): string[] => (t === "fellow" ? FELLOW_PATHS : t === "student" ? STUDENT_PATHS : []);
const sourcesFor = (t: TrackerTargetType): TrackerFieldSource[] => (pathsFor(t).length ? ["input", "profile"] : ["input"]);
const FIELD_TYPES: TrackerFieldType[] = ["text", "number", "date", "select", "multiselect", "boolean", "url"];


export function TaskDetail({
  template,
  canAuthor,
  canShareExternally = false,
  onBack,
  onOpenGrid,
}: {
  template: TrackerTemplate;
  canAuthor: boolean;
  /**
   * May this user share a task outside the organisation? Its own permission
   * (tracker.share_external) because tracker.author includes Zonal Managers, and
   * authoring a task is not the same decision as publishing its proof photographs
   * to a funder. Defaults to false so a caller that forgets to pass it hides the
   * one control whose effect leaves the building.
   */
  canShareExternally?: boolean;
  onBack: () => void;
  onOpenGrid?: () => void;
}) {
  const t = useT();
  const { data, isLoading, error } = useTrackerTemplate(template.id);
  const fields = data?.fields ?? [];
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useDeleteTrackerTemplate();
  const archive = useUpdateTrackerTemplate(template.id);
  const isArchived = template.status === "archived";

  async function onDelete() {
    try {
      await del.mutateAsync(template.id);
      onBack();
    } catch {
      /* mutation error surfaced below via del.isError */
    }
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("Back to tasks")}
        </button>
        <div className="flex items-center gap-2">
          {canAuthor && !editing && (
            <>
              {isArchived ? (
                <button type="button" onClick={async () => { try { await archive.mutateAsync({ status: "active" }); onBack(); } catch { /* surfaced via archive.isError */ } }} disabled={archive.isPending} className="inline-flex items-center gap-1.5 rounded-md border border-teal-300 px-3 py-1.5 text-sm font-medium text-teal-700 hover:bg-teal-50 disabled:opacity-60">
                  {archive.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ArchiveRestore className="h-4 w-4" aria-hidden="true" />} {t("Restore")}
                </button>
              ) : (
                <EndTaskButton templateId={template.id} name={template.name} onEnded={onBack} />
              )}
              <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                <Pencil className="h-4 w-4" aria-hidden="true" /> {t("Edit")}
              </button>
              <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50">
                <Trash2 className="h-4 w-4" aria-hidden="true" /> {t("Delete")}
              </button>
            </>
          )}
          {onOpenGrid && (
            <button type="button" onClick={onOpenGrid} className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-700">
              <Table2 className="h-4 w-4" aria-hidden="true" /> {t("Open task")}
            </button>
          )}
        </div>
      </div>

      {confirmDelete && (
        <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4">
          <div>
            <p className="text-sm font-semibold text-red-900">{t("Delete “{name}”?", { name: template.name })}</p>
            <p className="mt-1 text-sm text-red-800">{t("This permanently removes the task and every assigned row, filled value, blocker, and history entry. This can’t be undone.")}</p>
          </div>
          {del.isError && <p className="text-sm text-red-700">{t(del.error instanceof Error ? del.error.message : "Could not delete.")}</p>}
          <div className="flex items-center gap-2">
            <button type="button" onClick={onDelete} disabled={del.isPending} className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              {del.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {t("Delete permanently")}
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} disabled={del.isPending} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">{t("Cancel")}</button>
          </div>
        </div>
      )}

      {editing ? (
        <EditTemplate template={template} canShareExternally={canShareExternally} onDone={() => setEditing(false)} />
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white p-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-semibold text-gray-950">{template.name}</h2>
            <StatusPill label={t(TEMPLATE_STATUS_LABEL[template.status])} tone={template.status === "active" ? "green" : "gray"} />
          </div>
          {template.description && <p className="mt-2 text-sm text-gray-600">{template.description}</p>}
          <dl className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            <Meta label={t("Applies to")} value={TARGET_LABEL[template.target_type] ? t(TARGET_LABEL[template.target_type], { role: t(IN_CHARGE_LOWER) }) : template.target_type} />
            <Meta label={t("How it's completed")} value={template.completion_style === "workflow" ? t("Move through steps") : t("Tick when done")} />
            <Meta label={t("Due by")} value={template.deadline ? formatDate(template.deadline, t) : t("No deadline")} />
            <Meta label={t("Priority")} value={t(capitalised(template.priority))} />
            <Meta label={t("Repeats")} value={template.recurrence_frequency ? recurrenceLabel(template.recurrence_frequency, t) : t("One-time")} />
            {(template.starts_on || template.ends_on) && (
              <Meta
                label={t("Runs")}
                value={`${template.starts_on ? formatDate(template.starts_on, t) : t("Now")} → ${template.ends_on ? formatDate(template.ends_on, t) : t("until ended")}`}
              />
            )}
            {template.completion_style === "workflow" && (
              <Meta label={t("Steps")} value={(template.workflow_statuses ?? []).join("  →  ")} wide />
            )}
            {(template.require_photo || template.require_location || template.require_geo_verification) && (
              <Meta
                label={t("Proof of visit")}
                value={[
                  template.require_photo ? t("Photo per entry") : null,
                  template.require_geo_verification ? t("School visit verified by photo location") : null,
                  template.require_location ? t("Location (legacy)") : null,
                ].filter(Boolean).join(" + ")}
              />
            )}
          </dl>
        </div>
      )}

      {canAuthor && !editing && <TaskSummary templateId={template.id} />}

      {canAuthor && !editing && <AssignSection template={template} canAuthor={canAuthor} />}

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        <div className="border-b border-gray-100 px-4 py-3">
          <h3 className="text-base font-semibold text-gray-950">{t("Fields in this task")}</h3>
        </div>
        {isLoading ? (
          <div className="flex min-h-32 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
        ) : error ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-red-700"><AlertCircle className="h-4 w-4" aria-hidden="true" />{t(error instanceof Error ? error.message : "Failed to load.")}</p>
        ) : fields.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500">{t("No fields — this is a simple tick-when-done task.")}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {fields.map((f) => (
              <FieldRow key={f.field_key} templateId={template.id} field={f} editing={editing} />
            ))}
          </ul>
        )}
        {editing && (
          <AddFieldForm
            templateId={template.id}
            targetType={template.target_type}
            usedKeys={fields.map((f) => f.field_key)}
            nextSort={fields.length}
          />
        )}
      </div>
    </section>
  );
}

function FieldRow({ templateId, field: f, editing }: { templateId: string; field: TrackerField; editing: boolean }) {
  const t = useT();
  const del = useDeleteTrackerField(templateId);
  const [open, setOpen] = useState(false);

  // The editor only exists inside edit mode; leaving it collapses the row.
  if (editing && open && f.id) {
    return (
      <li className="px-4 py-3">
        <EditFieldForm templateId={templateId} field={f} onDone={() => setOpen(false)} />
      </li>
    );
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-950">
          {f.label}
          {f.required && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-600">{t("Required")}</span>}
        </p>
        {fieldHint(f, t) && <p className="mt-0.5 text-xs text-gray-500">{fieldHint(f, t)}</p>}
      </div>
      <div className="flex items-center gap-2">
        {f.source === "profile" ? <StatusPill label={t("Auto-filled")} tone="amber" /> : <StatusPill label={t("You enter")} tone="gray" />}
        {editing && f.id && (
          <button type="button" onClick={() => setOpen(true)} aria-label={t("Edit {label}", { label: f.label })} className="text-gray-400 hover:text-teal-700">
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {editing && f.id && (
          <button type="button" onClick={() => del.mutate(f.id!)} disabled={del.isPending} aria-label={t("Remove field")} className="text-gray-400 hover:text-red-600 disabled:opacity-50">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Edits an existing field in place. Only what the server accepts on a field PATCH:
 * label, required and — for select/multiselect — the choices. The field's key and
 * type stay fixed, because records already hold values under that key in that shape.
 */
function EditFieldForm({ templateId, field: f, onDone }: { templateId: string; field: TrackerField; onDone: () => void }) {
  const t = useT();
  const update = useUpdateTrackerField(templateId);
  const [label, setLabel] = useState(f.label);
  const [required, setRequired] = useState(f.required);
  const [optionsText, setOptionsText] = useState((f.options ?? []).join(", "));
  const [err, setErr] = useState<string | null>(null);
  const hasOptions = f.field_type === "select" || f.field_type === "multiselect";
  const inputClass = "h-9 w-full rounded-md border border-gray-300 bg-white px-2.5 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

  async function save() {
    setErr(null);
    const trimmed = label.trim();
    if (!trimmed) { setErr(msg("Give the field a label.")); return; }
    const options = optionsText.split(",").map((o) => o.trim()).filter(Boolean);
    if (hasOptions && options.length === 0) { setErr(msg("List at least one choice.")); return; }
    try {
      await update.mutateAsync({
        fieldId: f.id!,
        patch: { label: trimmed, required, ...(hasOptions ? { options } : {}) },
      });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : msg("Could not save that field."));
    }
  }

  return (
    <div className="rounded-md border border-teal-200 bg-teal-50/40 p-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
        <input value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} aria-label={t("Field label")} className={inputClass} />
        {hasOptions ? (
          <input value={optionsText} onChange={(e) => setOptionsText(e.target.value)} aria-label={t("Choices")} placeholder={t("choices: a, b")} className={inputClass} />
        ) : (
          <div />
        )}
        <label className="flex items-center gap-1.5 text-xs font-medium text-gray-600">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> {t("Required")}
        </label>
      </div>
      {/* Says why the two immutable parts are missing, rather than leaving their absence
          to be read as a bug. */}
      <p className="mt-2 text-xs text-gray-500">
        {t("The field type ({type}) and its key cannot change — answers already filled in are stored against them.", { type: t(f.field_type) })}
      </p>
      {err && <p className="mt-2 text-xs text-red-700">{t(err)}</p>}
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={save} disabled={update.isPending} className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {update.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />} {t("Save field")}
        </button>
        <button type="button" onClick={onDone} className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">{t("Cancel")}</button>
      </div>
    </div>
  );
}

const TARGET_PLURAL: Record<string, string> = { student: msg("students"), school: msg("schools"), fellow: msg("staff") };

function AssignSection({ template, canAuthor }: { template: TrackerTemplate; canAuthor: boolean }) {
  const t = useT();
  const invalidate = useInvalidate();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const word = TARGET_PLURAL[template.target_type] ?? msg("targets");

  async function assign() {
    if (selected.size === 0) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const { created } = await assignTrackerDoers(template.id, Array.from(selected));
      await invalidate("tracker");
      setResult(created);
      setSelected(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Could not assign."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-5">
      <h3 className="mb-1 text-base font-semibold text-gray-950">{t("Assign to more people")}</h3>
      <AudiencePicker canAuthor={canAuthor} selected={selected} onChange={setSelected} programmeId={template.programme_id ?? undefined} />
      {error && <p className="mt-2 rounded-md border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-800">{t(error)}</p>}
      {result !== null && <p className="mt-2 rounded-md border border-emerald-100 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t("Assigned to {count} {word}.", { count: result, word: t(word) })}</p>}
      <div className="mt-3">
        <button type="button" onClick={assign} disabled={busy || selected.size === 0} className="inline-flex items-center gap-2 rounded-md bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {t("Assign to {count} {word}", { count: selected.size, word: t(word) })}
        </button>
      </div>
    </div>
  );
}

function TaskSummary({ templateId }: { templateId: string }) {
  const t = useT();
  const { data: rows = [], isLoading } = useTrackerSummary(templateId);
  // Either way the row is a school in-charge: on a user-doer task it IS the
  // assignee (or a delegated manager), on student/school tasks it is the
  // in-charge who owns that school.
  const ownerHeader = t(IN_CHARGE);
  const totals = rows.reduce(
    (a, r) => ({ done: a.done + r.done, pending: a.pending + r.pending, blocked: a.blocked + r.blocked, overdue: a.overdue + r.overdue }),
    { done: 0, pending: 0, blocked: 0, overdue: 0 },
  );
  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <div className="border-b border-gray-100 px-4 py-3">
        <h3 className="text-base font-semibold text-gray-950">{t("Progress")}</h3>
      </div>
      {isLoading ? (
        <div className="flex min-h-24 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-teal-600" aria-hidden="true" /></div>
      ) : (
        <div className="p-4">
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <SummaryMetric label={t("Done")} value={totals.done} tone="text-emerald-700" />
            <SummaryMetric label={t("Pending")} value={totals.pending} tone="text-gray-700" />
            <SummaryMetric label={t("Blocked")} value={totals.blocked} tone="text-red-700" />
            <SummaryMetric label={t("Overdue")} value={totals.overdue} tone="text-amber-700" />
          </div>
          {rows.length === 0 ? (
            <p className="text-sm text-gray-500">{t("No one assigned yet.")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-2 font-semibold">{ownerHeader}</th>
                    <th className="px-3 py-2 font-semibold">{t("Done")}</th>
                    <th className="px-3 py-2 font-semibold">{t("Pending")}</th>
                    <th className="px-3 py-2 font-semibold">{t("Blocked")}</th>
                    <th className="px-3 py-2 font-semibold">{t("Overdue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.fellow_id ?? "unassigned"} className="border-t border-gray-100">
                      <td className="px-3 py-2 font-medium text-gray-950">{r.fellow_name ?? r.fellow_id ?? t("Unassigned")}</td>
                      <td className="px-3 py-2 text-gray-700">{r.done}</td>
                      <td className="px-3 py-2 text-gray-700">{r.pending}</td>
                      <td className="px-3 py-2 text-gray-700">{r.blocked}</td>
                      <td className="px-3 py-2 text-gray-700">{r.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SummaryMetric({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-2">
      <p className="text-xs font-medium uppercase text-gray-500">{label}</p>
      <p className={`mt-0.5 text-2xl font-semibold ${tone}`}>{value}</p>
    </div>
  );
}

function AddFieldForm({
  templateId,
  targetType,
  usedKeys,
  nextSort,
}: {
  templateId: string;
  targetType: TrackerTargetType;
  usedKeys: string[];
  nextSort: number;
}) {
  const t = useT();
  const add = useAddTrackerFields(templateId);
  const sources = sourcesFor(targetType);
  const paths = pathsFor(targetType);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [fieldType, setFieldType] = useState<TrackerFieldType>("text");
  const [optionsText, setOptionsText] = useState("");
  const [source, setSource] = useState<TrackerFieldSource>("input");
  const [sourcePath, setSourcePath] = useState(paths[0] ?? "");
  const [required, setRequired] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const inputClass = "h-10 rounded-md border border-gray-300 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

  async function save() {
    setErr(null);
    if (!label.trim()) { setErr(msg("Add a label.")); return; }
    const isSelect = fieldType === "select" || fieldType === "multiselect";
    const options = isSelect ? optionsText.split(",").map((o) => o.trim()).filter(Boolean) : null;
    if (isSelect && (!options || options.length === 0)) { setErr(msg("Add at least one choice.")); return; }
    if (source === "profile" && !sourcePath) { setErr(msg("Pick where it's filled from.")); return; }
    const field: TrackerField = {
      field_key: fieldKey(label, new Set(usedKeys)),
      label: label.trim(),
      field_type: fieldType,
      options,
      source,
      source_path: source === "profile" ? sourcePath : null,
      required,
      visible_if: null,
      sort_order: nextSort,
    };
    try {
      await add.mutateAsync({ fields: [field] });
      setLabel(""); setOptionsText(""); setRequired(false); setSource("input"); setFieldType("text"); setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : msg("Could not add the field."));
    }
  }

  if (!open) {
    return (
      <div className="border-t border-gray-100 px-4 py-3">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t("Add field")}
        </button>
      </div>
    );
  }

  return (
    <div className="border-t border-gray-100 bg-gray-50/60 px-4 py-3">
      <div className="grid items-end gap-2 md:grid-cols-5">
        <input value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} placeholder={t("Field label")} className={inputClass} />
        <select value={fieldType} onChange={(e) => setFieldType(e.target.value as TrackerFieldType)} className={inputClass}>
          {FIELD_TYPES.map((ft) => <option key={ft} value={ft}>{t(ft)}</option>)}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value as TrackerFieldSource)} className={inputClass}>
          {sources.map((s) => <option key={s} value={s}>{s === "profile" ? t("Auto-filled") : t("You enter")}</option>)}
        </select>
        {source === "profile" ? (
          <select value={sourcePath} onChange={(e) => setSourcePath(e.target.value)} className={inputClass}>
            {paths.map((p) => <option key={p} value={p}>{t(profilePathLabel(p))}</option>)}
          </select>
        ) : (fieldType === "select" || fieldType === "multiselect") ? (
          <input value={optionsText} onChange={(e) => setOptionsText(e.target.value)} placeholder={t("choices: a, b")} className={inputClass} />
        ) : (
          <div />
        )}
        <label className="flex items-center gap-1.5 text-xs font-medium text-gray-600">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> {t("Required")}
        </label>
      </div>
      {err && <p className="mt-2 text-xs text-red-700">{t(err)}</p>}
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={save} disabled={add.isPending} className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {add.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />} {t("Add field")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">{t("Cancel")}</button>
      </div>
    </div>
  );
}

function EditTemplate({
  template,
  canShareExternally,
  onDone,
}: { template: TrackerTemplate; canShareExternally: boolean; onDone: () => void }) {
  const t = useT();
  const update = useUpdateTrackerTemplate(template.id);
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? "");
  const [deadline, setDeadline] = useState(template.deadline ? template.deadline.slice(0, 10) : "");
  const [status, setStatus] = useState<TrackerTemplate["status"]>(template.status);
  const [recurrence, setRecurrence] = useState<"" | TrackerRecurrence>((template.recurrence_frequency as TrackerRecurrence) ?? "");
  const [startsOn, setStartsOn] = useState(template.starts_on ?? "");
  const [endsOn, setEndsOn] = useState(template.ends_on ?? "");
  const [requirePhoto, setRequirePhoto] = useState(template.require_photo);
  const [requireGeo, setRequireGeo] = useState(template.require_geo_verification);
  const [priority, setPriority] = useState<TrackerPriority>(template.priority ?? "medium");
  const [partnerVisible, setPartnerVisible] = useState(Boolean(template.partner_visible));
  const [err, setErr] = useState<string | null>(null);

  // Partners are seated per programme, so a task with no programme has nobody to share
  // with. The server refuses `true` in that case; mirror the rule here rather than
  // letting the author tick a box that will bounce.
  const hasProgramme = Boolean(template.programme_id);

  const inputClass = "h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

  async function save() {
    setErr(null);
    if (recurrence && startsOn && endsOn && endsOn < startsOn) {
      setErr(msg("The end date must be on or after the start date."));
      return;
    }
    try {
      await update.mutateAsync({
        name: name.trim(),
        description: description.trim() || null,
        // A repeating task has no due date — its start/end window takes that role.
        deadline: !recurrence && deadline ? deadline : null,
        starts_on: recurrence && startsOn ? startsOn : null,
        ends_on: recurrence && endsOn ? endsOn : null,
        status,
        recurrence_frequency: recurrence || null,
        require_photo: requirePhoto,
        require_geo_verification: requireGeo,
        priority,
        // Only send the sharing flag when this user may decide it. Sending the
        // unchanged value would still trip the server's permission check.
        ...(canShareExternally ? { partner_visible: partnerVisible } : {}),
      });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : msg("Could not save."));
    }
  }

  return (
    <div className="grid gap-4 rounded-lg border border-teal-200 bg-teal-50/40 p-5 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm font-medium text-gray-700 sm:col-span-2">
        {t("Task name")}
        <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-gray-700 sm:col-span-2">
        {t("Description")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
      </label>
      {!recurrence && (
        <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
          {t("Due date")}
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputClass} />
        </label>
      )}
      {recurrence && (
        <>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            {t("Starts on (optional)")}
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
            {t("Ends on (optional)")}
            <input type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} className={inputClass} />
          </label>
        </>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
        {t("Repeats")}
        <select value={recurrence} onChange={(e) => setRecurrence(e.target.value as "" | TrackerRecurrence)} className={inputClass}>
          <option value="">{t("One-time")}</option>
          <option value="daily">{t("Every day")}</option>
          <option value="weekly">{t("Every week")}</option>
          <option value="monthly">{t("Every month")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
        {t("Status")}
        <select value={status} onChange={(e) => setStatus(e.target.value as TrackerTemplate["status"])} className={inputClass}>
          <option value="draft">{t("Draft")}</option>
          <option value="active">{t("Active")}</option>
          <option value="archived">{t("Ended")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
        {t("Priority")}
        <select value={priority} onChange={(e) => setPriority(e.target.value as TrackerPriority)} className={inputClass}>
          <option value="low">{t("Low")}</option>
          <option value="medium">{t("Medium")}</option>
          <option value="high">{t("High")}</option>
        </select>
      </label>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <span className="text-sm font-medium text-gray-700">{t("Proof of visit")}</span>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={requirePhoto} onChange={(e) => setRequirePhoto(e.target.checked)} />
          {t("Require a photo")}
        </label>
        {/* Needs a single school to measure against, which a staff task does not have. */}
        {template.target_type !== "fellow" && (
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={requireGeo} onChange={(e) => setRequireGeo(e.target.checked)} />
            {t("Verify school visit using photo location metadata")}
          </label>
        )}
      </div>
      {/* Sharing outside the organisation. Same warning-shaped block as the builder,
          because it is the only control here whose effect leaves the building. */}
      {canShareExternally && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 sm:col-span-2">
          <span className="text-sm font-medium text-amber-900">{t("Share outside the organisation")}</span>
          <label className="flex items-start gap-2 text-sm text-amber-900">
            <input
              type="checkbox"
              className="mt-1"
              checked={partnerVisible}
              disabled={!hasProgramme}
              onChange={(e) => setPartnerVisible(e.target.checked)}
            />
            <span>{t("Let government and funding officials seated in this programme follow this task")}</span>
          </label>
          {/* Disabled rather than hidden, with the reason stated — a vanished control
              reads as a missing feature. */}
          {!hasProgramme && (
            <p className="ml-6 text-xs text-amber-800">
              {t("This task has no programme, and officials are seated per programme, so there is nobody to share it with.")}
            </p>
          )}
          {partnerVisible && hasProgramme && (
            <p className="ml-6 text-xs text-amber-800">
              {t("They will see every record of this task: the school, the {role} who last updated it, what they filled in, whether it is late or blocked, and — where this task requires them — the proof photographs and their GPS coordinates. Only officials already seated in this programme, and only this task. You can switch it off again, but anything already downloaded stays downloaded.", { role: t(IN_CHARGE_LOWER) })}
            </p>
          )}
        </div>
      )}
      {err && <p className="text-sm text-red-700 sm:col-span-2">{t(err)}</p>}
      <div className="flex items-center gap-2 sm:col-span-2">
        <button type="button" onClick={save} disabled={update.isPending} className="inline-flex items-center gap-2 rounded-md bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {update.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {t("Save changes")}
        </button>
        <button type="button" onClick={onDone} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">{t("Cancel")}</button>
      </div>
    </div>
  );
}

function fieldHint(f: TrackerField, t: Translate): string {
  if (f.source === "profile") return t("Filled in automatically from the record.");
  if (f.field_type === "select" && f.options?.length) return t("Choose one: {options}", { options: f.options.join(", ") });
  if (f.field_type === "multiselect" && f.options?.length) return t("Choose any: {options}", { options: f.options.join(", ") });
  if (f.field_type === "date") return t("Pick a date.");
  if (f.field_type === "url") return t("Paste a link.");
  if (f.field_type === "boolean") return t("Yes / No.");
  if (f.field_type === "number") return t("Enter a number.");
  return "";
}

function Meta({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : ""}>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-gray-900">{value}</dd>
    </div>
  );
}

function StatusPill({ label, tone }: { label: string; tone: "green" | "gray" | "amber" }) {
  const toneClass = { green: "bg-emerald-50 text-emerald-700", gray: "bg-gray-100 text-gray-700", amber: "bg-amber-50 text-amber-700" }[tone];
  return <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${toneClass}`}>{label}</span>;
}

/** English keeps the stem-stripped wording it always had ("Every dai"); other languages use the full phrases. */
const capitalised = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function recurrenceLabel(freq: string, t: Translate): string {
  const full: Record<string, string> = { daily: msg("Every day"), weekly: msg("Every week"), monthly: msg("Every month") };
  return t.locale === "en" || !full[freq] ? `Every ${freq.replace(/ly$/, "")}` : t(full[freq]);
}

function formatDate(value: string, t: Translate): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(t.dateLocale(), { day: "2-digit", month: "short", year: "numeric" });
}

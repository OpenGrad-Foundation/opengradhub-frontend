"use client";

import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileUp, Loader2, ShieldAlert, X } from "lucide-react";
import {
  saveTrackerBatch, saveTrackerBatchOnBehalf,
  type TrackerField, type TrackerGridRow, type TrackerTemplate,
} from "@/lib/tracker-api";
import { groupEditsByAuthority } from "@/lib/tracker-authority";
import { useInvalidate } from "@/lib/mutations/invalidation";
import {
  CONTEXT_HEADERS, PROBLEM_HEADER, RECORD_ID_HEADER, editableFields, headersByFieldKey,
} from "@/lib/tracker-bulk-fill";
import { SheetReadError, downloadRows, parseSheetFile } from "@/lib/tracker-bulk-file";
import {
  buildFailedRows, prepareUpload, submittableEdits,
  type PreparedRow, type PreparedSheet,
} from "@/lib/tracker-bulk-validate";
import { submitBulkEdits, type BulkSubmitProgress } from "@/lib/tracker-bulk-submit";
import { useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n/core";

type Phase =
  | { kind: "picking" }
  | { kind: "reading" }
  | { kind: "preview"; fileName: string; sheet: PreparedSheet }
  | { kind: "submitting"; fileName: string; sheet: PreparedSheet; progress: BulkSubmitProgress }
  | { kind: "done"; fileName: string; sheet: PreparedSheet; saved: number; failures: Map<string, string> };

/**
 * Uploads a filled-in copy of a task's spreadsheet back into the grid.
 *
 * The file is checked against the rows currently on screen before anything is sent: rows that
 * cannot be saved are shown with the reason, and only the rest go to the server. Saving happens
 * in chunks so one bad row cannot discard the whole upload, and whatever still fails server-side
 * comes back listed and downloadable.
 *
 * With `onBehalfReason` (a fill-on-behalf session) rows the viewer may only override go to the
 * override route, one doer per request as that route requires, carrying the session's reason.
 */
export function TrackerBulkUploadPanel({
  template,
  columns,
  rows,
  onBehalfReason,
  onBehalfLabel,
  onClose,
}: {
  template: TrackerTemplate;
  columns: TrackerField[];
  rows: TrackerGridRow[];
  onBehalfReason?: string;
  onBehalfLabel?: string;
  onClose: () => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "picking" });
  const [error, setError] = useState<string | null>(null);

  const fields = useMemo(() => editableFields(columns), [columns]);

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError(null);
    setPhase({ kind: "reading" });
    try {
      const { headers, rows: sheetRows } = await parseSheetFile(file, t);
      const sheet = prepareUpload(columns, rows, headers, sheetRows, t);
      setPhase({ kind: "preview", fileName: file.name, sheet });
    } catch (err) {
      setError(err instanceof SheetReadError || err instanceof Error ? err.message : t("That file could not be read."));
      setPhase({ kind: "picking" });
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function onSubmit(fileName: string, sheet: PreparedSheet) {
    const edits = submittableEdits(sheet.rows);
    if (edits.length === 0) return;
    setError(null);
    const total = edits.length;
    setPhase({ kind: "submitting", fileName, sheet, progress: { attempted: 0, total } });

    // Each run hits exactly one route (and, for overrides, one doer), so a failed chunk's
    // bisection retry never re-sends a row another route already saved.
    const runs: { edits: typeof edits; save: (batch: typeof edits) => Promise<unknown> }[] = [];
    const failures = new Map<string, string>();
    if (onBehalfReason) {
      const { own, byDoer } = groupEditsByAuthority(edits, new Map(rows.map((r) => [r.record_id, r])), true);
      runs.push({ edits: own, save: saveTrackerBatch });
      for (const g of byDoer) runs.push({ edits: g.edits, save: (batch) => saveTrackerBatchOnBehalf(onBehalfReason, batch) });
      const routed = new Set([...own, ...byDoer.flatMap((g) => g.edits)].map((e) => e.record_id));
      for (const e of edits) if (!routed.has(e.record_id)) failures.set(e.record_id, "You cannot fill this row from here.");
    } else {
      runs.push({ edits, save: saveTrackerBatch });
    }

    let saved = 0;
    let done = failures.size;
    for (const run of runs) {
      const base = done;
      const result = await submitBulkEdits(
        run.save,
        run.edits,
        ({ attempted }) => setPhase((p) => (p.kind === "submitting" ? { ...p, progress: { attempted: base + attempted, total } } : p)),
      );
      saved += result.savedRecordIds.length;
      result.failures.forEach((msg, id) => failures.set(id, msg));
      done = base + run.edits.length;
    }
    // One refresh at the end: the chunks and any bisection retries would otherwise each
    // trigger their own refetch of the grid while the upload is still running.
    invalidate("tracker");
    setPhase({ kind: "done", fileName, sheet, saved, failures });
  }

  async function onDownloadFailed(sheet: PreparedSheet, failures: Map<string, string>) {
    const failedRows = buildFailedRows(columns, sheet.rows, failures);
    const byKey = headersByFieldKey(columns);
    const headers = [
      RECORD_ID_HEADER, ...CONTEXT_HEADERS, PROBLEM_HEADER,
      ...fields.map((f) => byKey.get(f.field_key)!),
    ];
    await downloadRows(`${template.code || "task"}-rows-to-fix`, headers, failedRows, "csv");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Bulk upload for {name}", { name: template.name })}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
          <div>
            <h2 className="text-base font-semibold text-gray-950">{t("Bulk upload")}</h2>
            <p className="text-xs text-gray-500">{template.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("Close")} className="rounded p-1 text-gray-500 hover:bg-gray-100">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-auto px-5 py-4">
          {onBehalfReason && (
            <p className="mb-3 flex items-start gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                <span className="font-semibold">{t("Filling as {who}", { who: onBehalfLabel ?? t("your team") })}</span>
                {" — "}{t("every row saved from this file is recorded with your name and reason:")}{" "}
                &ldquo;{onBehalfReason}&rdquo;
              </span>
            </p>
          )}
          {error && (
            <p className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t(error)}</p>
          )}

          {(phase.kind === "picking" || phase.kind === "reading") && (
            <div className="space-y-3">
              <p className="text-sm text-gray-600">
                {t("Download this task's spreadsheet, fill in the blank cells, then upload it here. Cells you leave blank stay as they are — nothing is cleared.")}
              </p>
              <input
                ref={inputRef}
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => void onPick(e.target.files?.[0])}
                disabled={phase.kind === "reading"}
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-teal-600 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-teal-700"
              />
              {phase.kind === "reading" && (
                <p className="flex items-center gap-2 text-sm text-gray-600">
                  <Loader2 className="h-4 w-4 animate-spin" /> {t("Reading the file…")}
                </p>
              )}
            </div>
          )}

          {(phase.kind === "preview" || phase.kind === "submitting") && (
            <PreviewTable sheet={phase.sheet} fields={fields} />
          )}

          {phase.kind === "done" && (
            <ResultSummary saved={phase.saved} failures={phase.failures} sheet={phase.sheet} />
          )}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-3">
          <FooterStatus phase={phase} />
          <div className="flex items-center gap-2">
            {phase.kind === "done" && phase.failures.size > 0 && (
              <button
                type="button"
                onClick={() => void onDownloadFailed(phase.sheet, phase.failures)}
                className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
              >
                <Download className="h-4 w-4" /> {t("Download rows to fix")}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            >
              {phase.kind === "done" ? t("Close") : t("Cancel")}
            </button>
            {phase.kind === "preview" && (
              <button
                type="button"
                onClick={() => void onSubmit(phase.fileName, phase.sheet)}
                disabled={phase.sheet.fatal.length > 0 || submittableEdits(phase.sheet.rows).length === 0}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FileUp className="h-4 w-4" />
                {t.n(submittableEdits(phase.sheet.rows).length, "Upload {count} row", "Upload {count} rows")}
              </button>
            )}
            {phase.kind === "submitting" && (
              <button type="button" disabled className="inline-flex items-center gap-1.5 rounded-md bg-teal-600 px-3 py-1.5 text-sm font-medium text-white opacity-70">
                <Loader2 className="h-4 w-4 animate-spin" /> {t("Uploading…")}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

function FooterStatus({ phase }: { phase: Phase }) {
  const t = useT();
  if (phase.kind === "preview") {
    const ready = submittableEdits(phase.sheet.rows).length;
    const bad = phase.sheet.rows.filter((r) => r.errors.length > 0).length;
    const skipped = phase.sheet.rows.filter((r) => r.unchanged).length;
    return (
      <p className="text-xs text-gray-600">
        {t.n(ready, "{count} row ready", "{count} rows ready")}
        {bad > 0 && <span className="text-red-600"> · {t("{count} with problems", { count: bad })}</span>}
        {skipped > 0 && <span className="text-gray-500"> · {t("{count} unchanged", { count: skipped })}</span>}
      </p>
    );
  }
  if (phase.kind === "submitting")
    return (
      <p className="text-xs text-gray-600">
        {t("Saving {attempted} of {total}…", { attempted: phase.progress.attempted, total: phase.progress.total })}
      </p>
    );
  return <span />;
}

function PreviewTable({ sheet, fields }: { sheet: PreparedSheet; fields: TrackerField[] }) {
  const t = useT();
  if (sheet.fatal.length > 0)
    return (
      <div className="space-y-2">
        {sheet.fatal.map((f, i) => (
          <p key={i} className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{t(f)}</p>
        ))}
      </div>
    );

  if (sheet.rows.length === 0)
    return <p className="text-sm text-gray-600">{t("That file has no rows in it.")}</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
            <th className="px-2 py-2 font-medium">{t("Row")}</th>
            <th className="px-2 py-2 font-medium">{t("Who")}</th>
            <th className="px-2 py-2 font-medium">{t("Changes")}</th>
            <th className="px-2 py-2 font-medium">{t("Status")}</th>
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((r) => (
            <PreviewRow key={`${r.sheetRow}-${r.recordId}`} row={r} fields={fields} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PreviewRow({ row, fields }: { row: PreparedRow; fields: TrackerField[] }) {
  const t = useT();
  const labelOf = (key: string) => fields.find((f) => f.field_key === key)?.label ?? key;
  const bad = row.errors.length > 0;
  return (
    <tr className={"border-b border-gray-100 align-top " + (bad ? "bg-red-50/60" : "")}>
      <td className="px-2 py-2 text-xs text-gray-500">{row.sheetRow}</td>
      <td className="px-2 py-2 text-gray-800">{row.label}</td>
      <td className="px-2 py-2 text-gray-700">
        {Object.keys(row.values).length === 0 ? (
          <span className="text-xs text-gray-400">—</span>
        ) : (
          <ul className="space-y-0.5 text-xs">
            {Object.keys(row.values).map((k) => (
              <li key={k}>
                <span className="text-gray-500">{labelOf(k)}:</span>{" "}
                <span className="font-medium">{formatPreview(row.values[k], t)}</span>
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="px-2 py-2">
        {bad ? (
          <ul className="space-y-0.5">
            {row.errors.map((e, i) => (
              <li key={i} className="flex items-start gap-1 text-xs text-red-700">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {t(e.message)}
              </li>
            ))}
          </ul>
        ) : row.unchanged ? (
          <span className="text-xs text-gray-400">{t("Nothing new")}</span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-teal-700">
            <CheckCircle2 className="h-3 w-3" /> {t("Ready")}
          </span>
        )}
        {row.warnings.map((w, i) => (
          <p key={i} className="mt-0.5 text-xs text-amber-700">{t(w.message)}</p>
        ))}
      </td>
    </tr>
  );
}

function ResultSummary({
  saved, failures, sheet,
}: { saved: number; failures: Map<string, string>; sheet: PreparedSheet }) {
  const t = useT();
  const byRecord = new Map(sheet.rows.map((r) => [r.recordId, r] as const));
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-sm text-gray-800">
        <CheckCircle2 className="h-4 w-4 text-teal-600" />
        {t.n(saved, "{count} row saved.", "{count} rows saved.")}
        {failures.size > 0 && ` ${t("{count} could not be saved.", { count: failures.size })}`}
      </p>
      {failures.size > 0 && (
        <div className="rounded border border-red-200 bg-red-50 p-3">
          <p className="mb-2 text-xs font-medium text-red-800">
            {t("These rows were left unchanged. Everything else has already been saved.")}
          </p>
          <ul className="space-y-1">
            {Array.from(failures.entries()).map(([recordId, message]) => (
              <li key={recordId} className="text-xs text-red-700">
                <span className="font-medium">
                  {byRecord.get(recordId)?.label ?? recordId}
                  {byRecord.get(recordId) ? ` (${t("row {n}", { n: byRecord.get(recordId)!.sheetRow })})` : ""}:
                </span>{" "}
                {t(message)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function formatPreview(v: unknown, t: Translate): string {
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? t("Yes") : t("No");
  return String(v ?? "");
}

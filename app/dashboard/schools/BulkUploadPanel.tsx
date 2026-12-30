"use client";

import { useEffect, useState } from "react";
import Papa from "papaparse";
import { bulkUploadSchools, getProgrammes, getSchoolTemplateUrl, type Programme } from "@/lib/api";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { isKnownState, isValidDistrictForState, normState, ALL_STATE, STATES, resolveState, resolveDistrict } from "@/lib/geo";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { ZONE } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";
import { labelStyle, closeBtnStyle, formLabelStyle, inputStyle } from "./styles";

// Mirrors SCHOOL_CSV_COLUMNS in the backend schools service. The three geo columns
// are optional — they only enable school-visit verification for that school.
const HEADERS = [
  "name", "district", "state", "code", "latitude", "longitude", "verification_radius_m",
] as const;
const HEADER_LABELS: Record<string, string> = {
  name: msg("Name"), district: ZONE, state: msg("State"), code: msg("Code"),
  latitude: msg("Latitude"), longitude: msg("Longitude"), verification_radius_m: msg("Radius (m)"),
};

function csvEscape(val: string): string {
  if (val.includes(",") || val.includes('"') || val.includes("\n")) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function downloadErroredCsv(result: { skippedRows: Array<Record<string, string>>; errors: string[] }) {
  const cols = [...HEADERS, "error"];
  const lines = [cols.join(",")];
  for (const row of result.skippedRows) {
    const reason = result.errors.find((e) => row.name && e.includes(`"${row.name}"`)) ?? "see report";
    lines.push([...HEADERS.map((h) => csvEscape(row[h] ?? "")), csvEscape(reason)].join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "schools_errored_rows.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function SchoolBulkUploadPanel({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [result, setResult] = useState<{ created: number; skipped: number; errors: string[]; corrections: string[]; skippedRows: Array<Record<string, string>> } | null>(null);
  const invalidate = useInvalidate();
  // Optional: attach every created school to one programme. Only offered to
  // callers who can administer programmes; the server re-checks per programme.
  const { has } = usePermissions();
  const canAttachProgramme = has(PERM.programmes.manage);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [programmeId, setProgrammeId] = useState<string>("");
  useEffect(() => {
    if (!canAttachProgramme) return;
    let cancelled = false;
    getProgrammes(false)
      .then((list) => { if (!cancelled) setProgrammes(list.filter((p) => p.is_member || has(PERM.scope.unrestricted))); })
      .catch(() => { if (!cancelled) setProgrammes([]); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAttachProgramme]);

  useEffect(() => {
    if (!file) { setRows([]); setParseError(null); return; }
    let cancelled = false;
    setRows([]); setParseError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (cancelled) return;
      const text = typeof reader.result === "string" ? reader.result : "";
      try {
        const parsed = Papa.parse<Record<string, string>>(text, {
          header: true,
          preview: 500,
          skipEmptyLines: true,
          transform: (v) => (typeof v === "string" ? v.trim() : String(v ?? "")),
        });
        if (parsed.errors?.length) { setParseError(parsed.errors[0].message || msg("Invalid CSV format.")); return; }
        const data = (parsed.data ?? []).filter((r) => r && Object.keys(r).length > 0);
        setRows(data.map((r) => ({
          // "zone" is what the column is called on screen; older templates and the
          // backend still say "district", so accept either spelling on the way in.
          name: r.name ?? "", district: r.district ?? r.zone ?? "", state: r.state ?? "", code: r.code ?? "",
          latitude: r.latitude ?? "", longitude: r.longitude ?? "",
          verification_radius_m: r.verification_radius_m ?? "",
        })));
      } catch {
        setParseError(msg("Failed to parse CSV. Please use the downloaded template."));
      }
    };
    reader.onerror = () => { if (!cancelled) setParseError(msg("Could not read the file.")); };
    reader.readAsText(file);
    return () => { cancelled = true; };
  }, [file]);

  function updateCell(idx: number, col: string, value: string) {
    setRows((prev) => { const next = [...prev]; next[idx] = { ...next[idx], [col]: value }; return next; });
  }
  function deleteRow(idx: number) {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  }

  // Per-row validation: name required; code duplicated within staged rows.
  const codeCounts = new Map<string, number>();
  for (const r of rows) {
    const c = (r.code ?? "").trim().toLowerCase();
    if (c) codeCounts.set(c, (codeCounts.get(c) ?? 0) + 1);
  }
  function rowErrors(r: Record<string, string>): string[] {
    const errs: string[] = [];
    if (!r.name?.trim()) errs.push(msg("Name"));
    if (!r.state?.trim()) errs.push(msg("State"));
    else if (normState(r.state) !== ALL_STATE && !r.district?.trim()) errs.push(ZONE);
    const c = (r.code ?? "").trim().toLowerCase();
    if (c && (codeCounts.get(c) ?? 0) > 1) errs.push(msg("Duplicate code"));
    errs.push(...geoRowErrors(r));
    return errs;
  }
  const errsPerRow = rows.map(rowErrors);
  // Non-blocking geo warnings: unknown state, or district not in that state.
  function rowWarnings(r: Record<string, string>): string[] {
    const warns: string[] = [];
    const st = (r.state ?? "").trim();
    const di = (r.district ?? "").trim();
    if (st && !isKnownState(st)) {
      warns.push(t("Unknown state"));
    } else if (st && di && !isValidDistrictForState(st, di)) {
      const label = STATES.find((s) => s.value === normState(st))?.label ?? st;
      warns.push(t("{zone} not in {state}", { zone: t(ZONE), state: label }));
    }
    return warns;
  }
  const resolved = rows.map((r) => {
    const rs = resolveState(r.state ?? "");
    const state = rs.status === "exact" || rs.status === "corrected" ? rs.value : (r.state ?? "");
    const rd = resolveDistrict(state, r.district ?? "");
    const district = rd.status === "exact" || rd.status === "corrected" ? rd.value : (r.district ?? "");
    return { state, district, stateStatus: rs, districtStatus: rd };
  });
  const resolvedRows = rows.map((r, i) => ({ ...r, state: resolved[i].state, district: resolved[i].district }));
  const warnsPerRow = resolvedRows.map(rowWarnings);
  const warnCount = warnsPerRow.filter((w) => w.length > 0).length;
  const readyRows = rows.filter((_, i) => errsPerRow[i].length === 0);
  const readyCount = readyRows.length;
  const errorCount = rows.length - readyCount;
  const readyResolved = resolvedRows.filter((_, i) => errsPerRow[i].length === 0);

  async function doUpload(toUpload: Array<Record<string, string>>) {
    if (!toUpload.length) return;
    setUploading(true);
    try {
      const csv = [
        HEADERS.join(","),
        ...toUpload.map((row) => HEADERS.map((h) => csvEscape(row[h] ?? "")).join(",")),
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const newFile = new File([blob], file?.name ?? "schools.csv", { type: "text/csv" });
      const res = await bulkUploadSchools(newFile, programmeId || null);
      invalidate('schools');
      if (programmeId) invalidate('programmes');
      setResult(res);
      onDone();
    } catch (err) {
      setResult({ created: 0, skipped: 0, errors: [err instanceof Error ? err.message : msg("Upload failed.")], corrections: [], skippedRows: [] });
    } finally {
      setUploading(false);
    }
  }

  const hasData = rows.length > 0;

  return (
    <div style={{ ...glassCard, textAlign: "left", marginBottom: "24px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <p style={labelStyle}>{t("Bulk Upload Schools")}</p>
        <button onClick={onClose} style={closeBtnStyle}>✕</button>
      </div>

      <a href={getSchoolTemplateUrl()} download="opengrad_schools_template.csv"
        style={{ ...primaryButton, display: "inline-flex", alignItems: "center", gap: "6px", textDecoration: "none", fontSize: "12px", padding: "10px 20px", background: "linear-gradient(135deg, #006d6c 0%, #034852 100%)" }}>
        {t("↓ Download Template CSV")}
      </a>

      {canAttachProgramme && (
        <div style={{ marginTop: "20px" }}>
          <label style={formLabelStyle} htmlFor="bulk-programme">{t("Attach to programme (optional)")}</label>
          <select id="bulk-programme" value={programmeId} onChange={(e) => setProgrammeId(e.target.value)}
            style={{ ...inputStyle, padding: "10px" }}>
            <option value="">{t("— No programme —")}</option>
            {programmes.map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.cohort_label ? ` · ${p.cohort_label}` : ""}</option>
            ))}
          </select>
          <p style={{ margin: "6px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
            {t("Every school created by this upload is attached to the selected programme.")}
          </p>
        </div>
      )}

      <div style={{ marginTop: "20px" }}>
        <label style={formLabelStyle}>{t("Upload CSV File")}</label>
        <input type="file" accept=".csv"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }}
          style={{ ...inputStyle, padding: "10px" }} />
      </div>

      {parseError && (
        <div style={{ marginTop: "12px", padding: "10px 14px", borderRadius: "10px", background: "rgba(229,62,62,0.06)", border: "1px solid rgba(229,62,62,0.2)", fontSize: "12px", fontWeight: 600, color: "#c53030" }}>
          {t(parseError)}
        </div>
      )}

      {hasData && (
        <div style={{ marginTop: "20px" }}>
          <p style={formLabelStyle}>{t("Preview & Edit")}</p>
          <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap", padding: "12px 16px", borderRadius: "12px", marginBottom: "12px", background: errorCount > 0 ? "rgba(229,62,62,0.05)" : "rgba(10,190,98,0.06)", border: `1px solid ${errorCount > 0 ? "rgba(229,62,62,0.2)" : "rgba(10,190,98,0.2)"}` }}>
            <span style={{ fontSize: "13px", fontWeight: 700, color: "#0abe62" }}>{t("✓ {count} ready", { count: readyCount })}</span>
            {errorCount > 0 && <span style={{ fontSize: "13px", fontWeight: 700, color: "#e53e3e" }}>{t("✗ {count} with errors", { count: errorCount })}</span>}
            {warnCount > 0 && (
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#b7791f" }}>
                {t("⚠ {count} to review", { count: warnCount })}
              </span>
            )}
            <div style={{ marginLeft: "auto" }}>
              <button onClick={() => void doUpload(errorCount > 0 ? readyResolved : resolvedRows)} disabled={uploading || readyCount === 0}
                style={{ ...primaryButton, padding: "8px 16px", fontSize: "12px", opacity: uploading || readyCount === 0 ? 0.5 : 1 }}>
                {uploading ? t("Uploading…") : errorCount > 0 ? t("Import Ready Rows ({count})", { count: readyCount }) : t("Import All ({count})", { count: rows.length })}
              </button>
            </div>
          </div>

          <div style={{ overflowX: "auto", borderRadius: "12px", border: "1px solid rgba(3,72,82,0.10)", background: "rgba(255,255,255,0.55)", maxHeight: "400px", overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px", minWidth: "640px" }}>
              <thead style={{ position: "sticky", top: 0, zIndex: 1 }}>
                <tr style={{ background: "rgba(3,72,82,0.07)", textAlign: "left" }}>
                  <th style={{ padding: "9px 10px", width: "32px" }} />
                  {HEADERS.map((h) => (
                    <th key={h} style={{ padding: "9px 10px", color: "rgba(3,72,82,0.7)", textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "10px", fontWeight: 700 }}>
                      {t(HEADER_LABELS[h])}
                    </th>
                  ))}
                  <th style={{ padding: "9px 10px", color: "rgba(3,72,82,0.5)", fontSize: "10px", minWidth: "120px" }}>{t("ERRORS")}</th>
                  <th style={{ padding: "9px 10px", width: "40px" }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const errs = errsPerRow[idx];
                  const hasErr = errs.length > 0;
                  return (
                    <tr key={idx} style={{ borderBottom: "1px solid rgba(3,72,82,0.06)", background: hasErr ? "rgba(229,62,62,0.02)" : "transparent" }}>
                      <td style={{ padding: "6px 8px", textAlign: "center" }}>
                        <span title={hasErr ? errs.map((x) => t(x)).join(", ") : t("Row is valid")}>{hasErr ? "⚠️" : "✅"}</span>
                      </td>
                      {HEADERS.map((col) => {
                        const val = row[col] ?? "";
                        const cellErr =
                          (col === "name" && !val.trim()) ||
                          (col === "state" && !val.trim()) ||
                          (col === "district" && !val.trim() && !!row.state?.trim() && normState(row.state) !== ALL_STATE) ||
                          geoCellInvalid(col, row);
                        const res = col === "state" ? resolved[idx].stateStatus
                                  : col === "district" ? resolved[idx].districtStatus : null;
                        if (res && res.status === "ambiguous" && res.candidates) {
                          return (
                            <td key={col} style={{ padding: "4px 6px" }}>
                              <select value={val} onChange={(e) => updateCell(idx, col, e.target.value)}
                                style={{ width: "100%", padding: "5px 7px", borderRadius: "6px", fontSize: "12px", border: "1.5px solid #b7791f", color: "#034852", boxSizing: "border-box", minWidth: "90px" }}>
                                <option value={val}>{t("{value} (keep)", { value: val })}</option>
                                {res.candidates.map((c) => <option key={c} value={c}>{c}</option>)}
                              </select>
                            </td>
                          );
                        }
                        const corrected = !!res && res.status === "corrected";
                        return (
                          <td key={col} style={{ padding: "4px 6px" }}>
                            <input type="text" value={val}
                              onChange={(e) => updateCell(idx, col, e.target.value)}
                              style={{ width: "100%", padding: "5px 7px", borderRadius: "6px", fontSize: "12px", color: "#034852",
                                background: cellErr ? "rgba(229,62,62,0.04)" : corrected ? "rgba(10,190,98,0.06)" : "transparent",
                                border: cellErr ? "1.5px solid #e53e3e" : corrected ? "1.5px solid #0abe62" : "1px solid transparent",
                                outline: "none", boxSizing: "border-box", minWidth: "90px" }}
                              placeholder={cellErr ? t("Required") : ""} />
                            {corrected && (
                              <span style={{ display: "block", fontSize: "10px", color: "#0abe62", fontWeight: 600 }}>
                                {val} → {res!.value}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td style={{ padding: "6px 10px", minWidth: "120px" }}>
                        {hasErr && <span style={{ fontSize: "11px", color: "#e53e3e", fontWeight: 600 }}>{errs.map((x) => t(x)).join(", ")}</span>}
                        {warnsPerRow[idx].length > 0 && (
                          <span style={{ display: "block", fontSize: "11px", color: "#b7791f", fontWeight: 600 }}>
                            ⚠ {warnsPerRow[idx].join(", ")}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: "6px 8px", textAlign: "center" }}>
                        <button onClick={() => deleteRow(idx)} title={t("Remove row")}
                          style={{ background: "none", border: "none", cursor: "pointer", fontSize: "13px", color: "#c53030" }}>🗑</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p style={{ margin: "8px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.45)" }}>
            {t.n(rows.length, "{count} row loaded. Click any cell to edit; use 🗑 to remove a row.", "{count} rows loaded. Click any cell to edit; use 🗑 to remove a row.", { count: rows.length })}
          </p>
        </div>
      )}

      {result && (
        <div style={{ marginTop: "20px", padding: "16px", borderRadius: "12px", background: "rgba(3,72,82,0.04)" }}>
          <p style={{ fontWeight: 700, color: "#034852", fontSize: "15px" }}>
            {result.skipped > 0
              ? t.n(result.created, "✅ {count} school created, ⚠️ {skipped} skipped", "✅ {count} schools created, ⚠️ {skipped} skipped", { count: result.created, skipped: result.skipped })
              : t.n(result.created, "✅ {count} school created", "✅ {count} schools created", { count: result.created })}
          </p>
          {result.errors.length > 0 && (
            <ul style={{ marginTop: "10px", paddingLeft: "20px", fontSize: "12px", color: "#e53e3e", lineHeight: 1.8 }}>
              {result.errors.map((err, i) => <li key={i}>{t(err)}</li>)}
            </ul>
          )}
          {result.corrections.length > 0 && (
            <details style={{ marginTop: "8px" }}>
              <summary style={{ fontSize: "12px", color: "#0abe62", fontWeight: 700, cursor: "pointer" }}>
                {t.n(result.corrections.length, "{count} auto-correction", "{count} auto-corrections", { count: result.corrections.length })}
              </summary>
              <ul style={{ margin: "6px 0 0", paddingLeft: "20px", fontSize: "11px", color: "#0a7d4a", lineHeight: 1.7 }}>
                {result.corrections.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            </details>
          )}
          {result.skippedRows.length > 0 && (
            <button onClick={() => downloadErroredCsv(result)} style={{ ...primaryButton, marginTop: "10px", padding: "8px 16px", fontSize: "12px", background: "linear-gradient(135deg, #e53e3e 0%, #c53030 100%)" }}>
              {t.n(result.skippedRows.length, "↓ Download {count} errored row", "↓ Download {count} errored rows", { count: result.skippedRows.length })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const glassCard: React.CSSProperties = { background: "#ffffff", border: "1px solid rgba(3,72,82,0.08)", borderRadius: "24px", padding: "32px", boxShadow: "0 4px 16px rgba(0,0,0,0.08)" };
const primaryButton: React.CSSProperties = { padding: "12px 24px", border: "none", borderRadius: "12px", background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)", color: "#ffffff", fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: "14px", cursor: "pointer", whiteSpace: "nowrap" };

/**
 * Optional visit-verification columns. Blank is normal and never an error; only a
 * malformed value is. Mirrors the server rules so a typo is caught before upload.
 */
function geoRowErrors(r: Record<string, string>): string[] {
  const errs: string[] = [];
  const lat = (r.latitude ?? "").trim();
  const lng = (r.longitude ?? "").trim();
  const radius = (r.verification_radius_m ?? "").trim();

  if ((lat === "") !== (lng === "")) {
    errs.push(msg("Latitude and longitude must both be set"));
  } else if (lat !== "") {
    const latN = Number(lat);
    const lngN = Number(lng);
    if (!Number.isFinite(latN) || latN < -90 || latN > 90) errs.push(msg("Latitude"));
    if (!Number.isFinite(lngN) || lngN < -180 || lngN > 180) errs.push(msg("Longitude"));
  }
  if (radius !== "") {
    const n = Number(radius);
    if (!Number.isInteger(n) || n < 25 || n > 5000) errs.push(msg("Radius (25–5000 m)"));
  }
  return errs;
}

/** Which specific geo cell is at fault, so the preview highlights only that one. */
function geoCellInvalid(col: string, row: Record<string, string>): boolean {
  const errs = geoRowErrors(row);
  if (!errs.length) return false;
  if (col === "verification_radius_m") return errs.some((e) => e.startsWith("Radius"));
  if (col === "latitude" || col === "longitude") {
    return errs.some((e) => e.startsWith("Latitude") || e.startsWith("Longitude"));
  }
  return false;
}

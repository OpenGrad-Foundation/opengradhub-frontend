"use client";

import { useState } from "react";
import { usePermissions } from "@/hooks/use-permission";
import { EntityLink } from "./_components/entity-link";
import { useRowNavigation } from "./_components/use-row-navigation";
import { PERM } from "@/lib/permissions";
import { useProgrammes } from "@/lib/queries/programmes";
import { useCreateProgramme } from "@/lib/mutations/programmes";
import { ApiError } from "@/lib/api";
import { PROGRAMME_KINDS } from "@/lib/programme-kinds";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";
import {
  cardStyle, errorStyle, formLabelStyle, inputStyle, labelStyle, memberBadge,
  primaryButton, secondaryButton, tdStyle, thStyle, titleStyle,
} from "./styles";

/** Slug a display name into the A-Z0-9_ shape the API requires. */
function suggestCode(name: string, state: string): string {
  return [name, state]
    .filter(Boolean)
    .join("_")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export default function ProgrammesPage() {
  const t = useT();
  const { has } = usePermissions();
  const canCreate = has(PERM.programmes.create);
  const rowNav = useRowNavigation();
  const [hovered, setHovered] = useState<string | null>(null);

  const [includeArchived, setIncludeArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  const { data: programmes = [], isLoading, error } = useProgrammes(includeArchived);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <div style={labelStyle}>{t("Organisation")}</div>
          <h1 style={titleStyle}>{t("Programmes")}</h1>
        </div>
        <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "rgba(3,72,82,0.75)" }}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            {t("Show archived")}
          </label>
          {canCreate && (
            <button style={primaryButton} onClick={() => setShowCreate(true)}>
              {t("New programme")}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div style={errorStyle}>
          {t(error instanceof ApiError ? error.message : "Failed to load programmes.")}
        </div>
      )}

      <div style={cardStyle}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("Name")}</th>
              <th style={thStyle}>{t("Code")}</th>
              <th style={thStyle}>{t("Kind")}</th>
              <th style={thStyle}>{t("State")}</th>
              <th style={thStyle}>{t("You")}</th>
              <th style={thStyle}>{t("Status")}</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td style={tdStyle} colSpan={6}>{t("Loading…")}</td></tr>
            )}
            {!isLoading && programmes.length === 0 && (
              <tr>
                <td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={6}>
                  {t("No programmes yet.")}{canCreate ? t(" Create one to get started.") : ""}
                </td>
              </tr>
            )}
            {programmes.map((p) => (
              <tr
                key={p.id}
                {...rowNav(`/dashboard/programmes/${p.id}`)}
                onMouseEnter={() => setHovered(p.id)}
                onMouseLeave={() => setHovered((h) => (h === p.id ? null : h))}
                style={{
                  borderTop: "1px solid rgba(3,72,82,0.06)",
                  cursor: "pointer",
                  background: hovered === p.id ? "rgba(10,190,98,0.05)" : undefined,
                  transition: "background 120ms",
                }}
              >
                <td style={tdStyle}>
                  <EntityLink permissions={[PERM.programmes.view]} href={`/dashboard/programmes/${p.id}`} style={{ color: "#0abe62", fontWeight: 700, textDecoration: "none" }}>
                    {p.name}
                  </EntityLink>
                  {p.cohort_label && (
                    <span style={{ marginLeft: 8, fontSize: 12, color: "rgba(3,72,82,0.5)" }}>
                      {p.cohort_label}
                    </span>
                  )}
                </td>
                <td style={{ ...tdStyle, fontFamily: "monospace", fontSize: 12 }}>{p.code}</td>
                <td style={tdStyle}>{p.kind}</td>
                <td style={tdStyle}>{p.state ?? "—"}</td>
                <td style={tdStyle}>
                  {p.is_member
                    ? <span style={memberBadge()}>{t("Member")}</span>
                    : <span style={{ color: "rgba(3,72,82,0.4)" }}>{t("not a member")}</span>}
                </td>
                <td style={tdStyle}>
                  {p.status === "ARCHIVED"
                    ? <span style={{ color: "rgba(3,72,82,0.45)" }}>{t("Archived")}</span>
                    : <span style={{ color: "#067a45", fontWeight: 600 }}>{t("Active")}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCreate && <CreateProgrammeModal onClose={() => setShowCreate(false)} />}
    </div>
  );
}

function CreateProgrammeModal({ onClose }: { onClose: () => void }) {
  const t = useT();
  const create = useCreateProgramme();
  const [name, setName] = useState("");
  const [kind, setKind] = useState("UG");
  const [state, setState] = useState("");
  const [code, setCode] = useState("");
  const [cohort, setCohort] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const effectiveCode = code.trim() || suggestCode(name, state);

  async function submit() {
    setErr(null);
    try {
      await create.mutateAsync({
        code: effectiveCode,
        name: name.trim(),
        kind: kind.trim(),
        state: state.trim() || undefined,
        cohort_label: cohort.trim() || undefined,
      });
      onClose();
    } catch (e) {
      // Surface the server's words: it distinguishes a duplicate code (409)
      // from a malformed one (400), and the fix differs.
      setErr(e instanceof ApiError ? e.message : msg("Failed to create programme."));
    }
  }

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 50 }}
      onClick={onClose}
    >
      <div
        style={{ background: "#fff", borderRadius: 20, padding: 28, width: "min(520px, 100%)", display: "flex", flexDirection: "column", gap: 16 }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={titleStyle}>{t("New programme")}</h2>
        <p style={{ fontSize: 13, color: "rgba(3,72,82,0.65)", margin: 0, lineHeight: 1.6 }}>
          {t("A programme is a track in a place — “UG Kerala”, “CAT Kerala”. You become its first OWNER.")}
        </p>

        <div>
          <label style={formLabelStyle}>{t("Name")}</label>
          {/* i18n-ignore */}
          <input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="UG Kerala" />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={formLabelStyle}>{t("Kind")}</label>
            {/* A dropdown, not free text: kind is immutable after create, and
                every other form in the app validates against this same list.
                Typing "NEET" here used to create a programme that no course,
                batch or user could then be given. */}
            <select style={inputStyle} value={kind} onChange={(e) => setKind(e.target.value)}>
              {PROGRAMME_KINDS.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label style={formLabelStyle}>{t("State")}</label>
            {/* i18n-ignore */}
            <input style={inputStyle} value={state} onChange={(e) => setState(e.target.value)} placeholder="KERALA" />
          </div>
        </div>

        <div>
          <label style={formLabelStyle}>{t("Code")}</label>
          <input
            style={{ ...inputStyle, fontFamily: "monospace" }}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder={effectiveCode || "UG_KERALA"} // i18n-ignore
          />
          <div style={{ fontSize: 11, color: "rgba(3,72,82,0.5)", marginTop: 6 }}>
            {t.rich("Letters, digits and underscores. Permanent once set — leave blank to use {code}.", { code: <code>{effectiveCode || "…"}</code> })}
          </div>
        </div>

        <div>
          <label style={formLabelStyle}>{t("Cohort label (optional)")}</label>
          <input style={inputStyle} value={cohort} onChange={(e) => setCohort(e.target.value)} placeholder={t("AY 2026")} />
        </div>

        {err && <div style={errorStyle}>{t(err)}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 12 }}>
          <button style={secondaryButton} onClick={onClose}>{t("Cancel")}</button>
          <button
            style={{ ...primaryButton, opacity: create.isPending || !name.trim() || !effectiveCode ? 0.6 : 1 }}
            disabled={create.isPending || !name.trim() || !effectiveCode}
            onClick={submit}
          >
            {create.isPending ? t("Creating…") : t("Create")}
          </button>
        </div>
      </div>
    </div>
  );
}

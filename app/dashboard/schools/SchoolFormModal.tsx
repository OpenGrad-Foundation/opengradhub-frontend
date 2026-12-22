"use client";

import { useEffect, useRef, useState } from "react";
import {
  createSchool,
  updateSchool,
  setSchoolFellow,
  getFellows,
  type SchoolOption,
  type FellowOption,
} from "@/lib/api";
import { StateDistrictPicker } from "@/app/dashboard/_components/StateDistrictPicker";
import { IN_CHARGE, IN_CHARGE_LOWER, IN_CHARGE_LOWER_PLURAL, ZONE } from "@/lib/labels";
import { normState, ALL_STATE } from "@/lib/geo";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";
import {
  labelStyle, titleStyle, primaryButton, secondaryButton,
  closeBtnStyle, formLabelStyle, inputStyle,
} from "./styles";

export function SchoolFormModal({
  mode, school, onClose, onSaved,
}: {
  mode: "create" | "edit";
  school?: SchoolOption;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(school?.name ?? "");
  const [district, setDistrict] = useState(school?.district ?? "");
  const [state, setState] = useState(school?.state ?? "");
  const [code, setCode] = useState(school?.code ?? "");
  // Optional school-visit verification geometry. Kept as strings so a half-filled
  // pair can be caught and explained rather than silently coerced to 0.
  const [latitude, setLatitude] = useState(school?.latitude != null ? String(school.latitude) : "");
  const [longitude, setLongitude] = useState(school?.longitude != null ? String(school.longitude) : "");
  const [radius, setRadius] = useState(
    school?.verification_radius_m != null ? String(school.verification_radius_m) : "",
  );
  const [fellowId, setFellowId] = useState<string>(school?.fellow_id ?? "");
  const [fellows, setFellows] = useState<FellowOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const invalidate = useInvalidate();

  useEffect(() => {
    let cancelled = false;
    getFellows()
      .then((rows) => { if (!cancelled) setFellows(rows); })
      .catch(() => { if (!cancelled) setFellows([]); });
    return () => { cancelled = true; };
  }, []);

  const initialFellowId = school?.fellow_id ?? "";

  async function save() {
    if (!name.trim()) { setErr(msg("Name is required.")); return; }
    if (!state.trim()) { setErr(msg("State is required.")); return; }
    if (normState(state) !== ALL_STATE && !district.trim()) {
      setErr(t("{zone} is required (except for All-state schools).", { zone: t(ZONE) }));
      return;
    }
    const geo = parseGeo(latitude, longitude, radius);
    if ("error" in geo) { setErr(geo.error); return; }

    setSaving(true);
    setErr(null);
    try {
      if (mode === "create") {
        const created = await createSchool({ name, district, state, code, ...geo.value });
        if (fellowId) await setSchoolFellow(created.id, fellowId);
      } else if (school) {
        await updateSchool(school.id, { name, district, state, code, ...geo.value });
        if (fellowId !== initialFellowId) {
          await setSchoolFellow(school.id, fellowId || null);
        }
      }
      invalidate('schools', 'users');
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : msg("Save failed."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.18)", backdropFilter: "blur(3px)", zIndex: 40 }}
      />
      {/* Slide-over panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "create" ? t("Add School") : t("Edit School")}
        style={{
          position: "fixed", top: 0, right: 0, bottom: 0, width: "min(520px, 100vw)",
          background: "#ffffff", borderLeft: "1px solid rgba(3,72,82,0.1)",
          boxShadow: "-24px 0 64px rgba(3,72,82,0.12)", zIndex: 41,
          display: "flex", flexDirection: "column", overflow: "hidden",
          animation: "schoolPanelIn 240ms cubic-bezier(0.16,1,0.3,1)",
        }}
      >
        {/* i18n-ignore */}
        <style>{`@keyframes schoolPanelIn { from { transform: translateX(24px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }`}</style>

        {/* Header */}
        <div style={{ padding: "24px 28px 16px", borderBottom: "1px solid rgba(3,72,82,0.08)", display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexShrink: 0 }}>
          <div style={{ minWidth: 0 }}>
            <p style={labelStyle}>{mode === "create" ? t("Add School") : t("Edit School")}</p>
            {mode === "edit" && school && (
              <h2 style={{ ...titleStyle, fontSize: "20px", margin: "4px 0 2px" }}>{school.name}</h2>
            )}
          </div>
          <button onClick={onClose} style={closeBtnStyle} aria-label={t("Close panel")}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: "auto", padding: "20px 28px" }}>
          <div style={{ display: "grid", gap: "14px" }}>
            <div>
              <label style={formLabelStyle} htmlFor="school-name">{t("Name *")}</label>
              <input id="school-name" value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} autoFocus />
            </div>
            <div>
              <label style={formLabelStyle}>{t("State & {zone}", { zone: t(ZONE) })}</label>
              <StateDistrictPicker
                state={state}
                district={district}
                onStateChange={setState}
                onDistrictChange={setDistrict}
                inputStyle={inputStyle}
              />
            </div>
            <div>
              <label style={formLabelStyle}>{t("Code (optional — auto-generated if blank)")}</label>
              {/* i18n-ignore */}
              <input value={code} onChange={(e) => setCode(e.target.value)} style={inputStyle} placeholder="OG-SCH-001" />
            </div>
            <div>
              <label style={formLabelStyle}>{t("Visit verification location (optional)")}</label>
              <p style={{ fontSize: "12px", color: "#5b7280", margin: "0 0 8px" }}>
                {t("Used to check school-visit photos. Leave blank if you don't have the coordinates — visits simply can't be geo-verified until they're set.")}
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <div>
                  <label style={formLabelStyle} htmlFor="school-latitude">{t("Latitude")}</label>
                  <input
                    id="school-latitude" value={latitude} onChange={(e) => setLatitude(e.target.value)}
                    style={inputStyle} inputMode="decimal" placeholder="11.0168"
                  />
                </div>
                <div>
                  <label style={formLabelStyle} htmlFor="school-longitude">{t("Longitude")}</label>
                  <input
                    id="school-longitude" value={longitude} onChange={(e) => setLongitude(e.target.value)}
                    style={inputStyle} inputMode="decimal" placeholder="76.9558"
                  />
                </div>
              </div>
            </div>
            <div>
              <label style={formLabelStyle} htmlFor="school-radius">{t("Verification radius in metres")}</label>
              <input
                id="school-radius" value={radius} onChange={(e) => setRadius(e.target.value)}
                style={inputStyle} inputMode="numeric" placeholder="200"
              />
              <p style={{ fontSize: "12px", color: "#5b7280", margin: "6px 0 0" }}>
                {t("Leave blank to use the default of 200 m. Allowed range 25–5000 m.")}
              </p>
            </div>
            <div>
              <label style={formLabelStyle}>{t("Assigned {inCharge}", { inCharge: t(IN_CHARGE) })}</label>
              <FellowPicker
                fellows={fellows}
                value={fellowId}
                onChange={setFellowId}
                fallbackName={school?.fellow_name ?? null}
              />
            </div>
            {err && <p style={{ color: "#c53030", fontWeight: 600, fontSize: "13px", margin: 0 }}>{t(err)}</p>}
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding: "16px 28px 24px", borderTop: "1px solid rgba(3,72,82,0.08)", flexShrink: 0, display: "flex", gap: "10px", justifyContent: "flex-end" }}>
          <button onClick={onClose} style={secondaryButton}>{t("Cancel")}</button>
          <button onClick={() => void save()} disabled={saving} style={{ ...primaryButton, opacity: saving ? 0.5 : 1 }}>
            {saving ? t("Saving…") : t("Save")}
          </button>
        </div>
      </div>
    </>
  );
}

function FellowPicker({
  fellows, value, onChange, fallbackName,
}: {
  fellows: FellowOption[];
  value: string;
  onChange: (id: string) => void;
  fallbackName?: string | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  const selected = fellows.find((f) => f.id === value) ?? null;
  const hasAssignment = Boolean(value && (selected || fallbackName));

  useEffect(() => {
    if (!open) return;
    function onDocDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [open]);

  const q = query.trim().toLowerCase();
  const filtered = q
    ? fellows.filter((f) =>
        [f.name, f.email].some((v) => (v ?? "").toLowerCase().includes(q)),
      )
    : fellows;

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <div
        onClick={() => setOpen(true)}
        style={{ ...inputStyle, display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", padding: open ? "0" : "12px 16px" }}
      >
        {open ? (
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              selected
                ? t("Search… (current: {name})", { name: selected.name })
                : (value && fallbackName)
                  ? t("Search… (current: {name})", { name: fallbackName })
                  : t("Search {inCharges}…", { inCharges: t(IN_CHARGE_LOWER_PLURAL) })
            }
            style={{ flex: 1, padding: "12px 16px", border: "none", background: "transparent", outline: "none", fontFamily: "var(--font-body)", fontSize: "14px", color: "#034852" }}
          />
        ) : (
          <span style={{ flex: 1, color: hasAssignment ? "#034852" : "rgba(3,72,82,0.5)" }}>
            {selected
              ? `${selected.name}${selected.email ? ` (${selected.email})` : ""}`
              : (value && fallbackName)
                ? t("{name} (list unavailable)", { name: fallbackName })
                : t("— Unassigned —")}
          </span>
        )}
        {hasAssignment && !open && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); pick(""); }}
            aria-label={t("Clear assigned {inCharge}", { inCharge: t(IN_CHARGE_LOWER) })}
            style={{ background: "none", border: "none", color: "rgba(3,72,82,0.5)", cursor: "pointer", padding: "0 8px", fontSize: "14px" }}
          >
            ✕
          </button>
        )}
      </div>

      {open && (
        <div
          role="listbox"
          style={{
            position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, maxHeight: "240px", overflowY: "auto",
            background: "#fff", border: "1px solid rgba(3,72,82,0.12)", borderRadius: "12px",
            boxShadow: "0 12px 32px rgba(3,72,82,0.12)", zIndex: 42,
          }}
        >
          <button
            type="button"
            onClick={() => pick("")}
            style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 14px", background: value === "" ? "rgba(10,190,98,0.06)" : "transparent", border: "none", fontSize: "13px", color: "rgba(3,72,82,0.7)", cursor: "pointer", fontStyle: "italic" }}
          >
            {t("— Unassigned —")}
          </button>
          {filtered.length === 0 ? (
            <p style={{ padding: "12px 14px", margin: 0, fontSize: "13px", color: "rgba(3,72,82,0.5)" }}>
              {t("No fellows match “{query}”.", { query })}
            </p>
          ) : filtered.map((f) => {
            const active = f.id === value;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => pick(f.id)}
                style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 14px", background: active ? "rgba(10,190,98,0.08)" : "transparent", border: "none", borderTop: "1px solid rgba(3,72,82,0.06)", fontSize: "13px", color: "#034852", cursor: "pointer" }}
              >
                <div style={{ fontWeight: 600 }}>{f.name}</div>
                {f.email && <div style={{ fontSize: "11px", color: "rgba(3,72,82,0.55)" }}>{f.email}</div>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

type GeoValue = {
  latitude: number | null;
  longitude: number | null;
  verification_radius_m: number | null;
};

/**
 * Validate the optional coordinate/radius trio before sending.
 *
 * Mirrors the server rules (which remain authoritative) so a typo is explained in the
 * form instead of coming back as a database constraint error. Coordinates are
 * both-or-neither: half a pair cannot locate anything.
 */
function parseGeo(lat: string, lng: string, radius: string): { value: GeoValue } | { error: string } {
  const latText = lat.trim();
  const lngText = lng.trim();
  const radiusText = radius.trim();

  if ((latText === "") !== (lngText === "")) {
    return { error: msg("Enter both latitude and longitude, or leave both blank.") };
  }

  let latitude: number | null = null;
  let longitude: number | null = null;
  if (latText !== "") {
    latitude = Number(latText);
    longitude = Number(lngText);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      return { error: msg("Latitude must be a number between -90 and 90.") };
    }
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return { error: msg("Longitude must be a number between -180 and 180.") };
    }
  }

  let verification_radius_m: number | null = null;
  if (radiusText !== "") {
    verification_radius_m = Number(radiusText);
    if (!Number.isInteger(verification_radius_m) || verification_radius_m < 25 || verification_radius_m > 5000) {
      return { error: msg("Verification radius must be a whole number between 25 and 5000 metres.") };
    }
  }

  return { value: { latitude, longitude, verification_radius_m } };
}

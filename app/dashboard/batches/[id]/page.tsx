"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { BackLink } from "@/components/back-link";
import { IN_CHARGE, IN_CHARGE_LOWER } from "@/lib/labels";
import { withFrom } from "@/lib/nav";
import { useCurrentUrl } from "@/lib/useCurrentUrl";
import {
  deleteBatch,
  addBatchMembers,
  resolveBatchRollNumbers,
  type RollResolution,
  removeBatchMember,
  setBatchMembersFellow,
  fillBatchMembersFellowFromSchool,
  getFellows,
  type FellowOption,
  addCourseToBatch,
  removeCourseFromBatch,
  addBundleToBatch,
  removeBundleFromBatch,
  addTestToBatch,
  updateBatchTest,
  removeTestFromBatch,
  getCourses,
  getBundles,
  getQuizzes,
  getStudentRoster,
  fetchSchools,
  type BatchDetail,
  type BatchTestEntry,
  type Course,
  type Bundle,
  type Quiz,
  type StudentRosterItem,
  type SchoolOption,
} from "@/lib/api";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { StateDistrictPicker } from "@/app/dashboard/_components/StateDistrictPicker";
import { normState } from "@/lib/geo";
import { useBatch } from "@/lib/queries/batches";
import { Tabs, type TabDef } from "@/app/dashboard/_components/Tabs";
import { BatchForm } from "../BatchForm";
import { useT } from "@/lib/i18n";
import { msg, type Message } from "@/lib/i18n/core";

// ── Page ──────────────────────────────────────────────────────────────────────

export default function BatchDetailPage() {
  const t = useT();
  const { id: batchId } = useParams<{ id: string }>();
  const router = useRouter();
  const invalidate = useInvalidate();
  const { has } = usePermissions();
  const currentUrl = useCurrentUrl();

  const { data: batch, isLoading, error, refetch } = useBatch(batchId);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [bulkRollOpen, setBulkRollOpen] = useState(false);
  const [addCourseOpen, setAddCourseOpen] = useState(false);
  const [addBundleOpen, setAddBundleOpen] = useState(false);
  const [addTestOpen, setAddTestOpen] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3500);
  };

  // The modal stays open ("Adding…") until the batch has re-read, so it never
  // closes onto the old list. invalidate() already refetches this batch;
  // cancelRefetch:false joins that request instead of firing a second one.
  const afterAdd = (close: () => void, ...domains: Parameters<typeof invalidate>) => async (message: string) => {
    invalidate(...domains);
    await refetch({ cancelRefetch: false });
    close();
    showToast(message);
  };

  const canEnrol = has(PERM.batches.enrol);
  const canAssign = has(PERM.batches.assign_content);
  const canEdit = has(PERM.batches.edit);
  const canDelete = has(PERM.batches.delete);
  const archived = batch?.status === "ARCHIVED";

  async function handleDelete() {
    if (!batch) return;
    const ok = window.confirm(
      t('Delete batch "{name}"? Only possible when no students are enrolled. This cannot be undone.', { name: batch.name }),
    );
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteBatch(batchId);
      invalidate('batches');
      router.push("/dashboard/batches");
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to delete batch."));
      setDeleting(false);
    }
  }

  if (isLoading) return <Shell><LoadingCard /></Shell>;
  if (!has(PERM.batches.view)) {
    return (
      <Shell>
        <div style={glassCard}>
          <p style={labelSt}>{t("Access Denied")}</p>
          <p style={{ ...headingSt, marginTop: "12px", fontSize: "18px" }}>
            {t("You do not have permission to view batches.")}
          </p>
        </div>
      </Shell>
    );
  }
  if (!batch) {
    return (
      <Shell>
        <div style={glassCard}>
          <p style={{ color: "#e53e3e", fontWeight: 600 }}>
            {t(error instanceof Error ? error.message : "Batch not found.")}
          </p>
        </div>
      </Shell>
    );
  }

  // Panels are declared up front so the conditional Settings tab stays typed;
  // <Tabs> renders only the active one.
  const tabs: TabDef[] = [
    {
      key: "students",
      label: t("Students"),
      panel: (
        <Section
          title={t("Students in this Batch")}
          action={canEnrol && !archived ? (
            <div style={{ display: "flex", gap: "8px" }}>
              <button onClick={() => setBulkRollOpen(true)} style={primaryBtn}>{t("Bulk Upload")}</button>
              <button onClick={() => setAddMembersOpen(true)} style={primaryBtn}>{t("+ Add Students")}</button>
            </div>
          ) : undefined}
        >
          <MemberTable
            batchId={batchId}
            members={batch.members}
            unreachedCount={batch.members_without_in_charge ?? 0}
            canRemove={canEnrol && !archived}
            onChanged={() => { void refetch(); }}
            setGlobalError={setGlobalError}
          />
        </Section>
      ),
    },
    {
      key: "courses",
      label: t("Courses"),
      panel: (
        <Section
          title={t("Courses")}
          action={canAssign && !archived ? (
            <button onClick={() => setAddCourseOpen(true)} style={primaryBtn}>{t("+ Add Course")}</button>
          ) : undefined}
        >
          {batch.courses.length === 0 ? (
            <EmptyHint text={t("No courses assigned yet.")} />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {batch.courses.map((c) => (
                <ContentRow
                  key={c.id}
                  title={c.title}
                  meta={`${c.programme_type} · ${t(c.status)}`}
                  badge={!c.is_direct && c.via_bundles.length > 0
                    ? t("via {bundles}", { bundles: c.via_bundles.join(", ") })
                    : undefined}
                  // Bundle-derived courses are detached by removing the bundle,
                  // so they carry no per-course remove control.
                  onRemove={canAssign && !archived && c.is_direct ? async () => {
                    if (!confirm(t('Remove "{title}" from this batch? Members lose access unless granted elsewhere.', { title: c.title }))) return;
                    try {
                      await removeCourseFromBatch(batchId, c.id);
                      invalidate('batches');
                      void refetch();
                    } catch (e) {
                      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove course."));
                    }
                  } : undefined}
                />
              ))}
            </div>
          )}
        </Section>
      ),
    },
    {
      key: "bundles",
      label: t("Bundles"),
      panel: (
        <Section
          title={t("Bundles")}
          action={canAssign && !archived ? (
            <button onClick={() => setAddBundleOpen(true)} style={primaryBtn}>{t("+ Add Bundle")}</button>
          ) : undefined}
        >
          {batch.bundles.length === 0 ? (
            <EmptyHint text={t("No bundles assigned yet.")} />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {batch.bundles.map((b) => (
                <ContentRow
                  key={b.id}
                  title={b.name}
                  meta={t.n(b.course_count, "{count} course", "{count} courses", { count: b.course_count })}
                  href={withFrom(`/dashboard/bundles/${b.id}`, currentUrl)}
                  onRemove={canAssign && !archived ? async () => {
                    if (!confirm(t('Remove bundle "{name}" from this batch? Members lose its courses unless granted elsewhere.', { name: b.name }))) return;
                    try {
                      await removeBundleFromBatch(batchId, b.id);
                      invalidate('batches', 'bundles');
                      void refetch();
                    } catch (e) {
                      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove bundle."));
                    }
                  } : undefined}
                />
              ))}
            </div>
          )}
        </Section>
      ),
    },
    {
      key: "quizzes",
      label: t("Quizzes"),
      panel: (
        <Section
          title={t("Quizzes")}
          action={canAssign && !archived ? (
            <button onClick={() => setAddTestOpen(true)} style={primaryBtn}>{t("+ Add Quiz")}</button>
          ) : undefined}
        >
          <TestList
            batchId={batchId}
            tests={batch.tests}
            canManage={canAssign && !archived}
            onChanged={() => { void refetch(); }}
            setGlobalError={setGlobalError}
          />
        </Section>
      ),
    },
  ];

  if (canEdit) {
    tabs.push({
      key: "settings",
      label: t("Settings"),
      panel: (
        <>
          <Section title={t("Batch Details")}>
            {/* Remounts when the saved record changes so the fields never show
                a stale draft after a refetch. */}
            <BatchForm
              key={[batch.id, batch.name, batch.status, batch.school_id ?? "", batch.programme_type ?? "", batch.starts_on ?? "", batch.ends_on ?? ""].join("|")}
              mode="edit"
              batch={batch}
              submitLabel={t("Save settings")}
              onSaved={() => { void refetch(); showToast(t("Batch updated.")); }}
            />
          </Section>
          {canDelete && (
            <Section title={t("Danger Zone")}>
              <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.6)", margin: "0 0 16px" }}>
                {t("Deleting a batch is permanent. It only works while no students are enrolled — clear the cohort from the Students tab first.")}
              </p>
              <button onClick={() => void handleDelete()} disabled={deleting} style={{ ...dangerBtn, opacity: deleting ? 0.6 : 1 }}>
                {deleting ? t("Deleting…") : t("Delete Batch")}
              </button>
            </Section>
          )}
        </>
      ),
    });
  }

  return (
    <Shell>
      <BackLink fallback="/dashboard/batches" style={{ fontSize: "13px", color: "#209379", textDecoration: "none", fontWeight: 600 }}>
        {t("← Back to Batches")}
      </BackLink>
      <div style={{ margin: "16px 0 28px", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "16px" }}>
        <div>
          <p style={labelSt}>{t("Batch")}</p>
          <h1 style={{ ...headingSt, fontSize: "26px", margin: "4px 0 0" }}>{batch.name}</h1>
          <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.6)", marginTop: "6px" }}>
            {batch.school_name ?? t("Independent batch")}
            {batch.programme_type && ` · ${batch.programme_type}`}
            {(batch.starts_on || batch.ends_on) && ` · ${batch.starts_on ?? "…"} → ${batch.ends_on ?? "…"}`}
          </p>
          <div style={{ display: "flex", gap: "10px", marginTop: "10px", flexWrap: "wrap" }}>
            {archived && (
              <span style={{ padding: "4px 10px", borderRadius: "100px", background: "rgba(3,72,82,0.08)", fontSize: "12px", fontWeight: 700, color: "rgba(3,72,82,0.6)" }}>
                {t("⏸ Archived — changes blocked, student access preserved")}
              </span>
            )}
            <Chip icon="👤" text={t.n(batch.members.length, "{count} student", "{count} students", { count: batch.members.length })} />
            <Chip icon="📚" text={t.n(batch.courses.length, "{count} course", "{count} courses", { count: batch.courses.length })} />
            <Chip icon="📦" text={t.n(batch.bundles.length, "{count} bundle", "{count} bundles", { count: batch.bundles.length })} />
            <Chip icon="📝" text={t.n(batch.tests.length, "{count} quiz", "{count} quizzes", { count: batch.tests.length })} />
          </div>
        </div>
      </div>

      {globalError && <div style={{ ...errorBox, marginBottom: "20px" }}>{t(globalError)}</div>}

      <Tabs tabs={tabs} ariaLabel={t("Batch sections")} />

      {/* ── Modals ───────────────────────────────────────────── */}
      {addMembersOpen && (
        <AddMembersModal
          batchId={batchId}
          onClose={() => setAddMembersOpen(false)}
          onAdded={afterAdd(() => setAddMembersOpen(false), 'batches', 'enrolment')}
        />
      )}
      {bulkRollOpen && (
        <BulkRollModal
          batchId={batchId}
          onClose={() => setBulkRollOpen(false)}
          onAdded={afterAdd(() => setBulkRollOpen(false), 'batches', 'enrolment')}
        />
      )}
      {addCourseOpen && (
        <AddCourseModal
          batchId={batchId}
          existingCourseIds={batch.courses.filter((c) => c.is_direct).map((c) => c.id)}
          memberCount={batch.members.length}
          onClose={() => setAddCourseOpen(false)}
          onAdded={afterAdd(() => setAddCourseOpen(false), 'batches', 'enrolment')}
        />
      )}
      {addBundleOpen && (
        <AddBundleModal
          batchId={batchId}
          existingBundleIds={batch.bundles.map((b) => b.id)}
          memberCount={batch.members.length}
          onClose={() => setAddBundleOpen(false)}
          onAdded={afterAdd(() => setAddBundleOpen(false), 'batches', 'bundles', 'enrolment')}
        />
      )}
      {addTestOpen && (
        <AddTestModal
          batchId={batchId}
          existingTestIds={batch.tests.map((tt) => tt.id)}
          onClose={() => setAddTestOpen(false)}
          onAdded={afterAdd(() => setAddTestOpen(false), 'batches')}
        />
      )}

      {toast && (
        <div style={{
          position: "fixed", bottom: "28px", left: "50%", transform: "translateX(-50%)",
          background: "linear-gradient(135deg, #034852 0%, #006d6c 100%)",
          color: "#fff", padding: "12px 24px", borderRadius: "100px",
          fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: "13px",
          boxShadow: "0 8px 24px rgba(3,72,82,0.3)", zIndex: 200,
          animation: "floatIn 0.3s ease forwards",
        }}>
          ✓ {t(toast)}
        </div>
      )}
    </Shell>
  );
}

// ── Member table ──────────────────────────────────────────────────────────────

function MemberTable({
  batchId, members, unreachedCount, canRemove, onChanged, setGlobalError,
}: {
  batchId: string;
  members: BatchDetail["members"];
  /** Members no Zonal Manager reaches (no in-charge in any batch of the programme). */
  unreachedCount: number;
  canRemove: boolean;
  onChanged: () => void;
  setGlobalError: (e: string | null) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState(false);
  const [fellows, setFellows] = useState<FellowOption[]>([]);
  const [fellowChoice, setFellowChoice] = useState<string>("");
  const [assigning, setAssigning] = useState(false);
  const [filling, setFilling] = useState(false);
  const [fillNotice, setFillNotice] = useState<Message | null>(null);

  async function fillFromSchools() {
    setFilling(true);
    setGlobalError(null);
    setFillNotice(null);
    try {
      const r = await fillBatchMembersFellowFromSchool(batchId);
      invalidate('batches', 'enrolment');
      onChanged();
      if (r.still_missing === 0) {
        setFillNotice([msg("School in-charges filled: {updated}."), { updated: r.updated }]);
      } else {
        setFillNotice([msg("School in-charges filled: {updated}. Still missing: {missing} ({noSchool} with no school on their profile, {noInCharge} in a school with no in-charge). Pick them below and use Assign."), {
          updated: r.updated, missing: r.still_missing, noSchool: r.no_school, noInCharge: r.school_without_in_charge,
        }]);
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : t("Failed to set batch {inCharge}.", { inCharge: t(IN_CHARGE_LOWER) }));
    } finally {
      setFilling(false);
    }
  }

  useEffect(() => {
    if (!canRemove) return;
    getFellows().then(setFellows).catch(() => setFellows([]));
  }, [canRemove]);

  async function assignFellow(clear: boolean) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!clear && !fellowChoice) return;
    setAssigning(true);
    setGlobalError(null);
    try {
      await setBatchMembersFellow(batchId, ids, clear ? null : fellowChoice);
      invalidate('batches', 'enrolment');
      setSelectedIds(new Set());
      onChanged();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : t("Failed to set batch {inCharge}.", { inCharge: t(IN_CHARGE_LOWER) }));
    } finally {
      setAssigning(false);
    }
  }

  // Drop any selected ids that no longer exist (e.g. after a removal refetch).
  useEffect(() => {
    setSelectedIds((prev) => {
      const valid = new Set(members.map((m) => m.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => { if (valid.has(id)) next.add(id); else changed = true; });
      return changed ? next : prev;
    });
  }, [members]);

  const allSelected = members.length > 0 && members.every((m) => selectedIds.has(m.id));

  function toggle(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds((prev) => (allSelected ? new Set() : new Set(members.map((m) => m.id))));
  }

  async function removeIds(ids: string[]) {
    setRemoving(true);
    setGlobalError(null);
    try {
      const results = await Promise.allSettled(ids.map((id) => removeBatchMember(batchId, id)));
      const failed = results.filter((r) => r.status === "rejected");
      invalidate('batches', 'enrolment');
      setSelectedIds(new Set());
      onChanged();
      if (failed.length) {
        setGlobalError(t.n(ids.length, "{failed} of {count} student could not be removed.", "{failed} of {count} students could not be removed.", { failed: failed.length, count: ids.length }));
      }
    } finally {
      setRemoving(false);
    }
  }

  function handleRemoveSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!confirm(t.n(ids.length, "Remove {count} student from this batch? They lose batch-granted content unless another batch, bundle, or direct enrolment still covers it.", "Remove {count} students from this batch? They lose batch-granted content unless another batch, bundle, or direct enrolment still covers it.", { count: ids.length }))) return;
    void removeIds(ids);
  }

  if (members.length === 0) {
    return <EmptyHint text={t("No students yet. Click “+ Add Students” to enrol the cohort.")} />;
  }
  return (
    <>
      {unreachedCount > 0 && (
        <div role="status" style={inChargeBanner}>
          <div style={{ flex: 1, minWidth: "240px" }}>
            <p style={{ margin: 0, fontSize: "14px", fontWeight: 700, color: "#7a4b00" }}>
              {t.n(unreachedCount, "{count} student is not visible to any Zonal Manager", "{count} students are not visible to any Zonal Manager")}
            </p>
            <p style={{ margin: "4px 0 0", fontSize: "13px", color: "rgba(122,75,0,0.85)", lineHeight: 1.5 }}>
              {t("They have no {inCharge} in this programme, so student tasks given to school in-charges or zonal managers skip them.", { inCharge: t(IN_CHARGE_LOWER) })}
            </p>
          </div>
          {canRemove && (
            <button
              onClick={() => void fillFromSchools()}
              disabled={filling}
              style={{ ...primaryBtn, padding: "8px 16px", whiteSpace: "nowrap", opacity: filling ? 0.6 : 1 }}
            >
              {filling ? t("Filling…") : t("Fill from their schools")}
            </button>
          )}
        </div>
      )}
      {fillNotice && (
        <div role="status" style={{ ...inChargeBanner, background: "rgba(10,190,98,0.07)", borderColor: "rgba(10,190,98,0.3)" }}>
          <p style={{ margin: 0, flex: 1, fontSize: "13px", color: "#034852", lineHeight: 1.5 }}>{t(...fillNotice)}</p>
          <button onClick={() => setFillNotice(null)} aria-label={t("Dismiss")} style={{ border: "none", background: "transparent", color: "#034852", cursor: "pointer", fontSize: "16px" }}>×</button>
        </div>
      )}
      {canRemove && (
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "10px", minHeight: "32px" }}>
          <span style={{ fontSize: "12px", color: "rgba(3,72,82,0.6)", fontWeight: 600 }}>
            {selectedIds.size > 0 ? t("{count} selected", { count: selectedIds.size }) : t.n(members.length, "{count} student", "{count} students", { count: members.length })}
          </span>
          {selectedIds.size > 0 && (
            <button
              onClick={handleRemoveSelected}
              disabled={removing}
              style={{ ...dangerBtn, padding: "7px 14px", opacity: removing ? 0.6 : 1 }}
            >
              {removing ? t("Removing…") : t("Remove {count} Selected", { count: selectedIds.size })}
            </button>
          )}
          {selectedIds.size > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", marginLeft: "auto" }}>
              <select
                value={fellowChoice}
                onChange={(e) => setFellowChoice(e.target.value)}
                disabled={assigning}
                aria-label={t("{inCharge} to assign", { inCharge: t(IN_CHARGE) })}
                style={{ padding: "6px 10px", borderRadius: "8px", border: "1px solid rgba(3,72,82,0.15)", fontSize: "12px" }}
              >
                <option value="">{t("Choose {inCharge}…", { inCharge: t(IN_CHARGE_LOWER) })}</option>
                {fellows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <button
                onClick={() => void assignFellow(false)}
                disabled={assigning || !fellowChoice}
                style={{ ...primaryBtn, padding: "7px 14px", opacity: assigning || !fellowChoice ? 0.6 : 1 }}
              >
                {assigning ? t("Assigning…") : t("Assign to {count}", { count: selectedIds.size })}
              </button>
              <button
                onClick={() => void assignFellow(true)}
                disabled={assigning}
                style={{ padding: "7px 12px", borderRadius: "8px", border: "1px solid rgba(3,72,82,0.15)", background: "transparent", color: "#034852", fontSize: "12px", fontWeight: 600, cursor: "pointer", opacity: assigning ? 0.6 : 1 }}
              >
                {t("Clear")}
              </button>
            </div>
          )}
        </div>
      )}
      <div style={{ overflowX: "auto", borderRadius: "12px", border: "1px solid rgba(3,72,82,0.08)" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-body)", fontSize: "13px" }}>
          <thead>
            <tr style={{ background: "rgba(32,147,121,0.04)", borderBottom: "1px solid rgba(3,72,82,0.08)" }}>
              {canRemove && (
                <th style={{ padding: "11px 16px", textAlign: "left", width: "40px" }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    aria-label={t("Select all students")}
                    style={{ accentColor: "#0abe62", width: "15px", height: "15px", cursor: "pointer" }}
                  />
                </th>
              )}
              {["Name", "Roll Number", "School", IN_CHARGE, "Email", "Joined"].map((h) => (
                <th key={h} style={{ padding: "11px 16px", textAlign: "left", fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#209379" }}>{t(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const checked = selectedIds.has(m.id);
              return (
                <tr key={m.id} style={{ borderBottom: "1px solid rgba(3,72,82,0.05)", background: checked ? "rgba(10,190,98,0.06)" : "transparent" }}>
                  {canRemove && (
                    <td style={{ ...tdSt, width: "40px" }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggle(m.id)}
                        aria-label={t("Select {name}", { name: m.name })}
                        style={{ accentColor: "#0abe62", width: "15px", height: "15px", cursor: "pointer" }}
                      />
                    </td>
                  )}
                  <td style={tdSt}><strong style={{ color: "#034852" }}>{m.name}</strong></td>
                  <td style={tdSt}>{m.roll_number ?? "—"}</td>
                  <td style={tdSt}>{m.school_name ?? "—"}</td>
                  <td style={tdSt}>
                    {m.fellow_name ?? <span style={notSetPill}>{t("Not set")}</span>}
                  </td>
                  <td style={tdSt}>{m.email || "—"}</td>
                  <td style={tdSt}>{new Date(m.enrolled_at).toLocaleDateString(t.dateLocale())}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Test list with windows ────────────────────────────────────────────────────

function TestList({
  batchId, tests, canManage, onChanged, setGlobalError,
}: {
  batchId: string;
  tests: BatchTestEntry[];
  canManage: boolean;
  onChanged: () => void;
  setGlobalError: (e: string | null) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<BatchTestEntry | null>(null);

  async function handleRemove(quizId: string, title: string) {
    if (!confirm(t('Remove "{title}" from this batch? Existing attempts are not affected.', { title }))) return;
    try {
      await removeTestFromBatch(batchId, quizId);
      invalidate('batches');
      onChanged();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove quiz."));
    }
  }

  if (tests.length === 0) {
    return <EmptyHint text={t("No quizzes yet. Click “+ Add Quiz” to attach a published global quiz.")} />;
  }

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {tests.map((ts) => (
          <div key={ts.id} style={{
            display: "flex", alignItems: "center", gap: "10px",
            padding: "12px 14px", borderRadius: "12px",
            background: "rgba(3,72,82,0.025)", border: "1px solid rgba(3,72,82,0.07)",
          }}>
            <span style={{ fontSize: "16px", flexShrink: 0 }}>📝</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {ts.title}
              </p>
              <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                {ts.available_from || ts.due_at
                  ? `${ts.available_from ? t("Opens {date}", { date: new Date(ts.available_from).toLocaleString(t.dateLocale()) }) : t("Open now")}${ts.due_at ? t(" · Due {date}", { date: new Date(ts.due_at).toLocaleString(t.dateLocale()) }) : ""}`
                  : t("No availability window")}
              </p>
            </div>
            <span style={{
              padding: "3px 9px", borderRadius: "100px", fontSize: "10px", fontWeight: 700,
              background: ts.published ? "rgba(10,190,98,0.1)" : "rgba(255,222,0,0.2)",
              color: ts.published ? "#0abe62" : "#956f00",
            }}>
              {ts.published ? t("Published") : t("Draft")}
            </span>
            {canManage && (
              <>
                <button
                  onClick={() => setEditing(ts)}
                  style={{ flexShrink: 0, padding: "5px 12px", borderRadius: "8px", border: "1.5px solid rgba(3,72,82,0.2)", background: "transparent", color: "#034852", fontWeight: 600, fontSize: "12px", cursor: "pointer", whiteSpace: "nowrap" }}
                >
                  {t("Window")}
                </button>
                <button
                  onClick={() => void handleRemove(ts.id, ts.title)}
                  style={{ background: "none", border: "none", fontSize: "14px", color: "rgba(229,62,62,0.6)", cursor: "pointer", padding: "4px 6px", borderRadius: "8px", flexShrink: 0 }}
                  title={t("Remove from batch")}
                >
                  ✕
                </button>
              </>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <TestWindowModal
          test={editing}
          onClose={() => setEditing(null)}
          onSave={async (availableFrom, dueAt) => {
            try {
              await updateBatchTest(batchId, editing.id, { available_from: availableFrom, due_at: dueAt });
              invalidate('batches');
              setEditing(null);
              onChanged();
            } catch (e) {
              setGlobalError(e instanceof Error ? e.message : msg("Failed to update window."));
            }
          }}
        />
      )}
    </>
  );
}

function TestWindowModal({
  test, onClose, onSave,
}: {
  test: BatchTestEntry;
  onClose: () => void;
  onSave: (availableFrom: string | null, dueAt: string | null) => Promise<void>;
}) {
  const t = useT();
  const toLocal = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");
  const [from, setFrom] = useState(toLocal(test.available_from));
  const [due, setDue] = useState(toLocal(test.due_at));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (from && due && from >= due) { setErr(msg("Opens-at must be before due date.")); return; }
    setSaving(true);
    setErr(null);
    await onSave(from ? new Date(from).toISOString() : null, due ? new Date(due).toISOString() : null);
    setSaving(false);
  }

  return (
    <Modal onClose={onClose} title={t("Availability — {title}", { title: test.title })}>
      <div style={{ display: "grid", gap: "12px", marginBottom: "16px" }}>
        <div>
          <label style={{ display: "block", fontSize: "11px", fontWeight: 600, textTransform: "uppercase", color: "rgba(3,72,82,0.7)", marginBottom: "6px" }}>{t("Opens at (blank = immediately)")}</label>
          <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} style={inputSt} />
        </div>
        <div>
          <label style={{ display: "block", fontSize: "11px", fontWeight: 600, textTransform: "uppercase", color: "rgba(3,72,82,0.7)", marginBottom: "6px" }}>{t("Due at (blank = no deadline)")}</label>
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} style={inputSt} />
        </div>
        {err && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, margin: 0 }}>{t(err)}</p>}
      </div>
      <div style={{ display: "flex", gap: "10px" }}>
        <button onClick={onClose} style={ghostBtnSm}>{t("Cancel")}</button>
        <button onClick={() => void save()} disabled={saving} style={{ ...primaryBtnSm, opacity: saving ? 0.6 : 1 }}>
          {saving ? t("Saving…") : t("Save Window")}
        </button>
      </div>
    </Modal>
  );
}

// ── Add Members Modal (multi-select) ──────────────────────────────────────────

const ROSTER_PAGE_SIZE = 100;
/** Mirrors ADD_MEMBERS_MAX in the backend's batches service. */
const ADD_MEMBERS_CHUNK = 500;
const INDEPENDENT = "__INDEPENDENT__"; // students with no school

function AddMembersModal({
  batchId, onClose, onAdded,
}: {
  batchId: string;
  onClose: () => void;
  onAdded: (msg: string) => Promise<void>;
}) {
  const t = useT();
  const [students, setStudents] = useState<StudentRosterItem[]>([]);
  const [rosterTotal, setRosterTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [scopeLimited, setScopeLimited] = useState(false);
  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterState, setFilterState] = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [filterSchoolId, setFilterSchoolId] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Discards responses to superseded queries — filters change faster than the network. */
  const requestSeq = useRef(0);

  // Typing must not fire a request per keystroke, and the server is the only
  // thing that can see past the current page.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const query = useMemo(() => ({
    search:           debouncedSearch || undefined,
    state:            filterState || undefined,
    district:         filterDistrict || undefined,
    school_id:        filterSchoolId === INDEPENDENT ? "none" : (filterSchoolId || undefined),
    // Members are excluded server-side so "showing N of M" and "Select all (N)"
    // count the same set. Subtracting them in the browser made the two disagree.
    exclude_batch_id: batchId,
    limit:            ROSTER_PAGE_SIZE,
  }), [debouncedSearch, filterState, filterDistrict, filterSchoolId, batchId]);

  // Any filter change is a NEW result set: reset to the first page and replace.
  useEffect(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    getStudentRoster({ ...query, offset: 0 })
      .then((page) => {
        if (seq !== requestSeq.current) return;   // a newer query already answered
        setStudents(page.items);
        setRosterTotal(page.total);
        setHasMore(page.has_more);
        setScopeLimited(page.scope_limited);
        setError(null);
      })
      .catch((e) => {
        if (seq !== requestSeq.current) return;
        setError(e instanceof Error ? e.message : msg("Failed to load students."));
        setStudents([]);
        setRosterTotal(0);
        setHasMore(false);
      })
      .finally(() => { if (seq === requestSeq.current) setLoading(false); });
  }, [query]);

  async function loadMore() {
    if (loadingMore || !hasMore) return;
    const seq = requestSeq.current;
    setLoadingMore(true);
    try {
      const page = await getStudentRoster({ ...query, offset: students.length });
      if (seq !== requestSeq.current) return;     // filters moved while in flight
      setStudents((prev) => {
        const seen = new Set(prev.map((u) => u.id));
        return [...prev, ...page.items.filter((u) => !seen.has(u.id))];
      });
      setRosterTotal(page.total);
      setHasMore(page.has_more);
    } catch (e) {
      if (seq === requestSeq.current) {
        setError(e instanceof Error ? e.message : msg("Failed to load more students."));
      }
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetchSchools()
      .then((rows) => { if (!cancelled) setSchools(rows); })
      .catch(() => { if (!cancelled) setSchools([]); });
    return () => { cancelled = true; };
  }, []);

  // School options follow the state/district filter so the list stays scoped.
  const schoolOptions = schools.filter((s) => {
    if (filterState && normState(s.state) !== filterState) return false;
    if (filterDistrict && (s.district ?? "") !== filterDistrict) return false;
    return true;
  });

  // Selecting a state/district can invalidate the chosen school — clear it.
  function changeState(v: string) { setFilterState(v); setFilterDistrict(""); setFilterSchoolId(""); }
  function changeDistrict(v: string) { setFilterDistrict(v); setFilterSchoolId(""); }

  // No client-side filtering: `students` IS the server's answer to the current
  // filters. Filtering again here is what made the picker unable to reach
  // anyone outside the first page it happened to have loaded.
  const anyFilterActive = Boolean(debouncedSearch || filterState || filterDistrict || filterSchoolId);

  // Select-all operates on what is loaded, and says so — the alternative was
  // disabling it whenever more rows existed, which made large cohorts unusable.
  const allLoadedSelected = students.length > 0 && students.every((u) => selectedIds.has(u.id));

  function toggle(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setError(null);
  }

  function toggleAllLoaded() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allLoadedSelected) students.forEach((u) => next.delete(u.id));
      else students.forEach((u) => next.add(u.id));
      return next;
    });
    setError(null);
  }

  async function handleAdd() {
    if (selectedIds.size === 0) return;
    setSubmitting(true);
    setError(null);
    const ids = Array.from(selectedIds);
    let added = 0;
    try {
      // The server refuses more than ADD_MEMBERS_CHUNK ids per request, and
      // "Select all loaded" can exceed that after a few Load mores — so send it
      // in chunks rather than letting the advertised workflow 400.
      for (let i = 0; i < ids.length; i += ADD_MEMBERS_CHUNK) {
        const result = await addBatchMembers(batchId, ids.slice(i, i + ADD_MEMBERS_CHUNK));
        added += result.enrolled;
      }
      await onAdded(t.n(added, "{count} student added to batch.", "{count} students added to batch.", { count: added }));
    } catch (e) {
      const message = e instanceof Error ? e.message : msg("Failed to add students.");
      if (added > 0) {
        // Earlier chunks are already committed. Closing through onAdded is what
        // refetches the batch — leaving the modal open on an error would show a
        // roster that no longer matches the database, and the picker excludes
        // members server-side so its own list would be stale too.
        await onAdded(t.n(added, "{count} student added, then failed: {error}", "{count} students added, then failed: {error}", { count: added, error: t(message) }));
        return;
      }
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={!submitting ? onClose : undefined} title={t("Add Students to Batch")}>
      <input
        autoFocus
        type="text"
        placeholder={t("Search by name, roll number, or email…")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ ...inputSt, marginBottom: "10px" }}
      />
      <div style={{ marginBottom: "10px" }}>
        <StateDistrictPicker
          state={filterState}
          district={filterDistrict}
          onStateChange={changeState}
          onDistrictChange={changeDistrict}
          blankStateLabel={t("All states")}
          inputStyle={inputSt}
        />
      </div>
      <div style={{ marginBottom: "10px" }}>
        <select
          value={filterSchoolId}
          onChange={(e) => setFilterSchoolId(e.target.value)}
          aria-label={t("Filter by school")}
          style={inputSt}
        >
          <option value="">{t("All schools")}</option>
          <option value={INDEPENDENT}>{t("Independent (no school)")}</option>
          {schoolOptions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}{s.district ? ` · ${s.district}` : ""}
            </option>
          ))}
        </select>
      </div>
      {hasMore && (
        <p style={{ marginBottom: "10px", padding: "10px 12px", borderRadius: "10px", background: "rgba(3,72,82,0.05)", border: "1px solid rgba(3,72,82,0.12)", fontSize: "12px", fontWeight: 600, color: "#034852" }}>
          {t("Showing {shown} of {total} matching students. Search and the filters run on the server, so narrowing them reaches every student — or load the rest below.", { shown: students.length, total: rosterTotal })}
        </p>
      )}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
        <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: students.length ? "pointer" : "default", fontSize: "12px", fontWeight: 600, color: students.length ? "#034852" : "rgba(3,72,82,0.4)" }}>
          <input
            type="checkbox"
            checked={allLoadedSelected}
            onChange={toggleAllLoaded}
            disabled={students.length === 0}
            style={{ accentColor: "#0abe62", width: "14px", height: "14px" }}
          />
          {students.length ? t("Select all loaded ({count})", { count: students.length }) : t("Select all")}
        </label>
        <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.55)" }}>{t("{count} selected", { count: selectedIds.size })}</span>
      </div>
      <div style={{ maxHeight: "280px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", marginBottom: "12px" }}>
        {loading ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading students…")}</p>
        ) : students.length === 0 ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
            {anyFilterActive
              ? t("No matching students.")
              : scopeLimited
                // An empty roster and an out-of-scope roster look identical to a
                // user, and they call for completely different next steps.
                ? t("No students in your scope. This school may not be attached to a programme you belong to — ask an admin to attach it, or to give you access.")
                : t("No students available.")}
          </p>
        ) : students.map((u) => {
          const checked = selectedIds.has(u.id);
          return (
            <label
              key={u.id}
              style={{
                display: "flex", alignItems: "center", gap: "10px",
                padding: "10px 14px", cursor: "pointer",
                borderBottom: "1px solid rgba(3,72,82,0.05)",
                background: checked ? "rgba(10,190,98,0.07)" : "transparent",
              }}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(u.id)}
                style={{ accentColor: "#0abe62", width: "14px", height: "14px", flexShrink: 0 }}
              />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: "13px", fontWeight: 600, color: "#034852" }}>{u.name}</span>
                <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                  {u.roll_number ?? u.email ?? "—"} · {u.programme_type ?? "—"}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {hasMore && !loading && (
        <button
          onClick={() => void loadMore()}
          disabled={loadingMore}
          style={{ ...ghostBtnSm, width: "100%", marginBottom: "10px", opacity: loadingMore ? 0.5 : 1 }}
        >
          {loadingMore ? t("Loading…") : t("Load more ({count} left)", { count: rosterTotal - students.length })}
        </button>
      )}
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "10px" }}>{t(error)}</p>}
      <div style={{ display: "flex", gap: "10px" }}>
        <button onClick={onClose} style={ghostBtnSm} disabled={submitting}>{t("Cancel")}</button>
        <button
          onClick={() => void handleAdd()}
          disabled={selectedIds.size === 0 || submitting}
          style={{ ...primaryBtnSm, opacity: (selectedIds.size === 0 || submitting) ? 0.45 : 1 }}
        >
          {submitting ? t("Adding…") : t.n(selectedIds.size, "Add {count} Student", "Add {count} Students", { count: selectedIds.size || "" })}
        </button>
      </div>
    </Modal>
  );
}

// ── Bulk Roll-Number Modal ────────────────────────────────────────────────────

const ROLL_PROBLEM: Record<Exclude<RollResolution["status"], "ready">, string> = {
  already_enrolled: msg("Already in batch"),
  inactive:         msg("Inactive account"),
  other_programme:  msg("Other programme"),
  not_found:        msg("Not found"),
  duplicate:        msg("status::Duplicate"),
};

const ROLL_TEMPLATE_HREF = "data:text/csv;charset=utf-8,Roll%20Number%0A";

/** Roll numbers from a .csv/.xlsx: the column headed "roll…" if there is one, else column A. */
async function rollsFromFile(file: File): Promise<string[]> {
  if (file.size > 5 * 1024 * 1024) throw new Error(msg("That file is over 5 MB."));
  const XLSX = await import("xlsx");
  const book = XLSX.read(await file.arrayBuffer(), { type: "array", raw: false });
  const sheet = book.Sheets[book.SheetNames[0]];
  if (!sheet) throw new Error(msg("That file has no sheets in it."));
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, raw: false, defval: "" });
  const headerCol = (grid[0] ?? []).findIndex((c) => /roll/i.test(String(c)));
  const col = headerCol === -1 ? 0 : headerCol;
  return grid.slice(headerCol === -1 ? 0 : 1).map((r) => String(r[col] ?? "").trim()).filter(Boolean);
}

function BulkRollModal({
  batchId, onClose, onAdded,
}: {
  batchId: string;
  onClose: () => void;
  onAdded: (msg: string) => Promise<void>;
}) {
  const t = useT();
  const [rows, setRows] = useState<RollResolution[]>([]);
  /** Rows appended by the latest upload/paste onto an existing list, badged "New". */
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [paste, setPaste] = useState("");
  const [phase, setPhase] = useState<"idle" | "checking" | "adding">("idle");
  const [dragging, setDragging] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [error, setError] = useState<string | null>(null);
  const busy = phase !== "idle";

  function setList(next: RollResolution[], nextFresh: Set<number> = new Set()) {
    setRows(next);
    setFresh(nextFresh);
    if (!next.length) setStep(1);
  }

  // New roll numbers are checked together with the existing list, so
  // "Duplicate" and "Already in batch" describe the combined list.
  async function append(rolls: string[]) {
    setPhase("checking");
    setError(null);
    try {
      const before = rows.length;
      const next = await resolveBatchRollNumbers(batchId, [...rows.map((r) => r.roll_number), ...rolls]);
      setList(next, before ? new Set(next.map((_, i) => i).filter((i) => i >= before)) : new Set());
      setStep(2);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to check roll numbers."));
      return false;
    } finally {
      setPhase("idle");
    }
  }

  async function onFile(file: File | undefined) {
    if (!file || busy) return;
    try {
      const rolls = await rollsFromFile(file);
      if (!rolls.length) { setError(t("No roll numbers found in {name}.", { name: file.name })); return; }
      await append(rolls);
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("That file could not be read."));
    }
  }

  async function onPaste() {
    const rolls = paste.split(/[\s,;]+/).filter(Boolean);
    if (rolls.length && await append(rolls)) setPaste("");
  }

  // Just-added rows lead each group, so "Add more" shows its result without scrolling.
  const indexed = rows.map((r, i) => ({ r, i })).sort((a, b) => Number(fresh.has(b.i)) - Number(fresh.has(a.i)));
  const ready = indexed.filter(({ r }) => r.status === "ready" && r.student);
  const problems = indexed.filter(({ r }) => r.status !== "ready");

  // Removal is local: no other row's status can change, except that dropping
  // the first copy of a duplicated roll promotes a copy — which is the same
  // as dropping that copy instead.
  function removeAt(i: number) {
    const dup = rows.findIndex((x, j) => j !== i && x.status === "duplicate" && x.roll_number === rows[i].roll_number);
    const drop = rows[i].status !== "duplicate" && dup !== -1 ? dup : i;
    setList(rows.filter((_, j) => j !== drop), new Set([...fresh].filter((f) => f !== drop).map((f) => (f > drop ? f - 1 : f))));
  }

  // Problem rows are left out, never sent: one bad roll number must not sink the rest.
  async function handleAdd() {
    setPhase("adding");
    setError(null);
    const ids = ready.map(({ r }) => r.student!.id);
    const skipped = problems.length ? t(" {count} skipped.", { count: problems.length }) : "";
    let added = 0;
    try {
      for (let i = 0; i < ids.length; i += ADD_MEMBERS_CHUNK) {
        added += (await addBatchMembers(batchId, ids.slice(i, i + ADD_MEMBERS_CHUNK))).enrolled;
      }
      await onAdded(t.n(added, "{count} student added to batch.", "{count} students added to batch.", { count: added }) + skipped);
    } catch (e) {
      const message = e instanceof Error ? e.message : msg("Failed to add students.");
      if (added > 0) { await onAdded(t.n(added, "{count} student added, then failed: {error}", "{count} students added, then failed: {error}", { count: added, error: t(message) })); return; }
      setError(t("{error} Try again.", { error: t(message) }));
    } finally {
      setPhase("idle");
    }
  }

  return (
    <Modal onClose={!busy ? onClose : undefined} title={t("Bulk Upload Students")} width="min(680px, 94vw)">
      <Stepper
        steps={[t("Add roll numbers"), t("Review & add")]}
        current={step}
        onStep={(s) => { if (!busy && (s === 1 || rows.length)) setStep(s); }}
      />

      {step === 1 ? (
        <>
          {rows.length > 0 && (
            <div style={{
              display: "flex", alignItems: "center", gap: "10px", padding: "10px 14px", marginBottom: "12px",
              borderRadius: "12px", background: "rgba(10,190,98,0.07)", border: "1px solid rgba(10,190,98,0.25)",
            }}>
              <span style={countPill}>{rows.length}</span>
              <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, color: "#034852" }}>
                {t("in your list · new ones are added to it")}
              </span>
              <button onClick={() => setStep(2)} style={linkBtn}>{t("View list")}</button>
            </div>
          )}
          <label
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); void onFile(e.dataTransfer.files[0]); }}
            style={{
              display: "block", padding: "30px 16px", textAlign: "center", cursor: busy ? "default" : "pointer",
              border: `2px dashed ${dragging ? "#0abe62" : "rgba(3,72,82,0.2)"}`, borderRadius: "14px",
              background: dragging ? "rgba(10,190,98,0.06)" : "rgba(3,72,82,0.02)", marginBottom: "12px",
            }}
          >
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              disabled={busy}
              onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }}
              style={{ display: "none" }}
            />
            <span style={{ display: "block", fontSize: "14px", fontWeight: 700, color: "#034852" }}>
              {phase === "checking" ? t("Checking…") : rows.length ? t("Upload another file") : t("Upload a .csv or .xlsx")}
            </span>
            <span style={{ display: "block", fontSize: "12px", color: "rgba(3,72,82,0.5)", marginTop: "4px" }}>
              {t('Drop it here or click · "Roll Number" column')}
            </span>
          </label>
          <div style={{ display: "flex", gap: "8px", marginBottom: "14px" }}>
            <input
              type="text"
              placeholder={t("or paste roll numbers")}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && paste.trim() && !busy) void onPaste(); }}
              style={inputSt}
            />
            <button
              onClick={() => void onPaste()}
              disabled={busy || !paste.trim()}
              style={{ ...ghostBtnSm, flex: "0 0 auto", opacity: busy || !paste.trim() ? 0.45 : 1 }}
            >
              {t("Add")}
            </button>
          </div>
          {/* Kept apart from the upload box: it's a separate, optional action. */}
          <p style={{ margin: 0, fontSize: "12px", color: "rgba(3,72,82,0.5)" }}>
            {t.rich("Don't have a file? {link}", {
              link: (
                <a href={ROLL_TEMPLATE_HREF} download="batch-roll-numbers.csv" style={{ color: "#209379", fontWeight: 600 }}>
                  {t("Download a blank template")}
                </a>
              ),
            })}
          </p>
        </>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
            <span style={countPill}>{rows.length}</span>
            <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, color: "#034852" }}>
              {fresh.size ? t("in list · {count} new", { count: fresh.size }) : t("in list")}
            </span>
            <button onClick={() => setStep(1)} disabled={busy} style={{ ...ghostBtnSm, flex: "0 0 auto", padding: "6px 12px", fontSize: "12px" }}>
              {t("+ Add more")}
            </button>
            <button onClick={() => setList([])} disabled={busy} style={linkBtn}>{t("Clear")}</button>
          </div>

          {problems.length > 0 && (
            <RollGroup
              title={t("{count} will be skipped", { count: problems.length })}
              tone="problem"
              action={<button onClick={() => setList(ready.map(({ r }) => r))} disabled={busy} style={{ ...linkBtn, color: "#c53030" }}>{t("Remove all")}</button>}
            >
              {problems.map(({ r, i }) => (
                <RollRow key={`${r.roll_number}-${i}`} roll={r.roll_number} name={r.student?.name} isNew={fresh.has(i)}
                  detail={t(ROLL_PROBLEM[r.status as keyof typeof ROLL_PROBLEM])} problem disabled={busy} onRemove={() => removeAt(i)} />
              ))}
            </RollGroup>
          )}
          {ready.length > 0 && (
            <RollGroup title={t("{count} ready", { count: ready.length })} tone="ok">
              {ready.map(({ r, i }) => (
                <RollRow key={`${r.roll_number}-${i}`} roll={r.roll_number} name={r.student?.name} isNew={fresh.has(i)}
                  detail={r.student?.school_name ?? t("No school")} disabled={busy} onRemove={() => removeAt(i)} />
              ))}
            </RollGroup>
          )}
        </>
      )}

      {error && <div style={{ ...errorBox, marginTop: "12px" }}>{t(error)}</div>}
      {/* Pinned, so a long review list never pushes the action out of sight. */}
      <div style={{ display: "flex", gap: "10px", position: "sticky", bottom: "-32px", margin: "16px -32px -32px", padding: "14px 32px 32px", background: "#ffffff", borderTop: "1px solid rgba(3,72,82,0.08)" }}>
        {step === 1 ? (
          <>
            <button onClick={onClose} style={ghostBtnSm} disabled={busy}>{t("Cancel")}</button>
            <button
              onClick={() => setStep(2)}
              disabled={rows.length === 0 || busy}
              style={{ ...primaryBtnSm, opacity: (rows.length === 0 || busy) ? 0.45 : 1 }}
            >
              {t("Review →")}
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setStep(1)} style={ghostBtnSm} disabled={busy}>{t("← Back")}</button>
            <button
              onClick={() => void handleAdd()}
              disabled={ready.length === 0 || busy}
              style={{ ...primaryBtnSm, opacity: (ready.length === 0 || busy) ? 0.45 : 1 }}
            >
              {phase === "adding" ? t("Adding…") : t.n(ready.length, "Add {count} student", "Add {count} students", { count: ready.length })}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

function Stepper({ steps, current, onStep }: { steps: string[]; current: number; onStep: (step: 1 | 2) => void }) {
  return (
    <ol style={{ display: "flex", alignItems: "center", gap: "10px", listStyle: "none", padding: 0, margin: "0 0 20px" }}>
      {steps.map((label, idx) => {
        const n = idx + 1;
        const active = n === current;
        const done = n < current;
        return (
          <li key={label} style={{ display: "flex", alignItems: "center", gap: "10px", flex: n < steps.length ? 1 : "0 0 auto" }}>
            <button
              onClick={() => onStep(n as 1 | 2)}
              aria-current={active ? "step" : undefined}
              style={{ display: "flex", alignItems: "center", gap: "8px", background: "none", border: "none", padding: 0, cursor: "pointer" }}
            >
              <span style={{
                width: "26px", height: "26px", borderRadius: "50%", display: "grid", placeItems: "center",
                fontSize: "12px", fontWeight: 700,
                background: active || done ? "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)" : "rgba(3,72,82,0.08)",
                color: active || done ? "#fff" : "rgba(3,72,82,0.5)",
              }}>
                {done ? "✓" : n}
              </span>
              <span style={{ fontSize: "13px", fontWeight: active ? 700 : 600, color: active ? "#034852" : "rgba(3,72,82,0.5)", whiteSpace: "nowrap" }}>
                {label}
              </span>
            </button>
            {n < steps.length && <span style={{ flex: 1, height: "2px", background: done ? "#0abe62" : "rgba(3,72,82,0.1)" }} />}
          </li>
        );
      })}
    </ol>
  );
}

function RollGroup({ title, tone, action, children }: {
  title: string; tone: "ok" | "problem"; action?: React.ReactNode; children: React.ReactNode;
}) {
  const problem = tone === "problem";
  return (
    <div style={{ border: `1px solid ${problem ? "rgba(229,62,62,0.25)" : "rgba(10,190,98,0.3)"}`, borderRadius: "12px", marginBottom: "12px", overflow: "hidden" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "9px 14px", background: problem ? "rgba(229,62,62,0.07)" : "rgba(10,190,98,0.07)" }}>
        <span style={{ fontSize: "13px", fontWeight: 700, color: problem ? "#c53030" : "#067a45" }}>
          {problem ? "⚠" : "✓"} {title}
        </span>
        {action}
      </div>
      <div style={{ maxHeight: "200px", overflowY: "auto" }}>{children}</div>
    </div>
  );
}

function RollRow({ roll, name, detail, problem, isNew, disabled, onRemove }: {
  roll: string; name?: string; detail: string; problem?: boolean; isNew?: boolean; disabled: boolean; onRemove: () => void;
}) {
  const t = useT();
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "12px", padding: "8px 14px", borderTop: "1px solid rgba(3,72,82,0.06)" }}>
      <span style={{ flex: "0 0 150px", fontSize: "13px", fontWeight: 700, color: "#034852", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={roll}>
        {roll}
      </span>
      <span style={{ flex: 1, minWidth: 0, fontSize: "13px", color: "#034852", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {name ?? "—"}
      </span>
      {isNew && (
        <span style={{ flexShrink: 0, padding: "2px 8px", borderRadius: "100px", background: "rgba(32,147,121,0.12)", color: "#209379", fontSize: "11px", fontWeight: 700 }}>
          {t("New")}
        </span>
      )}
      <span style={{ flex: "0 0 auto", maxWidth: "160px", fontSize: "12px", fontWeight: problem ? 600 : 400, color: problem ? "#c53030" : "rgba(3,72,82,0.55)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {detail}
      </span>
      <button onClick={onRemove} disabled={disabled} title={t("Remove")} aria-label={t("Remove {roll}", { roll })}
        style={{ background: "none", border: "none", fontSize: "14px", color: "rgba(3,72,82,0.4)", cursor: "pointer", padding: "4px 6px" }}>
        ✕
      </button>
    </div>
  );
}

const linkBtn: React.CSSProperties = {
  background: "none", border: "none", padding: 0, color: "#209379",
  fontWeight: 600, fontSize: "12px", cursor: "pointer",
};

const countPill: React.CSSProperties = {
  minWidth: "28px", padding: "2px 9px", borderRadius: "100px", textAlign: "center",
  background: "#034852", color: "#fff", fontSize: "12px", fontWeight: 700,
};

// ── Add Course Modal ──────────────────────────────────────────────────────────

function AddCourseModal({
  batchId, existingCourseIds, memberCount, onClose, onAdded,
}: {
  batchId: string;
  existingCourseIds: string[];
  memberCount: number;
  onClose: () => void;
  onAdded: (msg: string) => Promise<void>;
}) {
  const t = useT();
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Course | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getCourses(undefined, undefined, undefined, true)
      .then((data) => setCourses(data.filter((c) => c.status === "ACTIVE" && !existingCourseIds.includes(c.id))))
      .catch(() => setCourses([]))
      .finally(() => setLoading(false));
  }, [existingCourseIds]);

  const filtered = courses.filter((c) => c.title.toLowerCase().includes(search.toLowerCase()));

  async function handleAdd() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await addCourseToBatch(batchId, selected.id);
      await onAdded(t.n(memberCount, '"{title}" assigned — {enrolled} of {count} member newly enrolled.', '"{title}" assigned — {enrolled} of {count} members newly enrolled.', { title: selected.title, enrolled: result.students_enrolled, count: memberCount }));
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to add course."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} title={t("Add Course to Batch")}>
      <PickerList
        loading={loading}
        items={filtered.map((c) => ({ id: c.id, title: c.title, meta: `${c.programme_type} · ${t.n(c.lesson_count, "{count} lesson", "{count} lessons", { count: c.lesson_count })}` }))}
        selectedId={selected?.id ?? null}
        onSelect={(id) => { setSelected(courses.find((c) => c.id === id) ?? null); setError(null); }}
        search={search}
        onSearch={setSearch}
        searchPlaceholder={t("Search active courses…")}
        emptyText={t("No active courses available.")}
      />
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>}
      <ModalActions onClose={onClose} onConfirm={() => void handleAdd()} disabled={!selected || submitting} label={submitting ? t("Adding…") : t("Add Course")} />
    </Modal>
  );
}

// ── Add Bundle Modal ──────────────────────────────────────────────────────────

function AddBundleModal({
  batchId, existingBundleIds, memberCount, onClose, onAdded,
}: {
  batchId: string;
  existingBundleIds: string[];
  memberCount: number;
  onClose: () => void;
  onAdded: (msg: string) => Promise<void>;
}) {
  const t = useT();
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Bundle | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getBundles()
      .then((data) => setBundles(data.filter((b) => !existingBundleIds.includes(b.id))))
      .catch(() => setBundles([]))
      .finally(() => setLoading(false));
  }, [existingBundleIds]);

  const filtered = bundles.filter((b) => b.name.toLowerCase().includes(search.toLowerCase()));

  async function handleAdd() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await addBundleToBatch(batchId, selected.id);
      await onAdded(t.n(memberCount, 'Bundle "{name}" assigned — {enrolled} of {count} member newly enrolled.', 'Bundle "{name}" assigned — {enrolled} of {count} members newly enrolled.', { name: selected.name, enrolled: result.students_enrolled, count: memberCount }));
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to add bundle."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} title={t("Add Bundle to Batch")}>
      <PickerList
        loading={loading}
        items={filtered.map((b) => ({ id: b.id, title: b.name, meta: t.n(b.course_count, "{count} course", "{count} courses", { count: b.course_count }) }))}
        selectedId={selected?.id ?? null}
        onSelect={(id) => { setSelected(bundles.find((b) => b.id === id) ?? null); setError(null); }}
        search={search}
        onSearch={setSearch}
        searchPlaceholder={t("Search bundles…")}
        emptyText={t("No bundles available.")}
      />
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>}
      <ModalActions onClose={onClose} onConfirm={() => void handleAdd()} disabled={!selected || submitting} label={submitting ? t("Adding…") : t("Add Bundle")} />
    </Modal>
  );
}

// ── Add Test Modal ────────────────────────────────────────────────────────────

function AddTestModal({
  batchId, existingTestIds, onClose, onAdded,
}: {
  batchId: string;
  existingTestIds: string[];
  onClose: () => void;
  onAdded: (msg: string) => Promise<void>;
}) {
  const t = useT();
  const [quizzes, setQuizzes] = useState<Omit<Quiz, "questions">[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Omit<Quiz, "questions"> | null>(null);
  const [from, setFrom] = useState("");
  const [due, setDue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getQuizzes({ quiz_type: "GLOBAL_TEST" })
      .then((data) => setQuizzes(data.filter((q) => q.published && !existingTestIds.includes(q.id))))
      .catch(() => setQuizzes([]))
      .finally(() => setLoading(false));
  }, [existingTestIds]);

  const filtered = quizzes.filter((q) => q.title.toLowerCase().includes(search.toLowerCase()));

  async function handleAdd() {
    if (!selected) return;
    if (from && due && from >= due) { setError(msg("Opens-at must be before due date.")); return; }
    setSubmitting(true);
    setError(null);
    try {
      await addTestToBatch(batchId, selected.id, {
        available_from: from ? new Date(from).toISOString() : null,
        due_at: due ? new Date(due).toISOString() : null,
      });
      await onAdded(t('"{title}" assigned to batch.', { title: selected.title }));
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to add quiz."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} title={t("Add Quiz to Batch")}>
      <PickerList
        loading={loading}
        items={filtered.map((q) => ({
          id: q.id, title: q.title,
          meta: `${q.duration_minutes != null ? t("{count} min", { count: q.duration_minutes }) : t("No time limit")}${q.max_attempts != null && q.max_attempts > 0 ? t.n(q.max_attempts, " · max {count} attempt", " · max {count} attempts", { count: q.max_attempts }) : ""}`,
        }))}
        selectedId={selected?.id ?? null}
        onSelect={(id) => { setSelected(quizzes.find((q) => q.id === id) ?? null); setError(null); }}
        search={search}
        onSearch={setSearch}
        searchPlaceholder={t("Search published global quizzes…")}
        emptyText={t("No published global quizzes available.")}
      />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "12px" }}>
        <div style={{ minWidth: 0 }}>
          <label style={{ display: "block", fontSize: "11px", fontWeight: 600, textTransform: "uppercase", color: "rgba(3,72,82,0.7)", marginBottom: "6px" }}>{t("Opens at (optional)")}</label>
          <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} style={inputSt} />
        </div>
        <div style={{ minWidth: 0 }}>
          <label style={{ display: "block", fontSize: "11px", fontWeight: 600, textTransform: "uppercase", color: "rgba(3,72,82,0.7)", marginBottom: "6px" }}>{t("Due at (optional)")}</label>
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} style={inputSt} />
        </div>
      </div>
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>}
      <ModalActions onClose={onClose} onConfirm={() => void handleAdd()} disabled={!selected || submitting} label={submitting ? t("Adding…") : t("Add Quiz")} />
    </Modal>
  );
}

// ── Shared bits ───────────────────────────────────────────────────────────────

function PickerList({
  loading, items, selectedId, onSelect, search, onSearch, searchPlaceholder, emptyText,
}: {
  loading: boolean;
  items: { id: string; title: string; meta: string }[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  search: string;
  onSearch: (q: string) => void;
  searchPlaceholder: string;
  emptyText: string;
}) {
  const t = useT();
  return (
    <>
      <input
        autoFocus
        type="text"
        placeholder={searchPlaceholder}
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        style={{ ...inputSt, marginBottom: "12px" }}
      />
      <div style={{ maxHeight: "240px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", marginBottom: "12px" }}>
        {loading ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading…")}</p>
        ) : items.length === 0 ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
            {search ? t("No matches.") : emptyText}
          </p>
        ) : items.map((item) => {
          const active = selectedId === item.id;
          return (
            <div
              key={item.id}
              onClick={() => onSelect(item.id)}
              style={{
                padding: "12px 16px", cursor: "pointer",
                background: active ? "rgba(10,190,98,0.07)" : "transparent",
                borderLeft: `3px solid ${active ? "#0abe62" : "transparent"}`,
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}
            >
              <div>
                <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{item.title}</p>
                <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>{item.meta}</p>
              </div>
              {active && <span style={{ color: "#0abe62", fontSize: "16px" }}>✓</span>}
            </div>
          );
        })}
      </div>
    </>
  );
}

function ModalActions({ onClose, onConfirm, disabled, label }: {
  onClose: () => void; onConfirm: () => void; disabled: boolean; label: string;
}) {
  const t = useT();
  return (
    <div style={{ display: "flex", gap: "10px" }}>
      <button onClick={onClose} style={ghostBtnSm}>{t("Cancel")}</button>
      <button onClick={onConfirm} disabled={disabled} style={{ ...primaryBtnSm, opacity: disabled ? 0.45 : 1 }}>
        {label}
      </button>
    </div>
  );
}

function ContentRow({ title, meta, href, badge, onRemove }: {
  title: string; meta: string; href?: string; badge?: string;
  onRemove?: () => Promise<void> | void;
}) {
  const t = useT();
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: "10px",
      padding: "12px 14px", borderRadius: "12px",
      background: "rgba(3,72,82,0.025)", border: "1px solid rgba(3,72,82,0.07)",
    }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {href ? (
          <Link href={href} style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852", textDecoration: "none" }}>
            {title}
          </Link>
        ) : (
          <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {title}
          </p>
        )}
        <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>{meta}</p>
      </div>
      {badge && (
        <span style={{
          flexShrink: 0, padding: "3px 9px", borderRadius: "100px",
          background: "rgba(32,147,121,0.1)", color: "#209379",
          fontSize: "11px", fontWeight: 700, whiteSpace: "nowrap",
        }}>
          {badge}
        </span>
      )}
      {onRemove && (
        <button
          onClick={() => void onRemove()}
          style={{ background: "none", border: "none", fontSize: "14px", color: "rgba(229,62,62,0.6)", cursor: "pointer", padding: "4px 6px", borderRadius: "8px", flexShrink: 0 }}
          title={t("Remove from batch")}
        >
          ✕
        </button>
      )}
    </div>
  );
}

function EmptyHint({ text }: { text: string }) {
  return <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.45)", padding: "16px 0" }}>{text}</p>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div style={{ maxWidth: "800px", margin: "0 auto" }}>{children}</div>;
}

function Section({ title, action, children }: {
  title: string; action?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div style={{ ...glassCard, marginBottom: "24px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "16px", marginBottom: "20px" }}>
        <h2 style={{ ...headingSt, fontSize: "18px", margin: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
    </div>
  );
}

function Modal({ title, onClose, width, children }: { title: string; onClose?: () => void; width?: string; children: React.ReactNode }) {
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(3,20,30,0.3)", backdropFilter: "blur(4px)", zIndex: 50 }} />
      <div style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: width ?? "min(500px, 92vw)", maxHeight: "90vh", zIndex: 51 }}>
        <div style={{
          background: "#ffffff",
          borderRadius: "24px", padding: "32px",
          boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
          border: "1px solid rgba(255,255,255,0.3)",
          opacity: 0, transform: "translateY(12px)",
          animation: "floatIn 0.3s cubic-bezier(0.16,1,0.3,1) forwards",
          maxHeight: "90vh", overflowY: "auto",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <h3 style={{ ...headingSt, fontSize: "18px", margin: 0 }}>{title}</h3>
            {onClose && <button onClick={onClose} style={{ background: "none", border: "none", fontSize: "18px", color: "rgba(3,72,82,0.45)", cursor: "pointer", padding: "4px 8px" }}>✕</button>}
          </div>
          {children}
        </div>
      </div>
    </>
  );
}

function Chip({ icon, text }: { icon: string; text: string }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: "5px",
      padding: "4px 10px", borderRadius: "100px",
      background: "rgba(3,72,82,0.06)", fontSize: "12px",
      fontWeight: 600, color: "#034852",
    }}>
      {icon} {text}
    </span>
  );
}

function LoadingCard() {
  const t = useT();
  return (
    <div style={{ ...glassCard, textAlign: "center" }}>
      <p style={labelSt}>{t("Loading")}</p>
      <p style={{ ...headingSt, marginTop: "12px", fontSize: "18px" }}>{t("Fetching batch…")}</p>
    </div>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const glassCard: React.CSSProperties = {
  background: "rgba(255,255,255,0.75)",
  border: "1px solid rgba(255,255,255,0.2)",
  borderRadius: "20px",
  padding: "28px 32px",
  boxShadow: "0 8px 24px rgba(0,0,0,0.06)",
};

const labelSt: React.CSSProperties = {
  fontSize: "11px", fontWeight: 700, textTransform: "uppercase",
  letterSpacing: "0.28em", color: "#209379", margin: 0,
};

const headingSt: React.CSSProperties = {
  fontFamily: "var(--font-heading)", fontWeight: 700, color: "#034852", margin: 0,
};

const primaryBtn: React.CSSProperties = {
  padding: "9px 18px", border: "none", borderRadius: "10px",
  background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)",
  color: "#fff", fontFamily: "var(--font-heading)", fontWeight: 700,
  fontSize: "12px", cursor: "pointer", whiteSpace: "nowrap",
  boxShadow: "0 4px 12px rgba(10,190,98,0.2)",
};

const dangerBtn: React.CSSProperties = {
  padding: "9px 18px", borderRadius: "10px",
  border: "1px solid rgba(229,62,62,0.35)",
  background: "rgba(229,62,62,0.06)",
  color: "#c53030", fontFamily: "var(--font-heading)", fontWeight: 700,
  fontSize: "12px", cursor: "pointer", whiteSpace: "nowrap",
};

const primaryBtnSm: React.CSSProperties = {
  flex: 2, padding: "11px 18px", border: "none", borderRadius: "12px",
  background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)",
  color: "#fff", fontFamily: "var(--font-heading)", fontWeight: 700,
  fontSize: "14px", cursor: "pointer",
};

const ghostBtnSm: React.CSSProperties = {
  flex: 1, padding: "11px 14px",
  border: "1.5px solid rgba(3,72,82,0.2)", borderRadius: "12px",
  background: "#ffffff", color: "#034852",
  fontFamily: "var(--font-heading)", fontWeight: 600,
  fontSize: "14px", cursor: "pointer", textAlign: "center",
};

const inputSt: React.CSSProperties = {
  width: "100%", padding: "11px 14px",
  background: "rgba(3,72,82,0.03)",
  border: "1px solid rgba(3,72,82,0.12)",
  borderRadius: "10px", color: "#034852",
  fontFamily: "var(--font-body)", fontSize: "14px",
  outline: "none", boxSizing: "border-box",
};

const inChargeBanner: React.CSSProperties = {
  display: "flex", alignItems: "center", flexWrap: "wrap", gap: "12px 16px",
  padding: "14px 16px", marginBottom: "12px", borderRadius: "12px",
  background: "rgba(245,166,35,0.09)", border: "1px solid rgba(245,166,35,0.35)",
};

const notSetPill: React.CSSProperties = {
  display: "inline-block", padding: "2px 8px", borderRadius: "999px",
  background: "rgba(245,166,35,0.14)", color: "#8a5a00", fontSize: "11px", fontWeight: 700,
};

const tdSt: React.CSSProperties = {
  padding: "11px 16px", textAlign: "left", color: "rgba(3,72,82,0.75)", fontSize: "13px",
};

const errorBox: React.CSSProperties = {
  padding: "10px 14px", borderRadius: "10px",
  background: "rgba(229,62,62,0.07)", border: "1px solid rgba(229,62,62,0.2)",
  fontSize: "13px", color: "#c53030", fontWeight: 500,
};

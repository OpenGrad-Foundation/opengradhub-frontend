"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { BackLink } from "@/components/back-link";
import { withFrom } from "@/lib/nav";
import { useCurrentUrl } from "@/lib/useCurrentUrl";
import { useQueryClient } from "@tanstack/react-query";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  getBundleById,
  deleteBundle,
  addCourseToBundle,
  removeCourseFromBundle,
  reorderBundleCourses,
  enrolStudentInBundle,
  removeStudentFromBundle,
  addTestToBundle,
  removeTestFromBundle,
  getCourses,
  getQuizzes,
  getUsers,
  type BundleDetail,
  type BundleCourse,
  type BundleTest,
  type BundleEnrolledStudent,
  type Course,
  type Quiz,
  type SafeUser,
} from "@/lib/api";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { Tabs, type TabDef } from "@/app/dashboard/_components/Tabs";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

// ── Page ──────────────────────────────────────────────────────────────────────

export default function BundleDetailPage() {
  const t = useT();
  const { id: bundleId } = useParams<{ id: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const invalidate = useInvalidate();
  const { isLoading: userLoading } = useCurrentUser();
  const { has } = usePermissions();
  const [deleting, setDeleting] = useState(false);

  const [bundle, setBundle] = useState<BundleDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Modal toggles
  const [addCourseOpen, setAddCourseOpen] = useState(false);
  const [assignStudentOpen, setAssignStudentOpen] = useState(false);
  const [addTestOpen, setAddTestOpen] = useState(false);

  // Toast
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const reload = useCallback(async () => {
    try {
      const b = await getBundleById(bundleId);
      setBundle(b);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to load bundle."));
    }
  }, [bundleId]);

  useEffect(() => {
    if (userLoading) return;
    setLoading(true);
    reload().finally(() => setLoading(false));
  }, [userLoading, reload]);

  const handleDelete = useCallback(async () => {
    if (!bundle) return;
    const ok = window.confirm(
      t("Delete bundle \"{name}\"? This removes the bundle and its course/quiz groupings. Students keep access to courses they were already enrolled in. This cannot be undone.", { name: bundle.name }),
    );
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteBundle(bundleId);
      // batch_bundles rows cascade away via FK — every batch that held this
      // bundle loses it and its derived courses.
      invalidate('bundles', 'batches');
      await queryClient.invalidateQueries({ queryKey: ["og", "bundles"] });
      router.push("/dashboard/bundles");
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to delete bundle."));
      setDeleting(false);
    }
  }, [bundle, bundleId, queryClient, router, t]);

  if (userLoading || loading) return <Shell><LoadingCard /></Shell>;
  if (!has(PERM.bundles.edit)) {
    return (
      <Shell>
        <div style={glassCard}>
          <p style={labelSt}>{t("Access Denied")}</p>
          <p style={{ ...headingSt, marginTop: "12px", fontSize: "18px" }}>
            {t("Only Super Admins and Program Managers can manage bundles.")}
          </p>
        </div>
      </Shell>
    );
  }
  if (!bundle) {
    return <Shell><div style={glassCard}><p style={{ color: "#e53e3e", fontWeight: 600 }}>{t(globalError ?? "Bundle not found.")}</p></div></Shell>;
  }

  // Panels are declared up front so the conditional Settings tab stays typed;
  // <Tabs> renders only the active one.
  const tabs: TabDef[] = [
    {
      key: "courses",
      label: t("Courses"),
      panel: (
        <Section
          title={t("Courses in this Bundle")}
          action={
            <button onClick={() => setAddCourseOpen(true)} style={primaryBtn}>
              {t("+ Add Course")}
            </button>
          }
        >
          <CourseList
            bundleId={bundleId}
            courses={bundle.courses}
            studentCount={bundle.enrolled_students.length}
            onRemoved={() => { void reload(); }}
            onReordered={() => { void reload(); }}
            setGlobalError={setGlobalError}
          />
        </Section>
      ),
    },
    {
      key: "students",
      label: t("Students"),
      panel: (
        <Section
          title={t("Students Enrolled")}
          action={
            <button onClick={() => setAssignStudentOpen(true)} style={primaryBtn}>
              {t("+ Assign to Student")}
            </button>
          }
        >
          <StudentTable
            bundleId={bundleId}
            students={bundle.enrolled_students}
            onRemoved={() => { void reload(); }}
            setGlobalError={setGlobalError}
          />
        </Section>
      ),
    },
    {
      key: "quizzes",
      label: t("Quizzes"),
      panel: (
        <Section
          title={t("Quizzes in this Bundle")}
          action={
            <button onClick={() => setAddTestOpen(true)} style={primaryBtn}>
              {t("+ Add Quiz")}
            </button>
          }
        >
          <TestList
            bundleId={bundleId}
            tests={bundle.tests}
            onRemoved={() => { void reload(); }}
            setGlobalError={setGlobalError}
          />
        </Section>
      ),
    },
  ];

  if (has(PERM.bundles.delete)) {
    tabs.push({
      key: "settings",
      label: t("Settings"),
      panel: (
        <Section title={t("Danger Zone")}>
          <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.6)", margin: "0 0 16px" }}>
            {t("Deleting a bundle removes it and its course/quiz groupings, and drops it from every batch that holds it. Students keep access to courses they were already enrolled in. This cannot be undone.")}
          </p>
          <button onClick={handleDelete} disabled={deleting} style={{ ...dangerBtn, opacity: deleting ? 0.6 : 1 }}>
            {deleting ? t("Deleting…") : t("Delete Bundle")}
          </button>
        </Section>
      ),
    });
  }

  return (
    <Shell>
      {/* ── Header ───────────────────────────────────────────── */}
      <BackLink fallback="/dashboard/bundles" style={{ fontSize: "13px", color: "#209379", textDecoration: "none", fontWeight: 600 }}>
        {t("← Back to Bundles")}
      </BackLink>
      <div style={{ margin: "16px 0 28px", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "16px" }}>
        <div>
          <p style={labelSt}>{t("Bundle")}</p>
          <h1 style={{ ...headingSt, fontSize: "26px", margin: "4px 0 0" }}>{bundle.name}</h1>
          {bundle.description && (
            <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.6)", marginTop: "6px" }}>{bundle.description}</p>
          )}
          <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
            <Chip icon="📚" text={t.n(bundle.courses.length, "{count} course", "{count} courses")} />
            <Chip icon="👤" text={t.n(bundle.enrolled_students.length, "{count} student", "{count} students")} />
            <Chip icon="📝" text={t.n(bundle.tests.length, "{count} quiz", "{count} quizzes")} />
          </div>
        </div>
      </div>

      {globalError && <div style={{ ...errorBox, marginBottom: "20px" }}>{t(globalError)}</div>}

      <Tabs tabs={tabs} ariaLabel={t("Bundle sections")} />

      {/* ── Modals ───────────────────────────────────────────── */}
      {addCourseOpen && (
        <AddCourseModal
          bundleId={bundleId}
          existingCourseIds={bundle.courses.map((c) => c.id)}
          enrolledStudentCount={bundle.enrolled_students.length}
          onClose={() => setAddCourseOpen(false)}
          onAdded={(msg) => { setAddCourseOpen(false); void reload(); showToast(msg); }}
        />
      )}

      {assignStudentOpen && (
        <AssignStudentModal
          bundleId={bundleId}
          existingStudentIds={bundle.enrolled_students.map((s) => s.id)}
          onClose={() => setAssignStudentOpen(false)}
          onAssigned={(msg) => { setAssignStudentOpen(false); void reload(); showToast(msg); }}
        />
      )}

      {addTestOpen && (
        <AddTestModal
          bundleId={bundleId}
          existingTestIds={bundle.tests.map((x) => x.id)}
          onClose={() => setAddTestOpen(false)}
          onAdded={(msg) => { setAddTestOpen(false); void reload(); showToast(msg); }}
        />
      )}

      {/* ── Toast ────────────────────────────────────────────── */}
      {toast && (
        <div style={{
          position: "fixed", bottom: "28px", left: "50%", transform: "translateX(-50%)",
          background: "linear-gradient(135deg, #034852 0%, #006d6c 100%)",
          color: "#fff", padding: "12px 24px", borderRadius: "100px",
          fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: "13px",
          boxShadow: "0 8px 24px rgba(3,72,82,0.3)", zIndex: 200,
          animation: "floatIn 0.3s ease forwards",
        }}>
          ✓ {toast}
        </div>
      )}
    </Shell>
  );
}

// ── Course list with DnD ──────────────────────────────────────────────────────

function CourseList({
  bundleId, courses, studentCount,
  onRemoved, onReordered, setGlobalError,
}: {
  bundleId: string;
  courses: BundleCourse[];
  studentCount: number;
  onRemoved: () => void;
  onReordered: () => void;
  setGlobalError: (e: string | null) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [localCourses, setLocalCourses] = useState(courses);
  const dragIdx = useRef<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  useEffect(() => { setLocalCourses(courses); }, [courses]);

  async function onDrop(dropIdx: number) {
    const fromIdx = dragIdx.current;
    if (fromIdx === null || fromIdx === dropIdx) { setDragOverIdx(null); return; }
    const next = [...localCourses];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(dropIdx, 0, moved);
    setLocalCourses(next);
    setDragOverIdx(null);
    dragIdx.current = null;
    try {
      await reorderBundleCourses(bundleId, next.map((c) => c.id));
      invalidate('bundles');
      onReordered();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Reorder failed."));
      setLocalCourses(courses);
    }
  }

  async function handleRemove(courseId: string, title: string) {
    if (!confirm(t("Remove \"{title}\" from this bundle?\n\nStudents already enrolled will keep their individual course access.", { title }))) return;
    try {
      await removeCourseFromBundle(bundleId, courseId);
      // Enrolments survive by design, but batches reaching this course only via
      // the bundle lose it from their derived course list.
      invalidate('bundles', 'batches');
      onRemoved();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove course."));
    }
  }

  if (localCourses.length === 0) {
    return (
      <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.45)", padding: "16px 0" }}>
        {t("No courses yet. Click \"+ Add Course\" to get started.")}
      </p>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0" }}>
      {localCourses.map((course, idx) => (
        <div
          key={course.id}
          draggable
          onDragStart={() => { dragIdx.current = idx; }}
          onDragOver={(e) => { e.preventDefault(); setDragOverIdx(idx); }}
          onDrop={() => void onDrop(idx)}
          onDragEnd={() => { dragIdx.current = null; setDragOverIdx(null); }}
          style={{
            display: "flex", alignItems: "center", gap: "10px",
            padding: "12px 14px",
            borderRadius: "12px",
            background: dragOverIdx === idx ? "rgba(10,190,98,0.06)" : "rgba(3,72,82,0.025)",
            border: `1px solid ${dragOverIdx === idx ? "rgba(10,190,98,0.25)" : "rgba(3,72,82,0.07)"}`,
            marginBottom: "6px",
            cursor: "grab",
            transition: "all 120ms ease",
            opacity: dragOverIdx === idx ? 0.7 : 1,
          }}
        >
          <span style={{ fontSize: "15px", color: "rgba(3,72,82,0.3)", flexShrink: 0, cursor: "grab" }}>⠿</span>
          <span style={{ fontSize: "12px", fontWeight: 700, color: "rgba(3,72,82,0.3)", minWidth: "20px" }}>{idx + 1}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {course.title}
            </p>
            <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
              {course.programme_type}
              {studentCount > 0 && <span style={{ marginLeft: "8px", color: "#0abe62" }}>✓ {t.n(studentCount, "{count} student enrolled", "{count} students enrolled")}</span>}
            </p>
          </div>
          <span style={{
            padding: "3px 9px", borderRadius: "100px", fontSize: "10px", fontWeight: 700,
            background: course.status === "ACTIVE" ? "rgba(10,190,98,0.1)" : "rgba(255,222,0,0.2)",
            color: course.status === "ACTIVE" ? "#0abe62" : "#956f00",
          }}>
            {t(course.status)}
          </span>
          <button
            onClick={() => void handleRemove(course.id, course.title)}
            style={{ background: "none", border: "none", fontSize: "14px", color: "rgba(229,62,62,0.6)", cursor: "pointer", padding: "4px 6px", borderRadius: "8px", flexShrink: 0 }}
            title={t("Remove from bundle")}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

// ── Student table ─────────────────────────────────────────────────────────────

function StudentTable({
  bundleId, students, onRemoved, setGlobalError,
}: {
  bundleId: string;
  students: BundleEnrolledStudent[];
  onRemoved: () => void;
  setGlobalError: (e: string | null) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  async function handleRemove(studentId: string, studentName: string) {
    if (!confirm(t("Remove {name} from this bundle? They will lose access to courses not assigned elsewhere.", { name: studentName }))) return;
    try {
      await removeStudentFromBundle(bundleId, studentId);
      invalidate('bundles', 'enrolment');
      onRemoved();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove student."));
    }
  }

  if (students.length === 0) {
    return (
      <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.45)", padding: "16px 0" }}>
        {t("No students enrolled yet. Click \"+ Assign to Student\" to add one.")}
      </p>
    );
  }
  return (
    <div style={{ overflowX: "auto", borderRadius: "12px", border: "1px solid rgba(3,72,82,0.08)" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-body)", fontSize: "13px" }}>
        <thead>
          <tr style={{ background: "rgba(32,147,121,0.04)", borderBottom: "1px solid rgba(3,72,82,0.08)" }}>
            {[t("Name"), t("Roll Number"), t("Email"), t("Enrolled"), ""].map((h) => (
              <th key={h} style={{ padding: "11px 16px", textAlign: "left", fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#209379" }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {students.map((s) => (
            <tr key={s.id} style={{ borderBottom: "1px solid rgba(3,72,82,0.05)" }}>
              <td style={tdSt}>
                <strong style={{ color: "#034852" }}>{s.name}</strong>
                {s.via_batch_name && (
                  <span style={{ marginLeft: "8px", padding: "2px 8px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, background: "rgba(3,72,82,0.07)", color: "rgba(3,72,82,0.65)" }}>
                    {t("via {name}", { name: s.via_batch_name })}
                  </span>
                )}
              </td>
              <td style={tdSt}>{s.roll_number ?? "—"}</td>
              <td style={tdSt}>{s.email || "—"}</td>
              <td style={tdSt}>{new Date(s.enrolled_at).toLocaleDateString(t.dateLocale())}</td>
              <td style={{ ...tdSt, textAlign: "right" }}>
                {s.via_batch_name ? (
                  <span
                    style={{ fontSize: "11px", color: "rgba(3,72,82,0.45)", fontWeight: 600 }}
                    title={t("Granted via a batch — remove the student or bundle from the batch instead")}
                  >
                    {t("Managed by batch")}
                  </span>
                ) : (
                  <button
                    onClick={() => void handleRemove(s.id, s.name)}
                    style={{ background: "none", border: "none", fontSize: "12px", color: "rgba(229,62,62,0.7)", cursor: "pointer", padding: "4px 8px", borderRadius: "8px", fontFamily: "var(--font-body)", fontWeight: 600 }}
                    title={t("Remove {name} from bundle", { name: s.name })}
                  >
                    {t("Remove")}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Add Course Modal ──────────────────────────────────────────────────────────

function AddCourseModal({
  bundleId, existingCourseIds, enrolledStudentCount, onClose, onAdded,
}: {
  bundleId: string;
  existingCourseIds: string[];
  enrolledStudentCount: number;
  onClose: () => void;
  onAdded: (msg: string) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [allCourses,    setAllCourses]    = useState<Course[]>([]);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [search,        setSearch]        = useState("");
  const [selectedIds,   setSelectedIds]   = useState<Set<string>>(new Set());
  const [confirming,    setConfirming]    = useState(false);
  const [submitting,    setSubmitting]    = useState(false);
  const [progress,      setProgress]      = useState("");
  const [error,         setError]         = useState<string | null>(null);

  useEffect(() => {
    getCourses(undefined, undefined, undefined, true)
      .then((data) => setAllCourses(data.filter((c) => c.status === "ACTIVE")))
      .catch(() => setAllCourses([]))
      .finally(() => setLoadingCourses(false));
  }, []);

  function toggleCourse(id: string) {
    if (existingCourseIds.includes(id)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setError(null);
  }

  const filtered       = allCourses.filter((c) => c.title.toLowerCase().includes(search.toLowerCase()));
  const selectedCourses = allCourses.filter((c) => selectedIds.has(c.id));
  const nSelected      = selectedIds.size;

  function handleConfirmClick() {
    if (nSelected === 0) return;
    if (enrolledStudentCount > 0) {
      setConfirming(true);
    } else {
      void doAdd();
    }
  }

  async function doAdd() {
    setSubmitting(true);
    setError(null);
    let totalStudentsEnrolled = 0;
    const courseList = allCourses.filter((c) => selectedIds.has(c.id));
    try {
      for (let i = 0; i < courseList.length; i++) {
        const c = courseList[i];
        setProgress(t("Adding {i} of {n}…", { i: i + 1, n: courseList.length }));
        const result = await addCourseToBundle(bundleId, c.id);
        totalStudentsEnrolled += result.students_enrolled;
      }
      // Back-end back-fills course_enrolments for every bundle subscriber and
      // the course joins the derived course list of every batch holding this
      // bundle — so the student/course views and batch views both go stale.
      invalidate('bundles', 'enrolment', 'batches');
      const single = courseList.length === 1;
      const first = courseList[0].title;
      const msg = totalStudentsEnrolled > 0
        ? single
          ? t.n(totalStudentsEnrolled, "\"{title}\" added and {count} student enrolled.", "\"{title}\" added and {count} students enrolled.", { title: first })
          : t.n(totalStudentsEnrolled, "{courses} courses added and {count} student enrolled.", "{courses} courses added and {count} students enrolled.", { courses: courseList.length })
        : single
          ? t("\"{title}\" added to bundle.", { title: first })
          : t("{count} courses added to bundle.", { count: courseList.length });
      onAdded(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to add course."));
      setConfirming(false);
    } finally {
      setSubmitting(false);
      setProgress("");
    }
  }

  return (
    <Modal onClose={!submitting ? onClose : undefined} title={t("Add Courses to Bundle")}>
      {confirming ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ background: "rgba(255,222,0,0.1)", border: "1px solid rgba(255,222,0,0.4)", borderRadius: "12px", padding: "16px" }}>
            <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#7a5f00" }}>
              {t.rich("⚠️ Adding {what} will automatically enrol {students}. Continue?", {
                what: nSelected === 1 ? t("this course") : t("these {n} courses", { n: nSelected }),
                students: <strong>{t.n(enrolledStudentCount, "{count} existing student", "{count} existing students")}</strong>,
              })}
            </p>
          </div>
          {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600 }}>{t(error)}</p>}
          <div style={{ display: "flex", gap: "10px" }}>
            <button onClick={() => setConfirming(false)} style={ghostBtnSm} disabled={submitting}>{t("Go Back")}</button>
            <button onClick={() => void doAdd()} disabled={submitting} style={{ ...primaryBtnSm, opacity: submitting ? 0.6 : 1 }}>
              {submitting ? (progress || t("Adding…")) : t.n(nSelected, "Yes, Add {count} Course", "Yes, Add {count} Courses")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <input
            autoFocus
            type="text"
            placeholder={t("Search courses…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ ...inputSt, marginBottom: "10px" }}
          />

          {/* Course list with checkboxes */}
          <div style={{ maxHeight: "260px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", marginBottom: "12px" }}>
            {loadingCourses ? (
              <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading courses…")}</p>
            ) : filtered.length === 0 ? (
              <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
                {search ? t("No matching courses.") : t("No active courses available.")}
              </p>
            ) : filtered.map((c) => {
              const alreadyAdded = existingCourseIds.includes(c.id);
              const checked      = selectedIds.has(c.id);
              return (
                <label
                  key={c.id}
                  style={{
                    display: "flex", alignItems: "center", gap: "10px",
                    padding: "10px 14px", cursor: alreadyAdded ? "default" : "pointer",
                    borderBottom: "1px solid rgba(3,72,82,0.05)",
                    background: checked ? "rgba(10,190,98,0.07)" : "transparent",
                    opacity: alreadyAdded ? 0.45 : 1,
                    transition: "background 100ms",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={alreadyAdded}
                    onChange={() => toggleCourse(c.id)}
                    style={{ accentColor: "#0abe62", width: "14px", height: "14px", flexShrink: 0 }}
                  />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: "13px", fontWeight: 600, color: "#034852", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.title}
                      {alreadyAdded && <span style={{ fontWeight: 400, color: "rgba(3,72,82,0.5)", marginLeft: "6px" }}>{t("already in bundle")}</span>}
                    </span>
                    <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                      {c.programme_type} · {t.n(c.lesson_count, "{count} lesson", "{count} lessons")}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          {/* Selected tags */}
          {selectedCourses.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "12px" }}>
              {selectedCourses.map((c) => (
                <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 8px 3px 10px", borderRadius: "100px", background: "rgba(10,190,98,0.1)", border: "1px solid rgba(10,190,98,0.25)", fontSize: "12px", fontWeight: 600, color: "#034852" }}>
                  {c.title}
                  <button onClick={() => toggleCourse(c.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(3,72,82,0.4)", fontSize: "14px", lineHeight: 1, padding: "0 2px", fontWeight: 700 }}>×</button>
                </span>
              ))}
            </div>
          )}

          {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "10px" }}>{t(error)}</p>}

          <div style={{ display: "flex", gap: "10px" }}>
            <button onClick={onClose} style={ghostBtnSm}>{t("Cancel")}</button>
            <button
              onClick={handleConfirmClick}
              disabled={nSelected === 0}
              style={{ ...primaryBtnSm, opacity: nSelected === 0 ? 0.45 : 1 }}
            >
              {nSelected === 0 ? t("Add Courses") : t.n(nSelected, "Add {count} Course", "Add {count} Courses")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

// ── Assign Student Modal ──────────────────────────────────────────────────────

function AssignStudentModal({
  bundleId, existingStudentIds, onClose, onAssigned,
}: {
  bundleId: string;
  existingStudentIds: string[];
  onClose: () => void;
  onAssigned: (msg: string) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [students, setStudents] = useState<SafeUser[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<SafeUser | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getUsers("STUDENT")
      .then((data) => setStudents(data.filter((u) => !existingStudentIds.includes(u.id))))
      .catch(() => setStudents([]))
      .finally(() => setLoadingStudents(false));
  }, [existingStudentIds]);

  const filtered = students.filter((u) => {
    const q = search.toLowerCase();
    return (u.name ?? "").toLowerCase().includes(q) || (u.roll_number ?? "").toLowerCase().includes(q);
  });

  async function handleAssign() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await enrolStudentInBundle(bundleId, selected.id);
      invalidate('bundles', 'enrolment');
      onAssigned(t.n(result.courses_enrolled, "{name} enrolled in bundle ({count} course assigned).", "{name} enrolled in bundle ({count} courses assigned).", { name: selected.name }));
    } catch (e) {
      const status = (e instanceof Error && "status" in e) ? (e as { status: number }).status : 0;
      if (status === 409) {
        setError(msg("This student is already enrolled in this bundle."));
      } else {
        setError(e instanceof Error ? e.message : msg("Enrolment failed."));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} title={t("Assign Bundle to Student")}>
      <input
        autoFocus
        type="text"
        placeholder={t("Search by name or roll number…")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ ...inputSt, marginBottom: "12px" }}
      />
      <div style={{ maxHeight: "280px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", marginBottom: "16px" }}>
        {loadingStudents ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading students…")}</p>
        ) : filtered.length === 0 ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
            {search ? t("No matching students.") : t("No students available.")}
          </p>
        ) : filtered.map((u) => {
          const active = selected?.id === u.id;
          return (
            <div
              key={u.id}
              onClick={() => { setSelected(u); setError(null); }}
              style={{
                padding: "12px 16px", cursor: "pointer",
                background: active ? "rgba(10,190,98,0.07)" : "transparent",
                borderLeft: `3px solid ${active ? "#0abe62" : "transparent"}`,
                transition: "all 130ms ease",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}
            >
              <div>
                <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{u.name}</p>
                <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                  {u.roll_number ?? u.email ?? "—"} · {u.programme_type ?? "—"}
                </p>
              </div>
              {active && <span style={{ color: "#0abe62", fontSize: "16px" }}>✓</span>}
            </div>
          );
        })}
      </div>
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>}
      <div style={{ display: "flex", gap: "10px" }}>
        <button onClick={onClose} style={ghostBtnSm}>{t("Cancel")}</button>
        <button onClick={() => void handleAssign()} disabled={!selected || submitting} style={{ ...primaryBtnSm, opacity: (!selected || submitting) ? 0.45 : 1 }}>
          {submitting ? t("Enrolling…") : t("Confirm Enrolment")}
        </button>
      </div>
    </Modal>
  );
}

// ── Test list ─────────────────────────────────────────────────────────────────

function TestList({
  bundleId, tests, onRemoved, setGlobalError,
}: {
  bundleId: string;
  tests: BundleTest[];
  onRemoved: () => void;
  setGlobalError: (e: string | null) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const { has } = usePermissions();
  const currentUrl = useCurrentUrl();
  async function handleRemove(quizId: string, title: string) {
    if (!confirm(t("Remove \"{title}\" from this bundle?\n\nExisting student attempts are not affected.", { title }))) return;
    try {
      await removeTestFromBundle(bundleId, quizId);
      invalidate('bundles', 'quizzes');
      onRemoved();
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : msg("Failed to remove quiz."));
    }
  }

  if (tests.length === 0) {
    return (
      <p style={{ fontSize: "14px", color: "rgba(3,72,82,0.45)", padding: "16px 0" }}>
        {t("No quizzes yet. Click \"+ Add Quiz\" to attach a global quiz.")}
      </p>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {tests.map((test) => (
        <div
          key={test.id}
          style={{
            display: "flex", alignItems: "center", gap: "10px",
            padding: "12px 14px", borderRadius: "12px",
            background: "rgba(3,72,82,0.025)",
            border: "1px solid rgba(3,72,82,0.07)",
          }}
        >
          <span style={{ fontSize: "16px", flexShrink: 0 }}>📝</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {test.title}
            </p>
            <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
              {t.n(test.question_count, "{count} question", "{count} questions")}
              {test.duration_minutes != null && ` · ${t("{minutes} min", { minutes: test.duration_minutes })}`}
              {test.max_attempts != null && test.max_attempts > 0 && ` · ${t.n(test.max_attempts, "max {count} attempt", "max {count} attempts")}`}
            </p>
          </div>
          <span style={{
            padding: "3px 9px", borderRadius: "100px", fontSize: "10px", fontWeight: 700,
            background: test.published ? "rgba(10,190,98,0.1)" : "rgba(255,222,0,0.2)",
            color: test.published ? "#0abe62" : "#956f00",
          }}>
            {test.published ? t("Published") : t("Draft")}
          </span>
          {has(PERM.test_bank.edit) && (
            <Link
              href={withFrom(`/dashboard/quiz-builder/${test.id}`, currentUrl)}
              style={{
                flexShrink: 0, padding: "5px 12px", borderRadius: "8px",
                border: "1.5px solid rgba(3,72,82,0.2)", background: "transparent",
                color: "#034852", fontWeight: 600, fontSize: "12px",
                textDecoration: "none", whiteSpace: "nowrap",
              }}
              title={t("Edit questions & settings in the builder")}
            >
              {t("Edit →")}
            </Link>
          )}
          <button
            onClick={() => void handleRemove(test.id, test.title)}
            style={{ background: "none", border: "none", fontSize: "14px", color: "rgba(229,62,62,0.6)", cursor: "pointer", padding: "4px 6px", borderRadius: "8px", flexShrink: 0 }}
            title={t("Remove from bundle")}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

// ── Add Test Modal ────────────────────────────────────────────────────────────

function AddTestModal({
  bundleId, existingTestIds, onClose, onAdded,
}: {
  bundleId: string;
  existingTestIds: string[];
  onClose: () => void;
  onAdded: (msg: string) => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [quizzes, setQuizzes] = useState<Omit<Quiz, "questions">[]>([]);
  const [loadingQuizzes, setLoadingQuizzes] = useState(true);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Omit<Quiz, "questions"> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getQuizzes({ quiz_type: "GLOBAL_TEST" })
      .then((data) => setQuizzes(
        data.filter((q) => q.published && !existingTestIds.includes(q.id))
      ))
      .catch(() => setQuizzes([]))
      .finally(() => setLoadingQuizzes(false));
  }, [existingTestIds]);

  const filtered = quizzes.filter((q) => q.title.toLowerCase().includes(search.toLowerCase()));

  async function handleAdd() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      await addTestToBundle(bundleId, selected.id);
      invalidate('bundles', 'quizzes');
      onAdded(t("\"{title}\" added to bundle.", { title: selected.title }));
    } catch (e) {
      setError(e instanceof Error ? e.message : msg("Failed to add quiz."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} title={t("Add Quiz to Bundle")}>
      <input
        autoFocus
        type="text"
        placeholder={t("Search published global quizzes…")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ ...inputSt, marginBottom: "12px" }}
      />
      <div style={{ maxHeight: "280px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", marginBottom: "16px" }}>
        {loadingQuizzes ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading quizzes…")}</p>
        ) : filtered.length === 0 ? (
          <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
            {search ? t("No matching quizzes.") : t("No published global quizzes available.")}
          </p>
        ) : filtered.map((q) => {
          const active = selected?.id === q.id;
          return (
            <div
              key={q.id}
              onClick={() => { setSelected(q); setError(null); }}
              style={{
                padding: "12px 16px", cursor: "pointer",
                background: active ? "rgba(10,190,98,0.07)" : "transparent",
                borderLeft: `3px solid ${active ? "#0abe62" : "transparent"}`,
                transition: "all 130ms ease",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}
            >
              <div>
                <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{q.title}</p>
                <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                  {q.duration_minutes != null ? t("{minutes} min", { minutes: q.duration_minutes }) : t("No time limit")}
                  {q.max_attempts != null && q.max_attempts > 0 && ` · ${t.n(q.max_attempts, "max {count} attempt", "max {count} attempts")}`}
                </p>
              </div>
              {active && <span style={{ color: "#0abe62", fontSize: "16px" }}>✓</span>}
            </div>
          );
        })}
      </div>
      {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>}
      <div style={{ display: "flex", gap: "10px" }}>
        <button onClick={onClose} style={ghostBtnSm}>{t("Cancel")}</button>
        <button
          onClick={() => void handleAdd()}
          disabled={!selected || submitting}
          style={{ ...primaryBtnSm, opacity: (!selected || submitting) ? 0.45 : 1 }}
        >
          {submitting ? t("Adding…") : t("Add Quiz")}
        </button>
      </div>
    </Modal>
  );
}

// ── Shared components ─────────────────────────────────────────────────────────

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

function Modal({ title, onClose, children }: { title: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(3,20,30,0.3)", backdropFilter: "blur(4px)", zIndex: 50 }} />
      <div style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: "min(500px, 92vw)", zIndex: 51 }}>
        <div style={{
          background: "#ffffff",
          borderRadius: "24px", padding: "32px",
          boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
          border: "1px solid rgba(255,255,255,0.3)",
          opacity: 0, transform: "translateY(12px)",
          animation: "floatIn 0.3s cubic-bezier(0.16,1,0.3,1) forwards",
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
      <p style={{ ...headingSt, marginTop: "12px", fontSize: "18px" }}>{t("Fetching bundle…")}</p>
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

const tdSt: React.CSSProperties = {
  padding: "11px 16px", textAlign: "left", color: "rgba(3,72,82,0.75)", fontSize: "13px",
};

const errorBox: React.CSSProperties = {
  padding: "10px 14px", borderRadius: "10px",
  background: "rgba(229,62,62,0.07)", border: "1px solid rgba(229,62,62,0.2)",
  fontSize: "13px", color: "#c53030", fontWeight: 500,
};

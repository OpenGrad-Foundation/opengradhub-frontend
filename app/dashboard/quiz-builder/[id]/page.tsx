"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Eye, Plus, Upload, Library } from "lucide-react";
import { getBackHref } from "@/lib/nav";
import { Tabs } from "@/app/dashboard/_components/Tabs";
import workspace from "@/components/dashboard/workspace.module.css";
import styles from "@/app/dashboard/course-management/management.module.css";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  getQuizById,
  updateQuiz,
  attachQuizQuestion,
  reorderQuizQuestions,
  removeQuizQuestion,
  publishQuiz,
  getQuestions,
  createQuizSection,
  updateQuizSection,
  deleteQuizSection,
  attachQuestionToSection,
  removeQuestionFromSection,
  type Quiz,
  type Question,
} from "@/lib/api";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useInvalidate } from "@/lib/mutations/invalidation";
import {
  QuestionSlideOver,
  stripHtml,
  typeBadge,
  Tag,
} from "@/app/dashboard/_components/QuestionSlideOver";
import { MathSnippet } from "@/app/dashboard/_components/MathContent";
import { QuizStudentPreview } from "@/components/quiz-student-preview";
import { QuestionBulkUploadPanel } from "@/app/dashboard/test-bank/QuestionBulkUploadPanel";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

// ── due_at ⇄ <input type="datetime-local"> ─────────────────────
// The input speaks LOCAL wall-clock time with no zone; the API speaks UTC ISO.
// Slicing the ISO string would render UTC in a local-time field — off by the
// viewer's offset (5.5h in IST) — so convert through Date both ways.

function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// ── Page ───────────────────────────────────────────────────────

export default function QuizBuilderPage() {
  const t = useT();
  const params     = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const router     = useRouter();
  const quizId     = params.id;
  const courseId   = searchParams.get("course_id") ?? "";
  const from       = searchParams.get("from");

  const { data: userData, isLoading: userLoading } = useCurrentUser();
  const { has, isLoading: permLoading } = usePermissions();
  const invalidate = useInvalidate();
  const userId   = userData?.user?.id ?? "";

  const [quiz, setQuiz]       = useState<Quiz | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  const [globalErr, setGlobalErr] = useState<string | null>(null);

  // Settings form state
  const [title, setTitle]                 = useState("");
  const [description, setDescription]     = useState("");
  const [duration, setDuration]           = useState("");
  const [maxAttempts, setMaxAttempts]     = useState("");
  const [passThreshold, setPassThreshold] = useState("");
  const [shuffle, setShuffle]             = useState(false);
  const [showAnswers, setShowAnswers]     = useState(true);
  const [isSectioned, setIsSectioned]     = useState(false);
  const [sequentialSections, setSequentialSections] = useState(false);
  const [firstAttemptCounts, setFirstAttemptCounts] = useState(false);
  const [requireFullscreen, setRequireFullscreen]   = useState(false);
  const [negativeMarking, setNegativeMarking] = useState(false);
  const [correctMarks, setCorrectMarks]       = useState("1");
  const [wrongMarks, setWrongMarks]           = useState("0");
  const [dueAt, setDueAt]                     = useState("");
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [settingsErr, setSettingsErr]     = useState<string | null>(null);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Publish
  const [publishing, setPublishing]     = useState(false);
  const [publishErr, setPublishErr]     = useState<string | null>(null);

  // Student preview
  const [previewOpen, setPreviewOpen]   = useState(false);

  // Question panel / bank modal
  const [panelOpen, setPanelOpen]       = useState(false);
  const [editTarget, setEditTarget]     = useState<Question | null>(null);
  const [bankOpen, setBankOpen]         = useState(false);
  const [csvOpen, setCsvOpen]           = useState(false);

  // DnD ordering
  const [questions, setQuestions]   = useState<Question[]>([]);
  const dragIdx = useRef<number | null>(null);

  // Where a CSV upload's questions land. A sectioned quiz reads its questions
  // through its sections, so it needs one picked before the panel can open.
  const csvTarget = quiz?.is_sectioned
    ? (activeSectionId ? { quizId, sectionId: activeSectionId } : undefined)
    : { quizId };

  const backHref = courseId ? `/dashboard/courses/${courseId}/builder` : "/dashboard/test-bank";

  const reload = useCallback(async () => {
    try {
      const q = await getQuizById(quizId);
      setQuiz(q);
      setQuestions(q.questions);
      setTitle(q.title);
      setDescription(q.description ?? "");
      setDuration(q.duration_minutes?.toString() ?? "");
      setMaxAttempts(q.max_attempts?.toString() ?? "");
      setPassThreshold(q.pass_threshold_percent?.toString() ?? "");
      setShuffle(q.shuffle_questions);
      setShowAnswers(q.show_answers_after);
      setIsSectioned(q.is_sectioned);
      setSequentialSections(q.sequential_sections);
      setFirstAttemptCounts(q.first_attempt_counts);
      setRequireFullscreen(q.require_fullscreen);
      setNegativeMarking(q.negative_marking);
      setCorrectMarks(String(q.correct_marks ?? 1));
      setWrongMarks(String(q.wrong_marks ?? 0));
      setDueAt(isoToLocalInput(q.due_at));
      if (q.is_sectioned && q.sections.length > 0) {
        setActiveSectionId(prev => prev ?? q.sections[0].id);
      }
    } catch (e) {
      setGlobalErr(e instanceof Error ? e.message : msg("Failed to load quiz."));
    }
  }, [quizId]);

  useEffect(() => {
    if (!userLoading) {
      setLoading(true);
      reload().finally(() => setLoading(false));
    }
  }, [userLoading, reload]);

  if (userLoading || loading || permLoading) return <LoadingState />;

  if (!has(PERM.test_bank.edit)) {
    return (
      <div style={glassCard}>
        <p style={S.label}>{t("Access Denied")}</p>
        <p style={{ ...S.heading, marginTop: "12px" }}>{t("You don't have permission to edit quizzes.")}</p>
      </div>
    );
  }

  if (globalErr) {
    return (
      <div style={glassCard}>
        <p style={{ color: "#e53e3e", fontWeight: 600 }}>{t(globalErr)}</p>
        <button onClick={() => router.push(getBackHref(from, backHref))} style={{ ...S.primaryBtn, marginTop: "16px" }}>{t("← Go Back")}</button>
      </div>
    );
  }

  // ── Settings save ────────────────────────────────────────────

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setSettingsErr(msg("Title is required.")); return; }
    setSaving(true);
    setSettingsErr(null);
    setSettingsSaved(false);
    try {
      await updateQuiz(quizId, {
        title:                  title.trim(),
        description:            description.trim() || null,
        duration_minutes:       duration      ? Number(duration)      : null,
        max_attempts:           maxAttempts   ? Number(maxAttempts)   : null,
        pass_threshold_percent: passThreshold ? Number(passThreshold) : null,
        shuffle_questions:      shuffle,
        show_answers_after:     showAnswers,
        is_sectioned:           isSectioned,
        sequential_sections:    sequentialSections,
        first_attempt_counts:   firstAttemptCounts,
        require_fullscreen:     requireFullscreen,
        negative_marking:       negativeMarking,
        correct_marks:          correctMarks ? Number(correctMarks) : 1,
        wrong_marks:            negativeMarking ? (wrongMarks ? Number(wrongMarks) : 0) : 0,
        due_at:                 localInputToIso(dueAt),
      });
      invalidate('quizzes');
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2500);
      await reload();
    } catch (err) {
      setSettingsErr(err instanceof Error ? err.message : msg("Save failed."));
    } finally {
      setSaving(false);
    }
  }

  // ── Question remove ──────────────────────────────────────────

  async function handleRemove(qId: string, content: string) {
    if (!confirm(t('Remove question: "{text}…"?', { text: stripHtml(content).slice(0, 60) }))) return;
    try {
      await removeQuizQuestion(quizId, qId);
      invalidate('quizzes');
      await reload();
    } catch (err) {
      alert(t(err instanceof Error ? err.message : "Remove failed."));
    }
  }

  // ── Publish ──────────────────────────────────────────────────

  async function handlePublish() {
    if (!confirm(t("Publish this quiz? Students will be able to see and start it."))) return;

    // Sectioned quiz validation
    if (isSectioned) {
      if (!quiz?.sections || quiz.sections.length === 0) {
        setPublishErr(msg("Sectioned quiz must have at least one section."));
        return;
      }
      for (const s of quiz.sections) {
        if (s.questions.length === 0) {
          setPublishErr(t('Section "{title}" has no questions.', { title: s.title }));
          return;
        }
        if (sequentialSections && s.duration_minutes == null) {
          setPublishErr(t('Section "{title}" needs a duration (sequential mode).', { title: s.title }));
          return;
        }
      }
    }

    setPublishing(true);
    setPublishErr(null);
    try {
      await publishQuiz(quizId);
      invalidate('quizzes');
      await reload();
    } catch (err) {
      setPublishErr(err instanceof Error ? err.message : msg("Publish failed."));
    } finally {
      setPublishing(false);
    }
  }

  // ── DnD reorder ──────────────────────────────────────────────

  function onDragStart(i: number) { dragIdx.current = i; }

  function onDragOver(e: React.DragEvent, i: number) {
    e.preventDefault();
    if (dragIdx.current === null || dragIdx.current === i) return;
    const next = [...questions];
    const [moved] = next.splice(dragIdx.current, 1);
    next.splice(i, 0, moved);
    dragIdx.current = i;
    setQuestions(next);
  }

  async function onDrop() {
    if (dragIdx.current === null) return;
    dragIdx.current = null;
    try {
      await reorderQuizQuestions(quizId, questions.map(q => q.id));
      invalidate('quizzes');
    } catch (err) {
      alert(t(err instanceof Error ? err.message : "Reorder failed."));
      await reload();
    }
  }

  const quizType = quiz?.quiz_type ?? "GLOBAL_TEST";
  const totalQuestions = (quiz?.is_sectioned ? quiz.sections.flatMap(s => s.questions) : questions).length;

  const settingsPanel = (
    <form onSubmit={(e) => void saveSettings(e)} style={{ display: "grid", gap: "16px" }}>
      <SettingsSection title={t("Basics")} description={t("What students see before they start.")}>
        <Field label={t("Title")}>
          <input value={title} onChange={e => setTitle(e.target.value)} style={S.input} placeholder={t("Quiz title")} required />
        </Field>
        <Field label={t("Instructions")} hint={t("Shown to students on the start screen. Optional.")}>
          <textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={4}
            placeholder={t("Rules, allowed materials, or context for this quiz…")}
            style={{ ...S.input, resize: "vertical", lineHeight: 1.5 }}
          />
        </Field>
      </SettingsSection>

      <SettingsSection title={t("Timing and attempts")}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "12px" }}>
          <Field label={t("Duration (minutes)")} hint={t("0 or empty = untimed")}>
            <input type="number" min="0" inputMode="numeric" value={duration} onChange={e => setDuration(e.target.value)} style={S.input} placeholder={t("Untimed")} />
          </Field>
          <Field label={t("Max attempts")} hint={t("0 or empty = unlimited")}>
            <input type="number" min="0" inputMode="numeric" value={maxAttempts} onChange={e => setMaxAttempts(e.target.value)} style={S.input} placeholder={t("Unlimited")} />
          </Field>
          <Field label={t("Pass mark (%)")}>
            <input type="number" min="0" max="100" inputMode="numeric" value={passThreshold} onChange={e => setPassThreshold(e.target.value)} style={S.input} placeholder="60" />
          </Field>
        </div>
        <Field label={t("Due date")} hint={t("A batch's own due date overrides this. Leave empty for no deadline.")}>
          <input type="datetime-local" value={dueAt} onChange={e => setDueAt(e.target.value)} style={{ ...S.input, maxWidth: "20rem" }} />
        </Field>
      </SettingsSection>

      <SettingsSection title={t("Scoring")}>
        <Toggle value={negativeMarking} onChange={setNegativeMarking} label={t("Negative marking")} description={t("Deduct marks for wrong answers. Blank answers are never penalised.")} />
        {negativeMarking && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "12px", paddingBottom: "4px" }}>
            <Field label={t("Marks per correct answer")}>
              <input type="text" inputMode="decimal" value={correctMarks} onChange={e => setCorrectMarks(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} style={S.input} placeholder="4" />
            </Field>
            <Field label={t("Penalty per wrong answer")}>
              <input type="text" inputMode="decimal" value={wrongMarks} onChange={e => setWrongMarks(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} style={S.input} placeholder="1" />
            </Field>
          </div>
        )}
        <Toggle value={firstAttemptCounts} onChange={setFirstAttemptCounts} label={t("First attempt counts")} description={t("Students can retake, but only the first attempt is graded.")} />
        <Toggle value={showAnswers} onChange={setShowAnswers} label={t("Show answers after submission")} description={t("Reveal correct answers and explanations on the review screen.")} />
      </SettingsSection>

      <SettingsSection title={t("Delivery")}>
        <Toggle value={shuffle} onChange={setShuffle} label={t("Shuffle questions")} description={t("Each attempt gets its own question order.")} />
        <Toggle value={isSectioned} onChange={setIsSectioned} label={t("Sections")} description={t("Split the quiz into labelled sections.")} />
        {isSectioned && (
          <Toggle value={sequentialSections} onChange={setSequentialSections} label={t("Sequential sections")} description={t("Sections in order, each with its own timer. No going back.")} />
        )}
        <Toggle value={requireFullscreen} onChange={setRequireFullscreen} label={t("Require fullscreen")} description={t("Desktop only; the quiz is blocked on mobile.")} />
      </SettingsSection>

      <div style={{ position: "sticky", bottom: "16px", justifySelf: "end", display: "flex", alignItems: "center", gap: "12px" }}>
        {settingsErr && <span role="alert" style={{ padding: "8px 12px", borderRadius: "12px", border: "1px solid #f3c7c7", background: "#fff5f5", color: "#b83232", fontSize: "13px", fontWeight: 600 }}>{t(settingsErr)}</span>}
        <button type="submit" disabled={saving} aria-live="polite" style={{ ...S.primaryBtn, boxShadow: "0 6px 20px rgba(3,72,82,0.18)" }}>
          {saving ? t("Saving…") : settingsSaved ? <><Check size={16} aria-hidden="true" />{t("Saved")}</> : t("Save settings")}
        </button>
      </div>
    </form>
  );

  const questionsPanel = (
    <>
      {/* ── Bulk CSV upload into this quiz ────────────────── */}
      {csvOpen && csvTarget && (
        <QuestionBulkUploadPanel
          createdBy={userId}
          target={csvTarget}
          onClose={() => setCsvOpen(false)}
          onDone={() => { void reload(); }}
        />
      )}

      {/* ── Questions card ────────────────────────────────── */}
      <div style={glassCard}>
        {quiz?.is_sectioned ? (
          <SectionsView
            quiz={quiz}
            activeSectionId={activeSectionId}
            setActiveSectionId={setActiveSectionId}
            sequential={quiz.sequential_sections}
            onReload={reload}
            setBankOpen={setBankOpen}
            setCsvOpen={setCsvOpen}
            setEditTarget={setEditTarget}
            setPanelOpen={setPanelOpen}
          />
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px", flexWrap: "wrap", gap: "12px" }}>
              <p style={S.sectionHeader}>{t("Questions ({count})", { count: questions.length })}</p>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button type="button" onClick={() => setBankOpen(true)} style={S.outlineBtn}><Library size={16} aria-hidden="true" />{t("From bank")}</button>
                <button type="button" onClick={() => setCsvOpen((v) => !v)} aria-expanded={csvOpen} style={S.outlineBtn}><Upload size={16} aria-hidden="true" />{t("Upload CSV")}</button>
                <button type="button" onClick={() => { setEditTarget(null); setPanelOpen(true); }} style={S.primaryBtn}><Plus size={16} aria-hidden="true" />{t("Add question")}</button>
              </div>
            </div>

            {questions.length === 0 ? (
              <div style={{ textAlign: "center", padding: "32px 0", color: "rgba(3,72,82,0.45)", fontSize: "14px" }}>
                {t("No questions yet — add one above.")}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "0" }}>
                {questions.map((q, i) => (
                  <QuizQuestionRow
                    key={q.id}
                    question={q}
                    index={i}
                    isLast={i === questions.length - 1}
                    onDragStart={() => onDragStart(i)}
                    onDragOver={e => onDragOver(e, i)}
                    onDrop={() => void onDrop()}
                    onEdit={() => { setEditTarget(q); setPanelOpen(true); }}
                    onRemove={() => void handleRemove(q.id, q.content_html)}
                  />
                ))}
              </div>
            )}
            <p style={{ fontSize: "11px", color: "rgba(3,72,82,0.35)", marginTop: "12px", textAlign: "center" }}>
              {t("Drag the ⠿ handle to reorder questions")}
            </p>
          </>
        )}
      </div>
    </>
  );

  return (
    <div className={`${workspace.workspace} ${styles.page}`}>
      <div className={styles.courseHeader}>
        <div className={styles.courseToolbar}>
          {/* Hard-navigate so the course builder always re-mounts and re-fetches */}
          <a href={getBackHref(from, backHref)} className={styles.secondary}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>{courseId ? t("Course builder") : from ? t("Back") : t("Question Bank")}</span>
          </a>
          <div className={styles.headerActions}>
            <button type="button" onClick={() => setPreviewOpen(true)} disabled={totalQuestions === 0} className={styles.secondary}>
              <Eye size={16} aria-hidden="true" />{t("Preview")}
            </button>
            {quiz?.published ? (
              <span className={styles.secondary} style={{ cursor: "default", color: "var(--teal)" }}>
                <Check size={16} aria-hidden="true" />{t("Published")}
              </span>
            ) : (
              <button type="button" onClick={() => void handlePublish()} disabled={publishing} className={styles.primary}>
                {publishing ? t("Publishing…") : t("Publish quiz")}
              </button>
            )}
          </div>
        </div>
        {publishErr && <p role="alert" style={{ fontSize: "13px", color: "#b83232", fontWeight: 600, margin: 0 }}>{t(publishErr)}</p>}
        <div className={styles.courseIdentity}>
          <h2>{quiz?.title ?? t("Untitled quiz")}</h2>
          <div className={styles.courseMeta}>
            <span>{t(quizType === "MODULE_TEST" ? "Module quiz" : "Global quiz")}</span>
            <span>{t.n(totalQuestions, "{count} question", "{count} questions")}</span>
            {quiz?.is_sectioned && <span>{t.n(quiz.sections.length, "{count} section", "{count} sections")}</span>}
            <span>{quiz?.duration_minutes ? t("{n} min", { n: quiz.duration_minutes }) : t("Untimed")}</span>
            {!quiz?.published && <span>{t("Draft")}</span>}
          </div>
        </div>
      </div>

      <div className={`${workspace.stickyTabs} ${styles.courseTabs}`}>
      <Tabs ariaLabel={t("Quiz builder")} compactOnScroll tabs={[
        { key: "questions", label: t("Questions"), count: totalQuestions, panel: questionsPanel },
        { key: "settings", label: t("Settings"), panel: settingsPanel },
      ]} />
      </div>

      {/* ── Student preview ───────────────────────────────── */}
      {previewOpen && quiz && (
        <QuizStudentPreview quiz={quiz} onClose={() => setPreviewOpen(false)} />
      )}

      {/* ── Question slide-over ───────────────────────────── */}
      {panelOpen && (
        <QuestionSlideOver
          initial={editTarget}
          createdBy={userId}
          quizId={quiz?.is_sectioned ? undefined : quizId}
          onClose={() => { setPanelOpen(false); setEditTarget(null); }}
          onSaved={() => { setPanelOpen(false); setEditTarget(null); void reload(); }}
          onCreated={quiz?.is_sectioned && activeSectionId ? async (q) => {
            try {
              await attachQuestionToSection(quizId, activeSectionId, q.id);
            } catch (err) {
              alert(t(err instanceof Error ? err.message : "Failed to attach to section."));
            }
          } : undefined}
        />
      )}

      {/* ── Bank picker modal ─────────────────────────────── */}
      {bankOpen && (
        <BankPickerModal
          quizId={quizId}
          sectionId={quiz?.is_sectioned ? activeSectionId ?? undefined : undefined}
          onClose={() => setBankOpen(false)}
          onPicked={() => { setBankOpen(false); void reload(); }}
        />
      )}
    </div>
  );
}

// ── Section Settings Form (keyed by section id, so state resets on tab switch) ──

function SectionSettingsForm({
  quizId,
  section,
  sequential,
  onReload,
  onDelete,
}: {
  quizId: string;
  section: { id: string; title: string; duration_minutes: number | null; pass_threshold_percent: number | null };
  sequential: boolean;
  onReload: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const t = useT();
  const [editTitle, setEditTitle]       = useState(section.title);
  const [editDuration, setEditDuration] = useState(section.duration_minutes?.toString() ?? "");
  const [editThreshold, setEditThreshold] = useState(section.pass_threshold_percent?.toString() ?? "");
  const [saving, setSaving]             = useState(false);
  const invalidate = useInvalidate();

  async function handleSave() {
    setSaving(true);
    try {
      await updateQuizSection(quizId, section.id, {
        title: editTitle.trim() || undefined,
        duration_minutes: editDuration ? Number(editDuration) : null,
        pass_threshold_percent: editThreshold ? Number(editThreshold) : null,
      });
      invalidate('quizzes');
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ background: "rgba(3,72,82,0.03)", borderRadius: "8px", padding: "16px", marginBottom: "20px" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "end" }}>
        <label style={{ flex: "1 1 200px" }}>
          <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(3,72,82,0.7)", display: "block", marginBottom: "4px" }}>{t("Title")}</span>
          <input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid rgba(3,72,82,0.15)", boxSizing: "border-box" }}
          />
        </label>
        {sequential && (
          <label style={{ flex: "1 1 100px" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(3,72,82,0.7)", display: "block", marginBottom: "4px" }}>{t("Duration (min)")}</span>
            <input
              type="number"
              value={editDuration}
              onChange={(e) => setEditDuration(e.target.value)}
              style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid rgba(3,72,82,0.15)", boxSizing: "border-box" }}
            />
          </label>
        )}
        <label style={{ flex: "1 1 80px", maxWidth: "120px" }}>
          <span style={{ fontSize: "12px", fontWeight: 600, color: "rgba(3,72,82,0.7)", display: "block", marginBottom: "4px" }}>{t("Pass %")}</span>
          <input
            type="number"
            value={editThreshold}
            onChange={(e) => setEditThreshold(e.target.value)}
            style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid rgba(3,72,82,0.15)", boxSizing: "border-box" }}
          />
        </label>
        <div style={{ display: "flex", gap: "8px", flex: "1 1 200px" }}>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            style={{ flex: 1, padding: "10px 16px", borderRadius: "6px", border: "none", background: "#209379", color: "#fff", fontWeight: 600, cursor: saving ? "default" : "pointer" }}
          >
            {saving ? t("Saving…") : t("Save")}
          </button>
          <button
            onClick={() => void onDelete()}
            style={{ flex: 1, padding: "10px 16px", borderRadius: "6px", border: "1px solid #e53e3e", background: "transparent", color: "#e53e3e", fontWeight: 600, cursor: "pointer" }}
          >
            {t("Delete")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Sections View ─────────────────────────────────────────────

function SectionsView({
  quiz,
  activeSectionId,
  setActiveSectionId,
  sequential,
  onReload,
  setBankOpen,
  setCsvOpen,
  setEditTarget,
  setPanelOpen,
}: {
  quiz: Quiz;
  activeSectionId: string | null;
  setActiveSectionId: (id: string | null) => void;
  sequential: boolean;
  onReload: () => Promise<void>;
  setBankOpen: (open: boolean) => void;
  setCsvOpen: (open: boolean) => void;
  setEditTarget: (q: Question | null) => void;
  setPanelOpen: (open: boolean) => void;
}) {
  const t = useT();
  const sections = quiz.sections;
  const invalidate = useInvalidate();
  const [showAddModal, setShowAddModal] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addingSection, setAddingSection] = useState(false);

  // Accordion state
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  // Auto-expand first section on mount if none are expanded
  useEffect(() => {
    if (sections.length > 0 && Object.keys(expanded).length === 0) {
      setExpanded({ [sections[0].id]: true });
      if (!activeSectionId) {
        setActiveSectionId(sections[0].id);
      }
    }
  }, [sections, expanded, activeSectionId, setActiveSectionId]);

  function toggleExpand(id: string) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
    setActiveSectionId(id);
  }

  function handleAddSection() {
    setNewSectionTitle("");
    setAddError(null);
    setShowAddModal(true);
  }

  async function submitAddSection() {
    const title = newSectionTitle.trim();
    if (!title) {
      setAddError(msg("Section title is required."));
      return;
    }
    setAddingSection(true);
    setAddError(null);
    try {
      const created = await createQuizSection(quiz.id, { title });
      invalidate('quizzes');
      await onReload();
      setExpanded((prev) => ({ ...prev, [created.id]: true }));
      setActiveSectionId(created.id);
      setShowAddModal(false);
      setNewSectionTitle("");
    } catch (err) {
      setAddError(
        err instanceof Error
          ? err.message
          : msg("Couldn't add section. Make sure 'Section-wise quiz' is enabled in settings and saved first."),
      );
    } finally {
      setAddingSection(false);
    }
  }

  async function handleRemoveQuestion(sectionId: string, questionId: string) {
    await removeQuestionFromSection(quiz.id, sectionId, questionId);
    invalidate('quizzes');
    await onReload();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {sections.length === 0 && (
        <p style={{ color: "rgba(3,72,82,0.6)", fontStyle: "italic", textAlign: "center", padding: "20px 0" }}>
          {t("No sections yet. Click + Add Section to create one.")}
        </p>
      )}

      {sections.map((section) => {
        const isExpanded = expanded[section.id] || false;
        const activeQuestions = section.questions;

        return (
          <div key={section.id} style={{ background: "#fff", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "12px", overflow: "hidden", boxShadow: isExpanded ? "0 4px 12px rgba(3,72,82,0.04)" : "none", transition: "all 200ms ease" }}>
            {/* Header */}
            <div
              onClick={() => toggleExpand(section.id)}
              style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "16px 20px", cursor: "pointer", background: isExpanded ? "linear-gradient(135deg, rgba(3,72,82,0.03) 0%, rgba(10,190,98,0.03) 100%)" : "transparent", borderBottom: isExpanded ? "1px solid rgba(3,72,82,0.08)" : "none", transition: "background 150ms ease", gap: "12px" }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "4px", flex: 1 }}>
                <span style={{ fontWeight: 800, color: "#034852", fontSize: "15px", lineHeight: 1.4 }}>{section.title}</span>
                <span style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", fontWeight: 600 }}>{t.n(activeQuestions.length, "{count} question", "{count} questions")}</span>
              </div>
              <button
                type="button"
                style={{ flexShrink: 0, padding: "6px 12px", background: "rgba(32,147,121,0.08)", borderRadius: "6px", border: "none", fontSize: "12px", fontWeight: 700, color: "#209379", cursor: "pointer", marginTop: "2px" }}
              >
                {isExpanded ? t("Collapse") : t("Expand")}
              </button>
            </div>

            {/* Body */}
            {isExpanded && (
              <div style={{ padding: "20px" }}>
                {/* Section settings form */}
                <SectionSettingsForm
                  quizId={quiz.id}
                  section={section}
                  sequential={sequential}
                  onReload={onReload}
                  onDelete={async () => {
                    if (!window.confirm(t('Delete section "{title}"? Its questions stay in the bank but the section + its question links are removed.', { title: section.title }))) return;
                    await deleteQuizSection(quiz.id, section.id);
                    invalidate('quizzes');
                    await onReload();
                  }}
                />

                {/* Section questions list */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "12px" }}>
                  <h3 style={{ margin: 0, fontSize: "14px", fontWeight: 700, color: "#034852" }}>{t("Questions in this section ({count})", { count: activeQuestions.length })}</h3>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      onClick={() => { setActiveSectionId(section.id); setEditTarget(null); setPanelOpen(true); }}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #209379", background: "#fff", color: "#209379", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", textAlign: "center", fontSize: "13px" }}
                    >
                      {t("+ New Question")}
                    </button>
                    <button
                      onClick={() => { setActiveSectionId(section.id); setBankOpen(true); }}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #209379", background: "#209379", color: "#fff", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", textAlign: "center", fontSize: "13px" }}
                    >
                      {t("Attach From Bank")}
                    </button>
                    <button
                      onClick={() => { setActiveSectionId(section.id); setCsvOpen(true); }}
                      style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #932079", background: "#fff", color: "#932079", fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap", textAlign: "center", fontSize: "13px" }}
                    >
                      {t("⬆ Upload CSV")}
                    </button>
                  </div>
                </div>

                {activeQuestions.length === 0 ? (
                  <p style={{ color: "rgba(3,72,82,0.6)", fontStyle: "italic", fontSize: "14px" }}>{t("No questions in this section yet.")}</p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    {activeQuestions.map((q, idx) => (
                      <div key={q.id} style={{ padding: "12px 16px", background: "#fff", border: "1px solid rgba(3,72,82,0.08)", borderRadius: "8px", display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
                        <div style={{ display: "flex", gap: "12px", alignItems: "center", flex: "1 1 200px" }}>
                          <span style={{ minWidth: "24px", fontWeight: 700, color: "rgba(3,72,82,0.5)" }}>{idx + 1}.</span>
                          <div style={{ flex: 1, minWidth: 0 }}><MathSnippet html={q.content_html} lines={1} /></div>
                          <span style={{ ...typeBadge(q.question_type), flexShrink: 0 }}>{t(q.question_type)}</span>
                        </div>
                        <div style={{ display: "flex", gap: "8px", flexShrink: 0, marginLeft: "auto" }}>
                          <button
                            onClick={() => { setActiveSectionId(section.id); setEditTarget(q); setPanelOpen(true); }}
                            style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid rgba(3,72,82,0.2)", background: "transparent", cursor: "pointer", fontSize: "12px" }}
                          >
                            {t("Edit")}
                          </button>
                          <button
                            onClick={() => void handleRemoveQuestion(section.id, q.id)}
                            style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid #e53e3e", background: "transparent", color: "#e53e3e", cursor: "pointer", fontSize: "12px" }}
                          >
                            {t("Remove")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Add Section Button */}
      {quiz.is_sectioned ? (
        <button
          onClick={handleAddSection}
          style={{ padding: "14px", border: "1.5px dashed rgba(32,147,121,0.5)", background: "rgba(32,147,121,0.03)", color: "#209379", fontWeight: 700, cursor: "pointer", borderRadius: "12px", width: "100%", textAlign: "center", transition: "all 150ms ease" }}
        >
          {t("+ Add Section")}
        </button>
      ) : (
        <span style={{ padding: "10px 16px", fontSize: "13px", color: "rgba(3,72,82,0.5)", fontStyle: "italic", textAlign: "center", display: "block" }}>
          {t("Save settings with Section-wise quiz enabled first")}
        </span>
      )}

      {/* ── Add Section Modal ──────────────────────────────── */}
      {showAddModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAddModal(false);
          }}
          style={{
            position: "fixed", inset: 0, zIndex: 99998,
            background: "rgba(3,72,82,0.55)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: "20px",
          }}
        >
          <form
            onSubmit={(e) => { e.preventDefault(); void submitAddSection(); }}
            style={{
              background: "#fff", borderRadius: "16px",
              padding: "28px", maxWidth: "440px", width: "100%",
              boxShadow: "0 8px 40px rgba(0,0,0,0.18)",
            }}
          >
            <p style={{ fontSize: "18px", fontWeight: 800, color: "#034852", margin: "0 0 8px" }}>
              {t("Add Section")}
            </p>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "rgba(3,72,82,0.7)", marginBottom: "6px" }}>
              {t("Section Title")}
            </label>
            <input
              autoFocus
              type="text"
              value={newSectionTitle}
              onChange={(e) => setNewSectionTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setShowAddModal(false); }}
              placeholder={t("e.g., Aptitude")}
              style={{
                width: "100%",
                padding: "12px 14px",
                borderRadius: "10px",
                border: "1.5px solid rgba(3,72,82,0.15)",
                fontSize: "15px",
                color: "#034852",
                outline: "none",
                boxSizing: "border-box",
                marginBottom: addError ? "8px" : "20px",
              }}
            />
            {addError && (
              <p style={{ fontSize: "13px", color: "#e53e3e", margin: "0 0 20px", lineHeight: 1.5 }}>
                {t(addError)}
              </p>
            )}
            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                disabled={addingSection}
                style={{
                  padding: "10px 20px",
                  borderRadius: "10px",
                  border: "none",
                  background: "rgba(3,72,82,0.08)",
                  color: "#034852",
                  fontWeight: 600,
                  fontSize: "14px",
                  cursor: addingSection ? "default" : "pointer",
                }}
              >
                {t("Cancel")}
              </button>
              <button
                type="submit"
                disabled={addingSection || !newSectionTitle.trim()}
                style={{
                  padding: "10px 20px",
                  borderRadius: "10px",
                  border: "none",
                  background: "linear-gradient(135deg,#0abe62,#209379)",
                  color: "#fff",
                  fontWeight: 700,
                  fontSize: "14px",
                  cursor: (addingSection || !newSectionTitle.trim()) ? "default" : "pointer",
                  opacity: (addingSection || !newSectionTitle.trim()) ? 0.6 : 1,
                }}
              >
                {addingSection ? t("Adding…") : t("Add Section")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ── Question Row (draggable) ───────────────────────────────────

function QuizQuestionRow({
  question, index, isLast,
  onDragStart, onDragOver, onDrop, onEdit, onRemove,
}: {
  question: Question;
  index: number;
  isLast: boolean;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <div
      draggable
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      style={{
        display: "flex", alignItems: "flex-start", gap: "12px",
        padding: "14px 8px",
        borderBottom: isLast ? "none" : "1px solid rgba(3,72,82,0.06)",
        cursor: "grab",
        flexWrap: "wrap",
      }}
    >
      {/* Index + drag handle */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "4px", flexShrink: 0, paddingTop: "2px" }}>
        <span style={{ fontSize: "10px", fontWeight: 700, color: "rgba(3,72,82,0.3)", lineHeight: 1 }}>{index + 1}</span>
        <span style={{ fontSize: "14px", color: "rgba(3,72,82,0.25)", lineHeight: 1 }}>⠿</span>
      </div>

      {/* Badge */}
      <span style={{ ...typeBadge(question.question_type), flexShrink: 0, marginTop: "2px" }}>
        {t(question.question_type)}
      </span>

      {/* Content */}
      <div style={{ flex: "1 1 200px", minWidth: 0 }}>
        <MathSnippet html={question.content_html} lines={2} style={{ fontSize: "14px", fontWeight: 600, color: "#034852", lineHeight: 1.4 }} />
        <div style={{ display: "flex", gap: "6px", marginTop: "5px", flexWrap: "wrap" }}>
          {question.programme_type && <Tag>{question.programme_type}</Tag>}
          {question.subject && <Tag>{question.subject}</Tag>}
          {question.difficulty && <Tag variant={question.difficulty}>{question.difficulty}</Tag>}
          {question.question_type === "MCQ" && <Tag>{t("{count} options", { count: question.options.length })}</Tag>}
          {question.question_type === "GROUP" && <Tag>{t("{count} sub-qs", { count: question.children.length })}</Tag>}
        </div>
      </div>

      {/* Actions */}
      <div style={{ display: "flex", gap: "6px", flexShrink: 0, marginLeft: "auto" }}>
        <button style={S.outlineBtn} onClick={onEdit}>{t("Edit")}</button>
        <button
          title={t("Removes from this quiz. Question stays in the bank.")}
          style={{ ...S.outlineBtn, borderColor: "rgba(220,38,38,0.3)", color: "#dc2626" }}
          onClick={onRemove}
        >{t("Remove")}</button>
      </div>
    </div>
  );
}

// ── Bank Picker Modal ──────────────────────────────────────────

const BANK_PICKER_LIMIT = 50;

function BankPickerModal({ quizId, sectionId, onClose, onPicked }: { quizId: string; sectionId?: string; onClose: () => void; onPicked: () => void }) {
  const t = useT();
  const [bankQs, setBankQs]             = useState<Question[]>([]);
  const [loadingBank, setLoadingBank]   = useState(true);
  const [search, setSearch]             = useState("");
  const [selected, setSelected]         = useState<Set<string>>(new Set());
  const [copying, setCopying]           = useState(false);
  const [err, setErr]                   = useState<string | null>(null);

  // Search server-side and cap the page: the whole bank is ~18 MB of HTML and
  // loading it here OOM-crashed the API and flooded /quizzes/images.
  useEffect(() => {
    let cancelled = false;
    setLoadingBank(true);
    const timer = setTimeout(() => {
      getQuestions({ search: search.trim() || undefined, limit: BANK_PICKER_LIMIT })
        .then(qs => { if (!cancelled) setBankQs(qs); })
        .catch(() => { if (!cancelled) setBankQs([]); })
        .finally(() => { if (!cancelled) setLoadingBank(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search]);


  async function handleAttach() {
    if (selected.size === 0) return;
    setCopying(true);
    setErr(null);
    try {
      for (const qId of selected) {
        if (sectionId) {
          await attachQuestionToSection(quizId, sectionId, qId);
        } else {
          await attachQuizQuestion(quizId, qId);
        }
      }
      onPicked();
    } catch (e) {
      setErr(e instanceof Error ? e.message : msg("Attach failed."));
      setCopying(false);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.25)", backdropFilter: "blur(4px)", zIndex: 50 }} />

      {/* Modal */}
      <div style={{
        position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)",
        width: "min(560px, 94vw)", maxHeight: "80vh",
        background: "#ffffff",
        border: "1px solid rgba(255,255,255,0.3)",
        borderRadius: "24px", padding: "28px",
        boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
        zIndex: 51, display: "flex", flexDirection: "column",
      }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <div>
            <p style={S.label}>{t("Add from Bank")}</p>
            <h3 style={{ ...S.heading, fontSize: "18px", margin: "4px 0 0" }}>
              {t("Select questions")} {selected.size > 0 && `(${t("{count} selected", { count: selected.size })})`}
            </h3>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: "20px", color: "rgba(3,72,82,0.4)", cursor: "pointer" }}>✕</button>
        </div>

        {/* Search */}
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t("Search by content, subject, or topic…")}
          style={{ ...S.input, marginBottom: "12px", flexShrink: 0 }}
        />

        {/* List */}
        <div style={{ flex: 1, overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px", minHeight: 0 }}>
          {loadingBank ? (
            <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading bank…")}</p>
          ) : bankQs.length === 0 ? (
            <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
              {search ? t("No questions match.") : t("Bank is empty.")}
            </p>
          ) : bankQs.map((q, i) => {
            const checked = selected.has(q.id);
            return (
              <div
                key={q.id}
                onClick={() => setSelected(s => {
                  const n = new Set(s);
                  if (checked) n.delete(q.id);
                  else n.add(q.id);
                  return n;
                })}
                style={{
                  display: "flex", gap: "12px", alignItems: "flex-start",
                  padding: "12px 16px",
                  borderBottom: i < bankQs.length - 1 ? "1px solid rgba(3,72,82,0.05)" : "none",
                  background: checked ? "rgba(10,190,98,0.07)" : "transparent",
                  borderLeft: checked ? "3px solid #0abe62" : "3px solid transparent",
                  cursor: "pointer", transition: "all 150ms ease",
                }}
              >
                <input type="checkbox" checked={checked} readOnly style={{ marginTop: "3px", accentColor: "#0abe62", flexShrink: 0 }} />
                <span style={{ ...typeBadge(q.question_type), flexShrink: 0, marginTop: "1px" }}>{t(q.question_type)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <MathSnippet html={q.content_html} lines={2} style={{ fontSize: "13px", fontWeight: 600, color: "#034852", lineHeight: 1.4 }} />
                  <div style={{ display: "flex", gap: "5px", marginTop: "4px", flexWrap: "wrap" }}>
                    {q.programme_type && <Tag>{q.programme_type}</Tag>}
                    {q.subject && <Tag>{q.subject}</Tag>}
                    {q.difficulty && <Tag variant={q.difficulty}>{q.difficulty}</Tag>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {!loadingBank && bankQs.length === BANK_PICKER_LIMIT && (
          <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: "8px 0 0" }}>
            {t("Showing {count} questions. Search to find more.", { count: BANK_PICKER_LIMIT })}
          </p>
        )}
        {err && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, margin: "10px 0 0" }}>{t(err)}</p>}

        {/* Footer */}
        <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexShrink: 0 }}>
          <button onClick={onClose} style={{ ...S.primaryBtn, flex: 1, background: "rgba(3,72,82,0.07)", color: "#034852", boxShadow: "none" }}>{t("Cancel")}</button>
          <button
            onClick={() => void handleAttach()}
            disabled={selected.size === 0 || copying}
            style={{ ...S.primaryBtn, flex: 2, opacity: selected.size === 0 || copying ? 0.5 : 1 }}
          >
            {copying ? t("Adding…") : selected.size === 0 ? t("Add Questions to Quiz") : t.n(selected.size, "Add {count} Question to Quiz", "Add {count} Questions to Quiz")}
          </button>
        </div>
      </div>
    </>
  );
}

// ── Small components ───────────────────────────────────────────

function SettingsSection({ title: heading, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section style={{ ...glassCard, display: "grid", gap: "16px" }}>
      <div>
        <h3 style={S.sectionHeader}>{heading}</h3>
        {description && <p style={{ margin: "4px 0 0", fontSize: "13px", color: "var(--color-text-muted)" }}>{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Field({ label: lbl, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "block", minWidth: 0 }}>
      <span style={{ display: "block", margin: "0 0 8px", fontSize: "13px", fontWeight: 500, color: "var(--color-text-muted)" }}>{lbl}</span>
      {children}
      {hint && <span style={{ display: "block", marginTop: "6px", fontSize: "12px", color: "var(--color-text-muted)" }}>{hint}</span>}
    </label>
  );
}

function Toggle({ value, onChange, label: lbl, description }: { value: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", paddingTop: "12px", borderTop: "1px solid var(--color-border)", cursor: "pointer" }}>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: "14px", fontWeight: 600, color: "var(--color-text)" }}>{lbl}</span>
        {description && <span style={{ display: "block", marginTop: "2px", fontSize: "13px", color: "var(--color-text-muted)" }}>{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={value} onClick={() => onChange(!value)} style={{ width: "44px", height: "24px", borderRadius: "12px", border: "none", cursor: "pointer", background: value ? "var(--teal)" : "var(--color-border-strong)", position: "relative", transition: "background 200ms ease", flexShrink: 0 }}>
        <span aria-hidden="true" style={{ position: "absolute", top: "2px", left: value ? "22px" : "2px", width: "20px", height: "20px", borderRadius: "50%", background: "#fff", transition: "left 200ms ease", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
      </button>
    </label>
  );
}

function LoadingState() {
  const t = useT();
  return (
    <div style={{ minHeight: "40vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ ...glassCard, textAlign: "center" }}>
        <p style={S.label}>{t("Loading")}</p>
        <p style={{ ...S.heading, marginTop: "12px" }}>{t("Fetching quiz…")}</p>
      </div>
    </div>
  );
}

// ── Styles ─────────────────────────────────────────────────────

const glassCard: React.CSSProperties = {
  background: "var(--color-surface)", border: "1px solid var(--color-border)",
  borderRadius: "12px", padding: "clamp(16px, 4vw, 20px)",
};

const S = {
  label: {
    fontSize: "12px", fontWeight: 500, color: "var(--color-text-muted)", margin: 0,
  } as React.CSSProperties,
  heading: {
    fontWeight: 700, color: "var(--color-text)",
  } as React.CSSProperties,
  sectionHeader: {
    fontSize: "15px", fontWeight: 600, color: "var(--color-text)", margin: 0,
  } as React.CSSProperties,
  primaryBtn: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px",
    minHeight: "44px", padding: "8px 14px", border: "1px solid var(--green)", borderRadius: "12px",
    background: "var(--green)", color: "var(--dark-teal)", fontWeight: 600,
    fontSize: "13px", cursor: "pointer", whiteSpace: "nowrap",
  } as React.CSSProperties,
  outlineBtn: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px",
    minHeight: "44px", padding: "8px 14px", border: "1px solid var(--color-border)", borderRadius: "12px",
    background: "var(--color-surface)", color: "var(--color-text)",
    fontWeight: 600, fontSize: "13px", cursor: "pointer",
  } as React.CSSProperties,
  input: {
    width: "100%", minHeight: "44px", padding: "8px 12px", background: "var(--color-surface)",
    border: "1px solid var(--color-border-strong)", borderRadius: "8px", color: "var(--color-text)",
    fontSize: "14px", boxSizing: "border-box",
  } as React.CSSProperties,
};

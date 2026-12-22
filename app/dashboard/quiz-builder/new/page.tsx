"use client";

import { ArrowLeft } from "lucide-react";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";
import { createQuiz, getProgrammes, type Programme } from "@/lib/api";

export default function NewQuizPage() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const moduleId  = params.get("module_id")  ?? "";
  const courseId  = params.get("course_id")  ?? "";

  const { has, isLoading: permLoading } = usePermissions();
  const invalidate = useInvalidate();

  const [title, setTitle]                   = useState("");
  const [duration, setDuration]             = useState("");
  const [maxAttempts, setMaxAttempts]       = useState("");
  const [passThreshold, setPassThreshold]   = useState("");
  const [shuffle, setShuffle]               = useState(false);
  const [showAnswers, setShowAnswers]       = useState(true);
  const [isSectioned, setIsSectioned]       = useState(false);
  const [sequentialSections, setSequentialSections] = useState(false);
  const [firstAttemptCounts, setFirstAttemptCounts] = useState(false);
  const [requireFullscreen, setRequireFullscreen]   = useState(false);
  const [negativeMarking, setNegativeMarking]       = useState(false);
  const [correctMarks, setCorrectMarks]             = useState("1");
  const [wrongMarks, setWrongMarks]                 = useState("0");
  const [submitting, setSubmitting]         = useState(false);
  const [error, setError]                   = useState<string | null>(null);
  // Programme ownership. A standalone quiz belongs to exactly one programme; a
  // module quiz inherits its course's, so the picker is hidden for those.
  const [programmes, setProgrammes]         = useState<Programme[]>([]);
  const [programmeId, setProgrammeId]       = useState("");

  const quizType = moduleId ? "MODULE_TEST" : "GLOBAL_TEST";

  // Only standalone quizzes need an owner chosen. One programme means no real
  // choice, so it is selected here and the control renders as a plain statement
  // rather than a dropdown of one.
  useEffect(() => {
    if (quizType !== "GLOBAL_TEST") return;
    let cancelled = false;
    void getProgrammes()
      .then((list) => {
        if (cancelled) return;
        setProgrammes(list);
        if (list.length === 1) setProgrammeId(list[0].id);
      })
      .catch(() => { /* the server still decides; a failed list must not block creation */ });
    return () => { cancelled = true; };
  }, [quizType]);
  const backHref = courseId ? `/dashboard/courses/${courseId}/builder` : "/dashboard/test-bank";
  // Bulk import builds the whole quiz from a file, so it belongs beside this
  // form rather than inside the question builder. Carrying module_id/course_id
  // through is what keeps the import scoped to this module instead of the
  // global test bank.
  // `from` rides along so the import lands the author back where they started
  // instead of on the quiz it just created.
  const bulkImportQuery = new URLSearchParams(
    Object.entries({ course_id: courseId, module_id: moduleId, from: params.get("from") ?? backHref })
      .filter(([, v]) => v) as [string, string][],
  ).toString();
  const bulkImportHref = `/dashboard/quiz-builder/bulk-import${bulkImportQuery ? `?${bulkImportQuery}` : ""}`;

  if (permLoading) return null;

  if (!has(PERM.test_bank.create)) {
    return (
      <div style={glassCard}>
        <p style={label}>{t("Access Denied")}</p>
        <p style={{ ...heading, marginTop: "12px" }}>{t("You don't have permission to create quizzes.")}</p>
      </div>
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setError(msg("Title is required.")); return; }
    setSubmitting(true);
    setError(null);
    try {
      const quiz = await createQuiz({
        title:                  title.trim(),
        quiz_type:              quizType as "MODULE_TEST" | "GLOBAL_TEST",
        module_id:              moduleId || undefined,
        // Omitted for a module quiz, which takes its course's programme.
        programme_id:           quizType === "GLOBAL_TEST" ? (programmeId || undefined) : undefined,
        duration_minutes:       duration      ? Number(duration)      : undefined,
        max_attempts:           maxAttempts   ? Number(maxAttempts)   : undefined,
        pass_threshold_percent: passThreshold ? Number(passThreshold) : undefined,
        shuffle_questions:      shuffle,
        show_answers_after:     showAnswers,
        is_sectioned:           isSectioned,
        sequential_sections:    isSectioned ? sequentialSections : false,
        first_attempt_counts:   firstAttemptCounts,
        require_fullscreen:     requireFullscreen,
        negative_marking:       negativeMarking,
        correct_marks:          correctMarks ? Number(correctMarks) : 1,
        wrong_marks:            negativeMarking ? (wrongMarks ? Number(wrongMarks) : 0) : 0,
      });
      invalidate('quizzes');
      // Redirect to the full builder with course context preserved
      const target = `/dashboard/quiz-builder/${quiz.id}${courseId ? `?course_id=${courseId}` : ""}`;
      router.replace(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Failed to create quiz."));
      setSubmitting(false);
    }
  }

  return (
    <div style={{ maxWidth: "640px" }}>
      {/* Header */}
      <div style={{ marginBottom: "28px" }}>
        <a href={backHref} style={bulkBtn}>
          <ArrowLeft size={16} aria-hidden="true" />{t("Back")}
        </a>
        <p style={{ ...label, marginTop: "16px" }}>{t(quizType === "MODULE_TEST" ? "Module quiz" : "Global quiz")}</p>
        <h1 style={{ ...heading, fontSize: "24px", margin: "4px 0 0" }}>{t("New quiz")}</h1>

        {/* The other way in: skip the form and let a markdown/PDF file define
            the whole quiz, questions included. Points at bulkImportHref — same
            destination context, built with URLSearchParams so an absent
            course/module drops out instead of becoming "undefined". */}
        <div style={uploadCallout}>
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: "14px", color: "#034852" }}>
              {t("Already have the quiz in a file?")}
            </p>
          </div>
          <Link href={bulkImportHref} style={uploadCalloutBtn}>
            {t("⬆ Upload Entire Quiz")}
          </Link>
        </div>

        {/* The third way in: start from a quiz another programme already built.
            Module quizzes are course content and travel with their course, so
            this is offered for standalone quizzes only. */}
        {quizType === "GLOBAL_TEST" && (
          <div style={uploadCallout}>
            <div>
              <p style={{ margin: 0, fontWeight: 700, fontSize: "14px", color: "#034852" }}>
                {t("Already exists in another programme?")}
              </p>
            </div>
            <Link href="/dashboard/quiz-builder/duplicate" style={uploadCalloutBtn}>
              {t("Duplicate a quiz →")}
            </Link>
          </div>
        )}
      </div>

      <form onSubmit={(e) => void handleCreate(e)}>
        <div style={{ ...glassCard, display: "flex", flexDirection: "column", gap: "18px" }}>
          <Field label={t("Quiz Title *")}>
            <input value={title} onChange={e => setTitle(e.target.value)} style={input} placeholder={t("e.g. Chapter 3 Revision Quiz")} required />
          </Field>

          {/* A quiz belongs to one programme. Module quizzes are absent from
              this branch on purpose — theirs is their course's, and offering a
              second answer here would invite the two to disagree. */}
          {quizType === "GLOBAL_TEST" && programmes.length > 1 && (
            <Field label={t("Programme *")}>
              <select value={programmeId} onChange={e => setProgrammeId(e.target.value)} style={input} required>
                <option value="">{t("Select a programme…")}</option>
                {programmes.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <p style={{ margin: "6px 0 0", fontSize: "12px", color: "rgba(3,72,82,0.55)" }}>
                {t("Only this programme will see and use the quiz. Others can duplicate it into their own.")}
              </p>
            </Field>
          )}
          {quizType === "GLOBAL_TEST" && programmes.length === 1 && (
            <Field label={t("Programme")}>
              <p style={{ margin: 0, fontSize: "14px", color: "#034852", fontWeight: 600 }}>
                {programmes[0].name}
              </p>
              <p style={{ margin: "6px 0 0", fontSize: "12px", color: "rgba(3,72,82,0.55)" }}>
                {t("Only this programme will see and use the quiz.")}
              </p>
            </Field>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
            <Field label={t("Duration (minutes, 0 = untimed)")}>
              <input type="number" min="0" value={duration} onChange={e => setDuration(e.target.value)} style={input} placeholder="0" />
            </Field>
            <Field label={t("Max Attempts (0 = unlimited)")}>
              <input type="number" min="0" value={maxAttempts} onChange={e => setMaxAttempts(e.target.value)} style={input} placeholder="0" />
            </Field>
          </div>

          <Field label={t("Pass Threshold (%)")}>
            <input type="number" min="0" max="100" value={passThreshold} onChange={e => setPassThreshold(e.target.value)} style={input} placeholder={t("e.g. 60")} />
          </Field>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <Toggle value={shuffle} onChange={setShuffle} label={t("Shuffle Questions")} description={t("Randomise question order for each attempt")} />
            <Toggle value={showAnswers} onChange={setShowAnswers} label={t("Show Answers After Submission")} description={t("Students can review correct answers after submitting")} />
            <Toggle value={isSectioned} onChange={setIsSectioned} label={t("Section-wise quiz")} description={t("Group questions into named sections (Aptitude, Logical, Math, etc.)")} />
            {isSectioned && (
              <Toggle value={sequentialSections} onChange={setSequentialSections} label={t("Sequential sections")} description={t("Students complete sections in order with their own timers; no going back.")} />
            )}
            <Toggle value={firstAttemptCounts} onChange={setFirstAttemptCounts} label={t("First attempt counts")} description={t("Subsequent retakes allowed but don't change the grade.")} />
            <Toggle value={requireFullscreen} onChange={setRequireFullscreen} label={t("Require fullscreen during attempt")} description={t("Desktop only — students on mobile blocked from starting.")} />
            <Toggle value={negativeMarking} onChange={setNegativeMarking} label={t("Negative marking")} description={t("Deduct marks for wrong answers; blanks are never penalized.")} />
            {negativeMarking && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                <Field label={t("Marks per correct answer")}>
                  <input type="text" inputMode="decimal" value={correctMarks} onChange={e => setCorrectMarks(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} style={input} placeholder="4" />
                </Field>
                <Field label={t("Penalty per wrong answer")}>
                  <input type="text" inputMode="decimal" value={wrongMarks} onChange={e => setWrongMarks(e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} style={input} placeholder="1" />
                </Field>
              </div>
            )}
          </div>

          {error && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, margin: 0 }}>{t(error)}</p>}

          <button type="submit" disabled={submitting} style={{ ...primaryBtn, opacity: submitting ? 0.6 : 1 }}>
            {submitting ? t("Creating…") : t("Create Quiz & Add Questions →")}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ label: lbl, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p style={{ margin: "0 0 6px", fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "rgba(3,72,82,0.6)" }}>{lbl}</p>
      {children}
    </div>
  );
}

function Toggle({ value, onChange, label: lbl, description }: { value: boolean; onChange: (v: boolean) => void; label: string; description: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", background: "rgba(3,72,82,0.03)", borderRadius: "12px", border: "1px solid rgba(3,72,82,0.07)" }}>
      <div>
        <p style={{ margin: 0, fontSize: "14px", fontWeight: 600, color: "#034852" }}>{lbl}</p>
        <p style={{ margin: "2px 0 0", fontSize: "12px", color: "rgba(3,72,82,0.5)" }}>{description}</p>
      </div>
      <button
        type="button"
        onClick={() => onChange(!value)}
        style={{
          width: "44px", height: "24px", borderRadius: "12px", border: "none", cursor: "pointer",
          background: value ? "#0abe62" : "rgba(3,72,82,0.15)",
          position: "relative", transition: "background 200ms ease", flexShrink: 0,
        }}
      >
        <span style={{
          position: "absolute", top: "2px",
          left: value ? "22px" : "2px",
          width: "20px", height: "20px", borderRadius: "50%",
          background: "#fff", transition: "left 200ms ease",
          boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
        }} />
      </button>
    </div>
  );
}

const glassCard: React.CSSProperties = {
  background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: "12px", padding: "clamp(16px, 4vw, 24px)",
};
const label: React.CSSProperties = {
  fontSize: "13px", fontWeight: 500, color: "var(--color-text-muted)", margin: 0,
};
const heading: React.CSSProperties = {
  fontWeight: 600, color: "var(--color-text)",
};
const uploadCallout: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", flexWrap: "wrap",
  marginTop: "16px", padding: "14px 16px", borderRadius: "12px",
  background: "#eef5f3", border: "1px solid var(--color-border)",
};
const uploadCalloutBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", minHeight: "44px", padding: "8px 14px", borderRadius: "12px", border: "1px solid var(--color-border)", background: "var(--color-surface)", color: "var(--color-text)", fontSize: "13px", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap",
};
const primaryBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", minHeight: "44px", padding: "8px 16px", border: "1px solid var(--green)", borderRadius: "12px", background: "var(--green)", color: "var(--dark-teal)", fontWeight: 600, fontSize: "14px", cursor: "pointer",
};
const bulkBtn: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", minHeight: "44px", padding: "8px 14px", borderRadius: "12px", border: "1px solid var(--color-border)", background: "var(--color-surface)", color: "var(--color-text)", fontSize: "13px", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap",
};
const input: React.CSSProperties = {
  width: "100%", minHeight: "44px", padding: "8px 12px", background: "var(--color-surface)", border: "1px solid var(--color-border-strong)", borderRadius: "8px", color: "var(--color-text)", fontSize: "14px", boxSizing: "border-box",
};

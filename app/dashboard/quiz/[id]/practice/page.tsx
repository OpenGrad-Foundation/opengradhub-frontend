"use client";

// Client-side practice retake page. Pulls the one-time practice payload from
// IndexedDB (or fetches & caches it on first run), lets the student answer at
// their own pace, autosaves progress for refresh-resume, and grades locally on
// submit. Nothing here is ever recorded server-side — practice scores are not
// authoritative.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Info, RotateCcw } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { getBackHref } from "@/lib/nav";
import { QuestionView, type AnswerMap } from "@/components/question-view";
import { ApiError, getPracticePayload, type QuizAttemptQuestion } from "@/lib/api";
import {
  clearPayload,
  clearProgress,
  getPayload,
  getProgress,
  savePayload,
  saveProgress,
  type PracticeAnswers,
  type PracticePayload,
  type PracticePayloadQuestion,
} from "@/lib/practiceStore";
import { gradePractice, type GradableQuestion, type PracticeVerdict } from "@/lib/practiceGrader";
import { MathContent } from "@/app/dashboard/_components/MathContent";
import { useT } from "@/lib/i18n";
import { msg, type Translate } from "@/lib/i18n/core";

// ── Type mapper ───────────────────────────────────────────────────────────────
// QuizAttemptQuestion (from @/lib/api) is what <QuestionView/> expects:
//   { snapshot_id, section_id?, question_type, content_html,
//     correct_answer, tolerance,
//     options: { id, option_text }[],       // ← no is_correct
//     children: { …same as parent minus children }[] }
//
// The practice payload carries `is_correct` on each option (so we can grade
// locally) plus deeper-nested `children`. The QuizAttemptQuestion `children`
// type only allows ONE level of nesting, so when we recurse we strip the
// grandchildren array on the way down (group-in-group isn't a real thing in
// the schema today, but the cast keeps us future-proof).
function toQuizQuestion(p: PracticePayloadQuestion): QuizAttemptQuestion {
  return {
    snapshot_id: p.snapshot_id,
    section_id: p.section_id,
    question_type: p.question_type,
    content_html: p.content_html,
    tolerance: p.tolerance,
    options: (p.options ?? []).map((o) => ({ id: o.id, option_text: o.option_text })),
    children: (p.children ?? []).map((c) => ({
      snapshot_id: c.snapshot_id,
      section_id: c.section_id,
      question_type: c.question_type,
      content_html: c.content_html,
      tolerance: c.tolerance,
      options: (c.options ?? []).map((o) => ({ id: o.id, option_text: o.option_text })),
    })),
  };
}

// gradePractice needs the raw is_correct flags. Build a leaf-only gradable
// view straight from the payload (parent GROUPs are never graded).
function toGradable(p: PracticePayloadQuestion): GradableQuestion {
  return {
    question_type: p.question_type,
    correct_answer: p.correct_answer,
    tolerance: p.tolerance,
    options: p.options.map((o) => ({ id: o.id, is_correct: o.is_correct })),
  };
}

// Flatten the payload tree into the leaf questions that should be graded.
function leafQuestions(qs: PracticePayloadQuestion[]): PracticePayloadQuestion[] {
  const out: PracticePayloadQuestion[] = [];
  const walk = (q: PracticePayloadQuestion) => {
    if (q.question_type === "GROUP") {
      (q.children ?? []).forEach(walk);
    } else {
      out.push(q);
    }
  };
  qs.forEach(walk);
  return out;
}

// ── Styles ────────────────────────────────────────────────────────────────────

const pageOuter: React.CSSProperties = {
  minHeight: "100vh",
  background: "var(--color-background)",
  color: "var(--color-text)",
};

const pageInner: React.CSSProperties = {
  maxWidth: "880px",
  margin: "0 auto",
  padding: "32px 20px 80px",
};

const glassCard: React.CSSProperties = {
  background: "var(--color-surface)",
  border: "1px solid var(--color-border)",
  borderRadius: "12px",
  padding: "clamp(16px, 4vw, 24px)",
};

const primaryBtn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "8px",
  minHeight: "44px",
  padding: "8px 20px",
  border: "1px solid var(--green)",
  borderRadius: "12px",
  background: "var(--green)",
  color: "var(--dark-teal)",
  fontWeight: 600,
  fontSize: "14px",
  cursor: "pointer",
};

const secondaryBtn: React.CSSProperties = {
  ...primaryBtn,
  border: "1px solid var(--color-border)",
  background: "var(--color-surface)",
  color: "var(--color-text)",
};

const eyebrow: React.CSSProperties = {
  fontSize: "13px",
  fontWeight: 500,
  color: "var(--color-text-muted)",
  margin: "0 0 6px",
};

const heading: React.CSSProperties = {
  fontSize: "24px",
  fontWeight: 700,
  color: "var(--color-text)",
  margin: 0,
};

// ── Page ──────────────────────────────────────────────────────────────────────

type PageState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "answering"; payload: PracticePayload }
  | { kind: "results"; payload: PracticePayload };

export default function PracticePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const from = useSearchParams().get("from");
  const quizId = params?.id ?? "";
  const t = useT();

  const [state, setState] = useState<PageState>({ kind: "loading" });
  const [answers, setAnswers] = useState<PracticeAnswers>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Initial load: hydrate payload + saved answers ───────────────────────
  useEffect(() => {
    if (!quizId) return;
    let cancelled = false;

    (async () => {
      try {
        // Server first, cache as fallback. Reading the cache first (as this once did)
        // meant an already-cached quiz never contacted the server again, so an archived
        // quiz stayed practisable forever — the payload store has no TTL or versioning.
        let payload: PracticePayload;
        try {
          payload = await getPracticePayload(quizId);
          await savePayload(payload);
        } catch (fetchErr) {
          // 404 = archived or deleted server-side. Evict the local copy so practice stops
          // on this device too, then surface the error rather than serving stale content.
          if (fetchErr instanceof ApiError && fetchErr.status === 404) {
            await clearPayload(quizId);
            await clearProgress(quizId);
            throw fetchErr;
          }
          // Network/server failure — fall back to the cached payload so practice still
          // works offline, which is the whole point of caching it.
          const cached = await getPayload(quizId);
          if (!cached) throw fetchErr;
          payload = cached;
        }
        if (cancelled) return;

        const saved = await getProgress(quizId);
        if (cancelled) return;

        setAnswers(saved ?? {});
        setState({ kind: "answering", payload });
      } catch (e) {
        if (cancelled) return;
        const message =
          e instanceof ApiError
            ? e.message
            : e instanceof Error
              ? e.message
              : msg("Failed to load practice.");
        setState({ kind: "error", message });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [quizId]);

  // ── Debounced autosave ──────────────────────────────────────────────────
  useEffect(() => {
    if (state.kind !== "answering") return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void saveProgress(quizId, answers);
    }, 500);
    return () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        // Flush the pending write so a fast navigation doesn't drop the last keystrokes.
        void saveProgress(quizId, answers);
      }
    };
  }, [answers, quizId, state.kind]);

  // ── Handlers ────────────────────────────────────────────────────────────
  const setAnswer = (snapshotId: string, val: string | null) => {
    setAnswers((prev) => ({ ...prev, [snapshotId]: val }));
  };

  const handleSubmit = () => {
    if (state.kind !== "answering") return;
    // Flush any pending autosave so refresh-resume on results page works too.
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    void saveProgress(quizId, answers);
    setState({ kind: "results", payload: state.payload });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handlePracticeAgain = async () => {
    if (state.kind !== "results") return;
    await clearProgress(quizId);
    setAnswers({});
    setState({ kind: "answering", payload: state.payload });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ── Render ──────────────────────────────────────────────────────────────
  if (state.kind === "loading") {
    return (
      <div style={pageOuter}>
        <div style={pageInner}>
          <div style={{ ...glassCard, textAlign: "center" }}>
            <p style={{ color: "var(--color-text-muted)", fontSize: "14px", margin: 0 }}>
              {t("Loading practice…")}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div style={pageOuter}>
        <div style={pageInner}>
          <div
            style={{
              ...glassCard,
              background: "var(--color-danger-surface)",
              border: "1px solid rgba(184,50,50,0.2)",
            }}
          >
            <h1 style={heading}>{t("Practice is not available for this quiz")}</h1>
            <p style={{ fontSize: "15px", color: "var(--color-text-muted)", margin: "12px 0 24px", lineHeight: 1.6 }}>
              {t(state.message)}
            </p>
            <Link
              href={getBackHref(from, "/dashboard/assessments")}
              style={{ ...secondaryBtn, textDecoration: "none" }}
            >
              <ArrowLeft size={16} aria-hidden="true" />{t("Back to quizzes")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={pageOuter}>
      <div style={pageInner}>
        {/* Persistent "not recorded" banner */}
        <div
          style={{
            background: "rgba(217,119,6,0.08)",
            border: "1px solid rgba(217,119,6,0.25)",
            borderRadius: "12px",
            padding: "12px 18px",
            marginBottom: "20px",
            display: "flex",
            alignItems: "center",
            gap: "10px",
          }}
        >
          <Info size={16} aria-hidden="true" style={{ color: "#92590a", flexShrink: 0 }} />
          <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#92590a" }}>
            {t("Practice run — not recorded.")}
          </p>
        </div>

        {/* Header card */}
        <div style={{ ...glassCard, marginBottom: "20px" }}>
          <p style={eyebrow}>{t("Practice mode")}</p>
          <h1 style={heading}>{state.payload.quiz_title}</h1>
          <p
            style={{
              fontSize: "14px",
              color: "var(--color-text-muted)",
              margin: "10px 0 0",
              lineHeight: 1.6,
            }}
          >
            {t("Take your time. No timer, no fullscreen. Your answers stay on this device until you submit, and even then nothing is sent to the server.")}
          </p>
        </div>

        {state.kind === "answering" ? (
          <AnsweringView
            payload={state.payload}
            answers={answers}
            setAnswer={setAnswer}
            onSubmit={handleSubmit}
            onBack={() => router.push(getBackHref(from, "/dashboard/assessments"))}
          />
        ) : (
          <ResultsView
            payload={state.payload}
            answers={answers}
            onPracticeAgain={handlePracticeAgain}
            onBack={() => router.push(getBackHref(from, "/dashboard/assessments"))}
          />
        )}
      </div>
    </div>
  );
}

// ── Answering view ────────────────────────────────────────────────────────────

function AnsweringView({
  payload,
  answers,
  setAnswer,
  onSubmit,
  onBack,
}: {
  payload: PracticePayload;
  answers: AnswerMap;
  setAnswer: (snapshotId: string, val: string | null) => void;
  onSubmit: () => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <>
      {payload.questions.map((q, i) => (
        <div key={q.snapshot_id} style={{ ...glassCard, marginBottom: "20px" }}>
          <p
            style={{
              fontSize: "13px",
              fontWeight: 500,
              color: "var(--color-text-muted)",
              margin: "0 0 14px",
            }}
          >
            {t("Question {n} of {total}", { n: i + 1, total: payload.questions.length })}
          </p>
          <QuestionView q={toQuizQuestion(q)} answers={answers} setAnswer={setAnswer} />
        </div>
      ))}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          marginTop: "32px",
          flexWrap: "wrap",
        }}
      >
        <button onClick={onBack} style={secondaryBtn}>
          <ArrowLeft size={16} aria-hidden="true" />{t("Back to quizzes")}
        </button>
        <button onClick={onSubmit} style={primaryBtn}>
          {t("Submit practice")} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

// ── Results view ──────────────────────────────────────────────────────────────

type GradedRow = {
  question: PracticePayloadQuestion;
  verdict: PracticeVerdict;
  studentAnswer: string | null;
  // The numeric index in the *leaf* list (1-based) — useful for display only.
  index: number;
};

function ResultsView({
  payload,
  answers,
  onPracticeAgain,
  onBack,
}: {
  payload: PracticePayload;
  answers: AnswerMap;
  onPracticeAgain: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const graded = useMemo<GradedRow[]>(() => {
    const leaves = leafQuestions(payload.questions);
    return leaves.map((q, i) => {
      const studentAnswer = answers[q.snapshot_id] ?? null;
      return {
        question: q,
        verdict: gradePractice(toGradable(q), studentAnswer),
        studentAnswer,
        index: i + 1,
      };
    });
  }, [payload, answers]);

  const totalAwarded = graded.reduce((s, g) => s + g.verdict.marks_awarded, 0);
  const totalMax = graded.reduce((s, g) => s + g.verdict.max_marks, 0);
  const pct = totalMax > 0 ? Math.round((totalAwarded / totalMax) * 100) : 0;
  const needsSelfCheck = graded.some((g) => g.verdict.is_correct === null);

  return (
    <>
      {/* Score summary */}
      <div style={{ ...glassCard, marginBottom: "20px", textAlign: "center" }}>
        <p style={eyebrow}>{t("Practice result")}</p>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "center",
            gap: "10px",
            margin: "8px 0 4px",
          }}
        >
          <span style={{ fontSize: "56px", fontWeight: 700, color: "var(--color-text)", lineHeight: 1 }}>
            {pct}%
          </span>
          <span style={{ fontSize: "16px", fontWeight: 700, color: "var(--color-text-muted)" }}>
            {t("{awarded} / {max} marks", { awarded: totalAwarded, max: totalMax })}
          </span>
        </div>
        {needsSelfCheck && (
          <p style={{ fontSize: "13px", color: "var(--color-text-muted)", margin: "10px 0 0" }}>
            {t("Short-answer questions are marked \u201cself-check\u201d \u2014 review the explanation below and judge for yourself.")}
          </p>
        )}
      </div>

      {/* Question-by-question feedback */}
      {payload.questions.map((q, i) => (
        <ResultQuestionCard
          key={q.snapshot_id}
          question={q}
          parentIndex={i + 1}
          totalParents={payload.questions.length}
          answers={answers}
        />
      ))}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          marginTop: "32px",
          flexWrap: "wrap",
        }}
      >
        <button onClick={onBack} style={secondaryBtn}>
          <ArrowLeft size={16} aria-hidden="true" />{t("Back to quizzes")}
        </button>
        <button onClick={onPracticeAgain} style={primaryBtn}>
          <RotateCcw size={16} aria-hidden="true" />{t("Practice again")}
        </button>
      </div>
    </>
  );
}

function ResultQuestionCard({
  question,
  parentIndex,
  totalParents,
  answers,
}: {
  question: PracticePayloadQuestion;
  parentIndex: number;
  totalParents: number;
  answers: AnswerMap;
}) {
  const t = useT();
  const isGroup = question.question_type === "GROUP";

  return (
    <div style={{ ...glassCard, marginBottom: "20px" }}>
      <p
        style={{
          fontSize: "13px",
          fontWeight: 500,
          color: "var(--color-text-muted)",
          margin: "0 0 14px",
        }}
      >
        {t("Question {n} of {total}", { n: parentIndex, total: totalParents })}
      </p>

      <MathContent
        html={question.content_html}
        style={{ fontSize: "16px", fontWeight: 600, lineHeight: 1.6, marginBottom: "16px" }}
      />

      {isGroup ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {question.children.map((child, ci) => (
            <div
              key={child.snapshot_id}
              style={{ paddingLeft: "20px", borderLeft: "3px solid var(--color-border)" }}
            >
              <p
                style={{
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "var(--color-text-muted)",
                  margin: "0 0 8px",
                }}
              >
                {t("Part {n}", { n: ci + 1 })}
              </p>
              <LeafResult question={child} answers={answers} />
            </div>
          ))}
        </div>
      ) : (
        <LeafResult question={question} answers={answers} />
      )}
    </div>
  );
}

function LeafResult({
  question,
  answers,
}: {
  question: PracticePayloadQuestion;
  answers: AnswerMap;
}) {
  const t = useT();
  const studentAnswer = answers[question.snapshot_id] ?? null;
  const verdict = gradePractice(toGradable(question), studentAnswer);

  // ── Verdict pill ──
  let pillBg = "var(--color-surface-sunken)";
  let pillFg = "var(--color-text)";
  let pillLabel = t("Self-check");
  if (verdict.is_correct === true) {
    pillBg = "rgba(10,190,98,0.12)";
    pillFg = "#08784a";
    pillLabel = t("verdict::Correct");
  } else if (verdict.is_correct === false) {
    pillBg = "rgba(184,50,50,0.1)";
    pillFg = "#b83232";
    pillLabel = t("Incorrect");
  }

  // ── Student answer display ──
  const studentAnswerText = formatStudentAnswer(question, studentAnswer);
  const correctAnswerText = formatCorrectAnswer(question, t);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px", flexWrap: "wrap" }}>
        <span
          style={{
            display: "inline-block",
            borderRadius: "6px",
            padding: "3px 8px",
            fontSize: "12px",
            fontWeight: 600,
            background: pillBg,
            color: pillFg,
          }}
        >
          {pillLabel}
        </span>
        <span style={{ fontSize: "12px", color: "var(--color-text-muted)", fontWeight: 600 }}>
          {t("{awarded} / {max} marks", { awarded: verdict.marks_awarded, max: verdict.max_marks })}
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr",
          gap: "8px",
          marginBottom: "12px",
          background: "var(--color-surface-sunken)",
          borderRadius: "8px",
          padding: "12px 16px",
        }}
      >
        <p style={{ margin: 0, fontSize: "13px", color: "var(--color-text-muted)" }}>
          <strong style={{ fontWeight: 700, color: "var(--color-text)" }}>{t("Your answer:")}</strong>{" "}
          <span style={{ color: studentAnswer ? "var(--color-text)" : "var(--color-text-muted)" }}>
            {studentAnswer ? <MathContent inline html={studentAnswerText} /> : t("(no answer)")}
          </span>
        </p>
        {correctAnswerText !== null && (
          <p style={{ margin: 0, fontSize: "13px", color: "var(--color-text-muted)" }}>
            <strong style={{ fontWeight: 700, color: "var(--color-text)" }}>{t("Correct answer:")}</strong>{" "}
            <span style={{ color: "#08784a", fontWeight: 600 }}>
              <MathContent inline html={correctAnswerText} />
            </span>
          </p>
        )}
      </div>

      {question.explanation_html && (
        <div
          style={{
            background: "var(--color-surface-sunken)",
            border: "1px solid var(--color-border)",
            borderRadius: "8px",
            padding: "14px 16px",
          }}
        >
          <p
            style={{
              margin: "0 0 6px",
              fontSize: "13px",
              fontWeight: 500,
              color: "var(--color-text-muted)",
            }}
          >
            {t("Explanation")}
          </p>
          <MathContent
            html={question.explanation_html}
            style={{ fontSize: "14px", lineHeight: 1.6, color: "var(--color-text)" }}
          />
        </div>
      )}
    </div>
  );
}

// ── Display helpers ───────────────────────────────────────────────────────────

function formatStudentAnswer(q: PracticePayloadQuestion, ans: string | null): string {
  if (!ans) return "";
  if (q.question_type === "MCQ") {
    const match = q.options.find((o) => o.id === ans);
    return match ? match.option_text : ans;
  }
  return ans;
}

function formatCorrectAnswer(q: PracticePayloadQuestion, t: Translate): string | null {
  if (q.question_type === "MCQ") {
    const match = q.options.find((o) => o.is_correct);
    return match ? match.option_text : null;
  }
  if (q.question_type === "NUMERICAL") {
    if (!q.correct_answer) return null;
    return q.tolerance && q.tolerance > 0
      ? `${q.correct_answer} (±${q.tolerance})`
      : q.correct_answer;
  }
  if (q.question_type === "ESSAY") {
    return t("Subject to manual evaluation based on grading criteria.");
  }
  // FILL / SHORT_ANSWER — no single canonical answer; explanation does the work.
  return null;
}

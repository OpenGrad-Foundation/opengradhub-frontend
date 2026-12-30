"use client";

import { useState } from "react";
import { X } from "lucide-react";
import {
  createQuestion,
  updateQuestion,
  addQuizQuestion,
  type Question,
  type EvaluationCriterion,
  type CreateChildPayload,
  type CreateQuestionPayload,
  type QuizAttemptQuestion,
  type AttemptReviewQuestion,
  uploadQuestionImage,
} from "@/lib/api";
import { RichTextEditor } from "@/components/rich-text-editor";
import { MathTextEditor } from "./MathTextEditor";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { QuestionView, type AnswerMap } from "@/components/question-view";
import { PassageCard, QuestionReviewCard } from "@/components/question-review-card";
import { QuestionReportsPanel } from "./QuestionReportsPanel";
import { PROGRAMME_KINDS } from "@/lib/programme-kinds";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

// ── Shared constants ───────────────────────────────────────────

export const QUESTION_TYPES = [
  { value: "MCQ",       label: msg("Multiple Choice (MCQ)") },
  { value: "FILL",      label: msg("Fill in the Blank") },
  { value: "NUMERICAL", label: msg("Numerical") },
  { value: "GROUP",     label: msg("Group Question") },
  { value: "ESSAY",     label: msg("Essay (Manual Grading)") },
] as const;

// Shared source of truth (mirrored to the backend); re-exported so existing
// imports from this file keep working.
import { QUESTION_DIFFICULTIES } from "@/lib/question-difficulties";
export const DIFFICULTIES = QUESTION_DIFFICULTIES;
/** Display text for the difficulty API values; show with t(DIFFICULTY_LABELS[d] ?? d). */
export const DIFFICULTY_LABELS: Record<string, string> = {
  EASY: msg("EASY"),
  MEDIUM: msg("MEDIUM"),
  HARD: msg("HARD"),
};

export type QType = "MCQ" | "FILL" | "NUMERICAL" | "GROUP" | "ESSAY";

export type DraftOption = { _key: number; option_text: string; is_correct: boolean };
export type DraftEvaluationCriterion = { _key: number; criteria: string; percentage: string };
export type DraftChild = Omit<CreateChildPayload, "options"> & { id?: string; _key: number; options: DraftOption[] };

// Monotonically increasing key generator — stable across re-renders unlike nextKey().
let _nextKey = 1;
function nextKey(): number { return _nextKey++; }

// ── Factories ──────────────────────────────────────────────────

export function emptyOption(): DraftOption {
  return { option_text: "", is_correct: false, _key: nextKey() };
}

export function emptyChild(): DraftChild {
  return {
    _key: nextKey(),
    question_type: "MCQ",
    content_html: "",
    options: [emptyOption(), emptyOption(), emptyOption(), emptyOption()],
  };
}

// ── Shared small components ────────────────────────────────────

export function stripHtml(html: string): string {
  // Keeping stripHtml just in case it's needed for fallback, but removing its usage from initial state
  return html.replace(/<[^>]*>/g, "").trim();
}

export function typeBadge(type: string): React.CSSProperties {
  const map: Record<string, { bg: string; color: string }> = {
    MCQ:       { bg: "rgba(32,147,121,0.12)", color: "#209379" },
    FILL:      { bg: "rgba(10,190,98,0.12)",  color: "#0abe62" },
    NUMERICAL: { bg: "rgba(255,222,0,0.2)",   color: "#956f00" },
    GROUP:     { bg: "rgba(3,72,82,0.1)",     color: "#034852" },
    ESSAY:     { bg: "rgba(147,32,121,0.12)", color: "#932079" },
  };
  const { bg, color } = map[type] ?? { bg: "rgba(0,0,0,0.06)", color: "#444" };
  return {
    display: "inline-block", padding: "3px 9px", borderRadius: "100px",
    fontSize: "10px", fontWeight: 700, letterSpacing: "0.08em", background: bg, color,
  };
}

export function Tag({ children, variant }: { children: React.ReactNode; variant?: string }) {
  const bg =
    variant === "EASY"   ? "rgba(10,190,98,0.1)"  :
    variant === "HARD"   ? "rgba(220,38,38,0.1)"  :
    variant === "MEDIUM" ? "rgba(255,222,0,0.2)"  :
    "rgba(3,72,82,0.07)";
  const color =
    variant === "EASY"   ? "#0abe62"           :
    variant === "HARD"   ? "#dc2626"           :
    variant === "MEDIUM" ? "#956f00"           :
    "rgba(3,72,82,0.6)";
  return (
    <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: "100px", fontSize: "10px", fontWeight: 600, letterSpacing: "0.04em", background: bg, color }}>
      {children}
    </span>
  );
}

export function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 500, color: "var(--color-text-muted)" }}>{label}</p>
      {children}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────

/**
 * QuestionSlideOver
 *
 * Used by both /test-bank and /quiz-builder.
 * - When `quizId` is provided: new questions go to the quiz via POST /quizzes/:id/questions.
 * - When `quizId` is absent: new questions go to the bank via POST /questions.
 * - Edit mode always uses PATCH /questions/:id regardless of context.
 */
export function QuestionSlideOver({
  initial,
  createdBy,
  quizId,
  onClose,
  onSaved,
  onCreated,
}: {
  initial: Question | null;
  createdBy: string;
  quizId?: string;
  onClose: () => void;
  onSaved: () => void;
  /** Called after a brand-new question is created in the bank (quizId absent). Receives the created Question. */
  onCreated?: (q: Question) => Promise<void>;
}) {
  const isEdit = !!initial;
  const inQuiz = !!quizId;
  const invalidate = useInvalidate();
  const t = useT();

  const [qType, setQType] = useState<QType>((initial?.question_type as QType) ?? "MCQ");
  const [content, setContent] = useState(initial ? initial.content_html : "");
  const [progType, setProgType] = useState(initial?.programme_type ?? "");
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [difficulty, setDifficulty] = useState(initial?.difficulty ?? "");
  const [explanationVideoUrl, setExplanationVideoUrl] = useState(initial?.explanation_video_url ?? "");
  const [marks, setMarks] = useState(initial?.marks?.toString() ?? "");
  const [negativeMarks, setNegativeMarks] = useState(initial?.negative_marks?.toString() ?? "");
  const [answerTime, setAnswerTime] = useState(initial?.answer_time_minutes?.toString() ?? "");
  const [instruction, setInstruction] = useState(initial?.instruction_html ?? "");
  const [tag, setTag] = useState(initial?.tag ?? "");
  const [solution, setSolution] = useState(initial?.solution ?? "");
  const [imageUrl, setImageUrl] = useState(initial?.image_url ?? "");
  const [evaluationCriteria, setEvaluationCriteria] = useState<DraftEvaluationCriterion[]>(() => {
    try {
      const raw = initial?.evaluation_criteria_json;
      const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : (raw ?? []);
      if (Array.isArray(parsed)) {
        return (parsed as EvaluationCriterion[]).map((c) => ({ _key: nextKey(), criteria: c.criteria || "", percentage: c.percentage?.toString() || "" }));
      }
    } catch {
      console.warn("Failed to parse evaluation_criteria_json:", initial?.evaluation_criteria_json);
    }
    return [];
  });

  const [options, setOptions] = useState<DraftOption[]>(() => {
    if (initial?.question_type === "MCQ" && initial.options.length > 0) {
      return initial.options.map(o => ({ ...o, _key: nextKey() }));
    }
    return [emptyOption(), emptyOption(), emptyOption(), emptyOption()];
  });

  const [correctAnswer, setCorrectAnswer] = useState(initial?.correct_answer ?? "");
  const [tolerance, setTolerance] = useState(initial?.tolerance?.toString() ?? "");

  const [children, setChildren] = useState<DraftChild[]>(
    () => initial?.question_type === "GROUP"
      ? initial.children.map(c => ({
          id: c.id,
          _key: nextKey(),
          question_type: c.question_type as "MCQ" | "FILL" | "NUMERICAL",
          content_html: c.content_html || "",
          instruction_html: c.instruction_html ?? undefined,
          correct_answer: c.correct_answer ?? "",
          tolerance: c.tolerance ?? undefined,
          marks: c.marks ?? undefined,
          negative_marks: c.negative_marks ?? undefined,
          subject: c.subject ?? undefined,
          topic: c.topic ?? undefined,
          difficulty: c.difficulty ?? undefined,
          tag: c.tag ?? undefined,
          image_url: c.image_url ?? undefined,
          explanation_video_url: c.explanation_video_url ?? undefined,
          solution: c.solution ?? undefined,
          options: c.question_type === "MCQ"
            ? c.options.map(o => ({ ...o, _key: nextKey() }))
            : [emptyOption(), emptyOption(), emptyOption(), emptyOption()],
        }))
      : [],
  );

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  function handleTypeChange(type: QType) {
    setQType(type);
    setCorrectAnswer("");
    setTolerance("");
    if (type === "MCQ") setOptions([emptyOption(), emptyOption(), emptyOption(), emptyOption()]);
    if (type === "GROUP") setChildren([emptyChild()]);
  }

  // ── Option helpers ─────────────────────────────────────────────

  const setOptionText = (key: number, text: string) =>
    setOptions(p => p.map(o => o._key === key ? { ...o, option_text: text } : o));
  const setOptionCorrect = (key: number) =>
    setOptions(p => p.map(o => ({ ...o, is_correct: o._key === key })));
  const addOption = () => setOptions(p => [...p, emptyOption()]);
  const removeOption = (key: number) => setOptions(p => p.filter(o => o._key !== key));

  // ── Evaluation Criteria helpers ────────────────────────────────
  const addEvalCriterion = () => setEvaluationCriteria(p => [...p, { _key: nextKey(), criteria: "", percentage: "" }]);
  const removeEvalCriterion = (key: number) => setEvaluationCriteria(p => p.filter(c => c._key !== key));
  const updateEvalCriterion = (key: number, field: "criteria" | "percentage", value: string) => 
    setEvaluationCriteria(p => p.map(c => c._key === key ? { ...c, [field]: value } : c));

  // ── Child helpers ──────────────────────────────────────────────

  const setChildType = (key: number, type: "MCQ" | "FILL" | "NUMERICAL") =>
    setChildren(p => p.map(c => c._key === key
      ? { ...c, question_type: type, options: type === "MCQ" ? [emptyOption(), emptyOption(), emptyOption(), emptyOption()] : c.options }
      : c));
  const setChildContent = (key: number, text: string) =>
    setChildren(p => p.map(c => c._key === key ? { ...c, content_html: text } : c));
  const setChildAnswer = (key: number, text: string) =>
    setChildren(p => p.map(c => c._key === key ? { ...c, correct_answer: text } : c));
  const setChildMarks = (key: number, val: string) =>
    setChildren(p => p.map(c => c._key === key ? { ...c, marks: val ? Number(val) : undefined } : c));
  const setChildNegativeMarks = (key: number, val: string) =>
    setChildren(p => p.map(c => c._key === key ? { ...c, negative_marks: val ? Number(val) : undefined } : c));
  const setChildField = (key: number, field: keyof DraftChild, val: string) =>
    setChildren(p => p.map(c => c._key === key ? { ...c, [field]: val || undefined } : c));
  const setChildOptText = (ck: number, ok: number, text: string) =>
    setChildren(p => p.map(c => c._key === ck
      ? { ...c, options: c.options.map(o => o._key === ok ? { ...o, option_text: text } : o) }
      : c));
  const setChildOptCorrect = (ck: number, ok: number) =>
    setChildren(p => p.map(c => c._key === ck
      ? { ...c, options: c.options.map(o => ({ ...o, is_correct: o._key === ok })) }
      : c));
  const addChildOpt = (ck: number) =>
    setChildren(p => p.map(c => c._key === ck ? { ...c, options: [...c.options, emptyOption()] } : c));
  const removeChildOpt = (ck: number, ok: number) =>
    setChildren(p => p.map(c => c._key === ck ? { ...c, options: c.options.filter(o => o._key !== ok) } : c));
  const addChild = () => setChildren(p => [...p, emptyChild()]);
  const removeChild = (key: number) => setChildren(p => p.filter(c => c._key !== key));

  // ── Image Upload ────────────────────────────────────────────────

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>, setter: (url: string) => void) {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingImage(true);
    setFormError(null);
    try {
      const res = await uploadQuestionImage(file);
      // The backend returns { key: string }. We use this key directly, which gets presigned by /quizzes/images
      setter(res.key);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : msg("Failed to upload image."));
    } finally {
      setIsUploadingImage(false);
      e.target.value = ""; // Reset input
    }
  }

  // ── Submit ─────────────────────────────────────────────────────

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!content.trim()) { setFormError(msg("Question content is required.")); return; }
    if (qType === "MCQ") {
      const filledOptions = options.filter(o => o.option_text.trim());
      if (filledOptions.length < 2) { setFormError(msg("Provide at least 2 options.")); return; }
      if (!filledOptions.some(o => o.is_correct)) { setFormError(msg("Mark at least one filled-in option as correct.")); return; }
    }
    if ((qType === "FILL" || qType === "NUMERICAL") && !correctAnswer.trim()) {
      setFormError(msg("Correct answer is required.")); return;
    }
    if (qType === "GROUP" && children.length === 0) { setFormError(msg("Add at least one child question.")); return; }
    if (qType === "GROUP") {
      for (const [ci, c] of children.entries()) {
        if (c.question_type !== "MCQ") continue;
        const filled = c.options.filter(o => o.option_text.trim());
        if (filled.length < 2) { setFormError(t("Sub-question {n}: provide at least 2 options.", { n: ci + 1 })); return; }
        if (!filled.some(o => o.is_correct)) { setFormError(t("Sub-question {n}: mark a filled-in option as correct.", { n: ci + 1 })); return; }
      }
    }

    setSubmitting(true);
    try {
      const base = {
        content_html: content.trim(),
        programme_type: progType || undefined,
        subject: subject || undefined,
        topic: topic || undefined,
        difficulty: difficulty || undefined,
        explanation_video_url: explanationVideoUrl.trim() || undefined,
        marks: marks ? Number(marks) : undefined,
        negative_marks: negativeMarks ? Number(negativeMarks) : undefined,
        answer_time_minutes: answerTime ? Number(answerTime) : undefined,
        instruction_html: instruction.trim() || undefined,
        tag: tag.trim() || undefined,
        solution: solution.trim() || undefined,
        image_url: imageUrl.trim() || undefined,
        evaluation_criteria_json: evaluationCriteria.length > 0
          ? evaluationCriteria.filter(c => c.criteria.trim()).map(c => ({ criteria: c.criteria.trim(), percentage: c.percentage ? Number(c.percentage) : 0 }))
          : undefined,
      };

      if (isEdit) {
        const patch: Parameters<typeof updateQuestion>[1] = { ...base };
        if (qType === "MCQ") {
          patch.options = options.filter(o => o.option_text.trim()).map(({ option_text, is_correct }) => ({ option_text, is_correct }));
        }
        if (qType === "FILL" || qType === "NUMERICAL") {
          patch.correct_answer = correctAnswer;
          patch.tolerance = qType === "NUMERICAL" && tolerance ? Number(tolerance) : null;
        }
        if (qType === "GROUP") {
          patch.children = children.map(c => {
            const child: CreateChildPayload = {
              id: c.id,
              question_type: c.question_type,
              content_html: c.content_html,
              correct_answer: c.correct_answer || undefined,
              marks: c.marks,
              negative_marks: c.negative_marks,
              subject: c.subject,
              topic: c.topic,
              difficulty: c.difficulty,
              tag: c.tag,
              image_url: c.image_url,
              explanation_video_url: c.explanation_video_url,
              solution: c.solution
            };
            if (c.question_type === "MCQ") {
              child.options = c.options.filter(o => o.option_text.trim()).map(({ option_text, is_correct }) => ({ option_text, is_correct }));
            }
            return child;
          });
        }
        await updateQuestion(initial!.id, patch);
        invalidate('quizzes');
      } else {
        const payload: CreateQuestionPayload = { question_type: qType, created_by: createdBy || undefined, ...base };
        if (qType === "MCQ") {
          payload.options = options.filter(o => o.option_text.trim()).map(({ option_text, is_correct }) => ({ option_text, is_correct }));
        }
        if (qType === "FILL" || qType === "NUMERICAL") {
          payload.correct_answer = correctAnswer;
          if (qType === "NUMERICAL" && tolerance) payload.tolerance = Number(tolerance);
        }
        if (qType === "GROUP") {
          payload.children = children.map(c => {
            const child: CreateChildPayload = { 
              question_type: c.question_type, 
              content_html: c.content_html, 
              correct_answer: c.correct_answer || undefined,
              marks: c.marks,
              negative_marks: c.negative_marks,
              subject: c.subject,
              topic: c.topic,
              difficulty: c.difficulty,
              tag: c.tag,
              image_url: c.image_url,
              explanation_video_url: c.explanation_video_url,
              solution: c.solution
            };
            if (c.question_type === "MCQ") {
              child.options = c.options.filter(o => o.option_text.trim()).map(({ option_text, is_correct }) => ({ option_text, is_correct }));
            }
            return child;
          });
        }
        // Route to quiz or bank depending on context
        if (inQuiz && quizId) {
          await addQuizQuestion(quizId, payload);
          invalidate('quizzes');
        } else {
          const created = await createQuestion(payload);
          invalidate('quizzes');
          if (onCreated) await onCreated(created);
        }
      }
      onSaved();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : msg("Save failed."));
    } finally {
      setSubmitting(false);
    }
  }

  const [previewAnswers, setPreviewAnswers] = useState<AnswerMap>({});
  const [previewMode, setPreviewMode] = useState<"TAKING" | "REVIEW">("TAKING");

  const mockQ: QuizAttemptQuestion = {
    snapshot_id: "preview",
    section_id: null,
    question_type: qType,
    content_html: content || `<p style='color: #aaa'>${t("Question content...")}</p>`,
    instruction_html: instruction || null,
    tolerance: qType === "NUMERICAL" && tolerance ? Number(tolerance) : null,
    image_url: imageUrl || null,
    options: options.filter(o => o.option_text.trim()).map(o => ({ id: String(o._key), option_text: o.option_text })),
    children: children.map(c => ({
      snapshot_id: String(c._key),
      section_id: null,
      question_type: c.question_type,
      content_html: c.content_html || `<p style='color: #aaa'>${t("Sub-question content...")}</p>`,
      instruction_html: c.instruction_html ?? null,
      tolerance: c.tolerance ?? null,
      image_url: c.image_url ?? null,
      options: c.options.filter(o => o.option_text.trim()).map(o => ({ id: String(o._key), option_text: o.option_text })),
      children: [],
    })),
  };

  const panelTitle = isEdit ? t("Update question") : inQuiz ? t("Add to quiz") : t("Add to bank");

  return (
    <>
      <style>{`
        @media (max-width: 1024px) {
          .live-preview-panel { display: none !important; }
        }
      `}</style>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.18)", backdropFilter: "blur(3px)", zIndex: 40 }} />
      
      <div className="live-preview-panel" style={{
        position: "fixed", top: 0, left: 0, bottom: 0, right: "600px",
        zIndex: 41, display: "flex", alignItems: "center", justifyContent: "center",
        padding: "40px", overflowY: "auto", pointerEvents: "none"
      }}>
        <div style={{
          width: "100%", maxWidth: "800px", background: "#fff",
          borderRadius: "12px", padding: "24px", border: "1px solid var(--color-border)", boxShadow: "0 8px 32px rgba(3,72,82,0.12)",
          pointerEvents: "auto", maxHeight: "100%", overflowY: "auto"
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <p style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-muted)", margin: 0 }}>{t("Live preview")}</p>
            
            <div role="group" aria-label={t("Preview mode")} style={{ display: "flex", gap: "4px", border: "1px solid var(--color-border)", borderRadius: "12px", padding: "4px" }}>
              <button
                type="button"
                onClick={() => setPreviewMode("TAKING")}
                aria-pressed={previewMode === "TAKING"}
                style={{
                  ...S.ghost, minHeight: "36px", padding: "6px 14px", borderRadius: "8px", color: previewMode === "TAKING" ? "var(--dark-teal)" : "var(--color-text-muted)",
                  background: previewMode === "TAKING" ? "var(--color-success-surface)" : "transparent"
                }}
              >
                {t("Taking")}
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode("REVIEW")}
                aria-pressed={previewMode === "REVIEW"}
                style={{
                  ...S.ghost, minHeight: "36px", padding: "6px 14px", borderRadius: "8px", color: previewMode === "REVIEW" ? "var(--dark-teal)" : "var(--color-text-muted)",
                  background: previewMode === "REVIEW" ? "var(--color-success-surface)" : "transparent"
                }}
              >
                {t("Review")}
              </button>
            </div>
          </div>
          
          {previewMode === "TAKING" ? (
            <QuestionView q={mockQ} answers={previewAnswers} setAnswer={(sid, val) => setPreviewAnswers(p => ({ ...p, [sid]: val }))} />
          ) : (
            qType === "GROUP" ? (
              <div>
                <PassageCard html={content || `<p style='color: #aaa'>${t("Question content...")}</p>`} imageUrl={imageUrl || null} instructionHtml={instruction || null} />
                {children.map((child, i) => {
                  const studentAns = previewAnswers[String(child._key)] ?? null;
                  let isCorrect: boolean | null = null;
                  if (child.question_type === "MCQ") {
                    isCorrect = studentAns ? (child.options.find(o => String(o._key) === studentAns)?.is_correct ?? false) : false;
                  } else if (child.question_type === "NUMERICAL" || child.question_type === "FILL") {
                    isCorrect = studentAns?.trim().toLowerCase() === child.correct_answer?.trim().toLowerCase();
                  }
                  
                  const rq: AttemptReviewQuestion = {
                    snapshot_id: String(child._key),
                    section_id: null,
                    question_type: child.question_type,
                    content_html: child.content_html || `<p style='color: #aaa'>${t("Sub-question content...")}</p>`,
                    instruction_html: child.instruction_html ?? null,
                    image_url: child.image_url ?? null,
                    parent_snapshot_id: "preview",
                    parent_content_html: content,
                    parent_instruction_html: instruction || null,
                    parent_image_url: imageUrl,
                    student_answer: studentAns,
                    correct_answer: child.correct_answer || null,
                    is_correct: isCorrect,
                    marks_awarded: isCorrect ? (Number(child.marks) || 1) : 0,
                    time_taken_seconds: 45,
                    explanation_video_url: child.explanation_video_url ?? null,
                    options: child.options.filter(o => o.option_text.trim()).map(o => ({ id: String(o._key), option_text: o.option_text, is_correct: !!o.is_correct })),
                    avg_time_seconds: 60,
                    batch_correct_count: 75,
                    batch_total_count: 100,
                    solution_html: child.solution ?? null,
                  };
                  return <QuestionReviewCard key={child._key} q={rq} idx={i + 1} revealed={true} />;
                })}
              </div>
            ) : (
              (() => {
                const studentAns = previewAnswers["preview"] ?? null;
                let isCorrect: boolean | null = null;
                if (qType === "MCQ") {
                  isCorrect = studentAns ? (options.find(o => String(o._key) === studentAns)?.is_correct ?? false) : false;
                } else if (qType === "NUMERICAL" || qType === "FILL") {
                  isCorrect = studentAns?.trim().toLowerCase() === correctAnswer?.trim().toLowerCase();
                }
                const rq: AttemptReviewQuestion = {
                  snapshot_id: "preview",
                  section_id: null,
                  question_type: qType,
                  content_html: content || `<p style='color: #aaa'>${t("Question content...")}</p>`,
                  instruction_html: instruction || null,
                  image_url: imageUrl || null,
                  parent_snapshot_id: null,
                  parent_content_html: null,
                  parent_instruction_html: null,
                  parent_image_url: null,
                  student_answer: studentAns,
                  correct_answer: correctAnswer || null,
                  is_correct: isCorrect,
                  marks_awarded: isCorrect ? (Number(marks) || 1) : 0,
                  time_taken_seconds: 45,
                  explanation_video_url: explanationVideoUrl || null,
                  options: options.filter(o => o.option_text.trim()).map(o => ({ id: String(o._key), option_text: o.option_text, is_correct: !!o.is_correct })),
                  avg_time_seconds: 60,
                  batch_correct_count: 75,
                  batch_total_count: 100,
                  solution_html: solution || null,
                };
                return <QuestionReviewCard q={rq} idx={1} revealed={true} />;
              })()
            )
          )}
        </div>
      </div>

      <div style={{
        position: "fixed", top: 0, right: 0, bottom: 0, width: "min(600px, 100vw)",
        background: "#ffffff",
        borderLeft: "1px solid var(--color-border)",
        boxShadow: "-8px 0 24px rgba(3,72,82,0.10)",
        zIndex: 41, overflowY: "auto", display: "flex", flexDirection: "column",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", padding: "20px 24px", borderBottom: "1px solid var(--color-border)" }}>
          <div>
            <p style={S.label}>{isEdit ? t("Edit Question") : t("New Question")}</p>
            <h2 style={{ ...S.heading, fontSize: "20px", margin: "4px 0 0" }}>{panelTitle}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label={t("Close")} style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "44px", height: "44px", flexShrink: 0, border: "none", borderRadius: "12px", background: "none", color: "var(--color-text-muted)", cursor: "pointer" }}><X size={20} aria-hidden="true" /></button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} style={{ flex: 1, padding: "20px 24px 0", display: "flex", flexDirection: "column", gap: "18px" }}>

          {/* Type selector */}
          <FieldGroup label={t("Question Type *")}>
            <select value={qType} onChange={e => handleTypeChange(e.target.value as QType)} disabled={isEdit} style={{ ...S.input, opacity: isEdit ? 0.6 : 1 }}>
              {QUESTION_TYPES.map(qt => <option key={qt.value} value={qt.value}>{t(qt.label)}</option>)}
            </select>
            {isEdit && <p style={{ fontSize: "11px", color: "rgba(3,72,82,0.45)", margin: "4px 0 0" }}>{t("Type cannot be changed after creation.")}</p>}
          </FieldGroup>

          {/* Content */}
          <FieldGroup label={t("Content *")}>
            <RichTextEditor
              value={content}
              onChange={setContent}
              minHeight={150}
              placeholder={t("Enter question text...")}
            />
          </FieldGroup>

          {/* Tags */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <FieldGroup label={t("Programme Type")}>
              <select value={progType} onChange={e => setProgType(e.target.value)} style={S.input}>
                <option value="">{t("None")}</option>
                {PROGRAMME_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>{t(k.label)}</option>
                ))}
              </select>
            </FieldGroup>
            <FieldGroup label={t("Difficulty")}>
              <select value={difficulty} onChange={e => setDifficulty(e.target.value)} style={S.input}>
                <option value="">{t("None")}</option>
                {DIFFICULTIES.map(d => <option key={d} value={d}>{t(DIFFICULTY_LABELS[d])}</option>)}
              </select>
            </FieldGroup>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <FieldGroup label={t("Subject")}><input value={subject} onChange={e => setSubject(e.target.value)} style={S.input} placeholder={t("e.g. Mathematics")} /></FieldGroup>
            <FieldGroup label={t("Topic")}><input value={topic} onChange={e => setTopic(e.target.value)} style={S.input} placeholder={t("e.g. Arithmetic")} /></FieldGroup>
          </div>
          <FieldGroup label={t("Explanation Video URL (optional)")}>
            <input
              value={explanationVideoUrl}
              onChange={e => setExplanationVideoUrl(e.target.value)}
              style={S.input}
              placeholder={t("YouTube URL shown after quiz submission")}
              type="url"
            />
          </FieldGroup>

          {/* New fields: Marks, Negative Marks, Answer Time, Instruction */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px" }}>
            <FieldGroup label={t("Marks")}><input type="number" step="any" value={marks} onChange={e => setMarks(e.target.value)} style={S.input} placeholder={t("Default")} /></FieldGroup>
            <FieldGroup label={t("Negative Marks")}><input type="number" step="any" min="0" value={negativeMarks} onChange={e => setNegativeMarks(e.target.value)} style={S.input} placeholder={t("Default")} /></FieldGroup>
            <FieldGroup label={t("Time (min)")}><input type="number" step="any" min="0" value={answerTime} onChange={e => setAnswerTime(e.target.value)} style={S.input} placeholder={t("Optional")} /></FieldGroup>
          </div>
          
          <FieldGroup label={t("Question Instruction (optional)")}>
            <RichTextEditor
              minHeight={70}
              value={instruction}
              onChange={setInstruction}
              placeholder={t("e.g. Read the passage and answer...")}
              disableImageUpload
            />
          </FieldGroup>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <FieldGroup label={t("Tag")}>
              <input value={tag} onChange={e => setTag(e.target.value.toUpperCase())} style={S.input} placeholder={t("e.g. FUNCTIONS")} />
            </FieldGroup>
            <div></div>
          </div>

          <FieldGroup label={t("Solution (optional)")}>
            <RichTextEditor
              minHeight={100}
              value={solution}
              onChange={setSolution}
              placeholder={t("Explanation shown after quiz completion...")}
            />
          </FieldGroup>

          {/* MCQ options */}
          {qType === "MCQ" && (
            <div>
              <p style={S.sectionLabel}>{t("Options — click radio to mark correct")}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {options.map((opt, i) => (
                  <div key={opt._key} style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                    <input type="radio" name="correct-option" value={String(opt._key)} checked={opt.is_correct} onChange={() => setOptionCorrect(opt._key)} onClick={() => setOptionCorrect(opt._key)} style={{ accentColor: "#0abe62", width: "16px", height: "16px", flexShrink: 0, cursor: "pointer", marginTop: "32px" }} title={t("Mark as correct")} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <RichTextEditor minHeight={50} value={opt.option_text} onChange={v => setOptionText(opt._key, v)} placeholder={t("Option {n}", { n: i + 1 })} disableImageUpload />
                    </div>
                    {options.length > 2 && (
                      <button type="button" onClick={() => removeOption(opt._key)} style={{ background: "none", border: "none", color: "rgba(220,38,38,0.6)", cursor: "pointer", fontSize: "16px", padding: "0 4px", marginTop: "28px" }}>✕</button>
                    )}
                  </div>
                ))}
              </div>
              <button type="button" onClick={addOption} style={{ ...S.ghost, marginTop: "8px" }}>{t("+ Add option")}</button>
            </div>
          )}

          {/* Fill */}
          {qType === "FILL" && (
            <FieldGroup label={t("Correct Answer *")}>
              <MathTextEditor
                compact
                rows={1}
                value={correctAnswer}
                onChange={setCorrectAnswer}
                placeholder={t("Expected answer")}
                hint={t("Math renders for display; grading compares the raw text.")}
              />
            </FieldGroup>
          )}

          {/* Numerical */}
          {qType === "NUMERICAL" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <FieldGroup label={t("Correct Answer *")}><input type="number" step="any" value={correctAnswer} onChange={e => setCorrectAnswer(e.target.value)} style={S.input} placeholder={t("e.g. 42.5")} /></FieldGroup>
              <FieldGroup label={t("Tolerance (±)")}><input type="number" step="any" min="0" value={tolerance} onChange={e => setTolerance(e.target.value)} style={S.input} placeholder={t("e.g. 0.5")} /></FieldGroup>
            </div>
          )}

          {/* Essay */}
          {qType === "ESSAY" && (
            <FieldGroup label={t("Evaluation Criteria (Optional)")}>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {evaluationCriteria.map((c, i) => (
                  <div key={c._key} style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <input 
                      type="text" 
                      value={c.criteria} 
                      onChange={e => updateEvalCriterion(c._key, "criteria", e.target.value)} 
                      style={{ ...S.input, flex: 1 }} 
                      placeholder={t("e.g. Grammar and clarity")} 
                    />
                    <input 
                      type="number" 
                      value={c.percentage} 
                      onChange={e => updateEvalCriterion(c._key, "percentage", e.target.value)} 
                      style={{ ...S.input, width: "80px" }} 
                      placeholder={t("Weight %")} 
                    />
                    <button type="button" onClick={() => removeEvalCriterion(c._key)} style={{ background: "none", border: "none", color: "rgba(220,38,38,0.6)", cursor: "pointer", padding: "0 4px" }}>✕</button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={addEvalCriterion} style={{ ...S.ghost, marginTop: "8px" }}>{t("+ Add criterion")}</button>
            </FieldGroup>
          )}

          {/* Group children */}
          {qType === "GROUP" && (
            <div>
              <p style={S.sectionLabel}>{t("Sub-Questions ({count})", { count: children.length })}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                {children.map((child, ci) => (
                  <div key={child._key} style={{ background: "rgba(3,72,82,0.03)", border: "1px solid rgba(3,72,82,0.08)", borderRadius: "12px", padding: "14px 16px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                      <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text)" }}>{t("Sub-question {n}", { n: ci + 1 })}</span>
                      <button type="button" onClick={() => removeChild(child._key)} style={{ background: "none", border: "none", color: "rgba(220,38,38,0.6)", cursor: "pointer", fontSize: "14px" }}>{t("Remove")}</button>
                    </div>
                    <div style={{ display: "grid", gap: "10px" }}>
                      <select value={child.question_type} onChange={e => setChildType(child._key, e.target.value as "MCQ" | "FILL" | "NUMERICAL")} style={S.input}>
                        <option value="MCQ">{t("MCQ")}</option>
                        <option value="FILL">{t("Fill in the Blank")}</option>
                        <option value="NUMERICAL">{t("Numerical")}</option>
                      </select>
                      <RichTextEditor minHeight={70} value={child.content_html} onChange={v => setChildContent(child._key, v)} placeholder={t("Sub-question content…")} />
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        <input type="number" step="any" value={child.marks ?? ""} onChange={e => setChildMarks(child._key, e.target.value)} style={S.input} placeholder={t("Marks (default: 1)")} />
                        <input type="number" step="any" min="0" value={child.negative_marks ?? ""} onChange={e => setChildNegativeMarks(child._key, e.target.value)} style={S.input} placeholder={t("Negative Marks")} />
                      </div>
                      
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        <input type="text" value={child.subject ?? ""} onChange={e => setChildField(child._key, "subject", e.target.value)} style={S.input} placeholder={t("Subject")} />
                        <input type="text" value={child.topic ?? ""} onChange={e => setChildField(child._key, "topic", e.target.value)} style={S.input} placeholder={t("Topic")} />
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                        <select value={child.difficulty ?? ""} onChange={e => setChildField(child._key, "difficulty", e.target.value)} style={S.input}>
                          <option value="">{t("Difficulty (Optional)")}</option>
                          {DIFFICULTIES.map(d => <option key={d} value={d}>{t(DIFFICULTY_LABELS[d])}</option>)}
                        </select>
                        <input type="text" value={child.tag ?? ""} onChange={e => setChildField(child._key, "tag", e.target.value)} style={S.input} placeholder={t("Tag (e.g., Comprehension)")} />
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "10px" }}>
                        <input type="text" value={child.explanation_video_url ?? ""} onChange={e => setChildField(child._key, "explanation_video_url", e.target.value)} style={S.input} placeholder={t("Video URL (Optional)")} />
                      </div>
                      <RichTextEditor minHeight={70} value={child.solution ?? ""} onChange={v => setChildField(child._key, "solution", v)} placeholder={t("Solution (Optional)…")} />

                      {(child.question_type === "FILL" || child.question_type === "NUMERICAL") && (
                        <input value={child.correct_answer ?? ""} onChange={e => setChildAnswer(child._key, e.target.value)} style={S.input} placeholder={t("Correct answer")} />
                      )}
                      {child.question_type === "MCQ" && (
                        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                          {child.options.map((opt, oi) => (
                            <div key={opt._key} style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                              <input type="radio" name={`child-${child._key}-correct`} value={String(opt._key)} checked={opt.is_correct} onChange={() => setChildOptCorrect(child._key, opt._key)} onClick={() => setChildOptCorrect(child._key, opt._key)} style={{ accentColor: "#0abe62", width: "14px", height: "14px", flexShrink: 0, cursor: "pointer" }} />
                              <input value={opt.option_text} onChange={e => setChildOptText(child._key, opt._key, e.target.value)} style={{ ...S.input, fontSize: "13px" }} placeholder={t("Option {n}", { n: oi + 1 })} />
                              {child.options.length > 2 && (
                                <button type="button" onClick={() => removeChildOpt(child._key, opt._key)} style={{ background: "none", border: "none", color: "rgba(220,38,38,0.6)", cursor: "pointer", fontSize: "16px", padding: "0 4px" }}>✕</button>
                              )}
                            </div>
                          ))}
                          <button type="button" onClick={() => addChildOpt(child._key)} style={{ ...S.ghost, alignSelf: "flex-start" }}>{t("+ Add option")}</button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" onClick={addChild} style={{ ...S.ghost, marginTop: "10px" }}>{t("+ Add sub-question")}</button>
            </div>
          )}

          {/* Reports only exist for a saved question. */}
          {initial && <QuestionReportsPanel questionId={initial.id} />}

          {formError && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, margin: 0 }}>{t(formError)}</p>}

          <div style={{ position: "sticky", bottom: 0, display: "flex", gap: "10px", margin: "auto -24px 0", padding: "16px 24px", borderTop: "1px solid var(--color-border)", background: "var(--color-surface)" }}>
            <button type="button" onClick={onClose} style={{ ...S.primary, flex: 1, background: "var(--color-surface)", borderColor: "var(--color-border)", color: "var(--color-text)" }}>{t("Cancel")}</button>
            <button type="submit" disabled={submitting} style={{ ...S.primary, flex: 2, opacity: submitting ? 0.6 : 1 }}>
              {submitting ? t("Saving…") : isEdit ? t("Save Changes") : inQuiz ? t("Add to Quiz") : t("Add to Bank")}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}

// ── Internal styles ────────────────────────────────────────────

const S = {
  label: {
    fontSize: "13px", fontWeight: 500, color: "var(--color-text-muted)", margin: 0,
  } as React.CSSProperties,
  heading: {
    fontSize: "22px", fontWeight: 700, color: "var(--color-text)",
  } as React.CSSProperties,
  sectionLabel: {
    fontSize: "13px", fontWeight: 600, color: "var(--color-text)", margin: "0 0 10px",
  } as React.CSSProperties,
  primary: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px",
    minHeight: "44px", padding: "8px 16px", border: "1px solid var(--green)", borderRadius: "12px",
    background: "var(--green)", color: "var(--dark-teal)", fontWeight: 600,
    fontSize: "14px", cursor: "pointer", whiteSpace: "nowrap",
  } as React.CSSProperties,
  ghost: {
    background: "none", border: "none", padding: "6px 10px",
    fontSize: "13px", fontWeight: 600,
    color: "var(--teal)", cursor: "pointer",
  } as React.CSSProperties,
  input: {
    width: "100%", minHeight: "44px", padding: "8px 12px",
    background: "var(--color-surface)", border: "1px solid var(--color-border-strong)",
    borderRadius: "8px", color: "var(--color-text)",
    fontSize: "14px", boxSizing: "border-box",
  } as React.CSSProperties,
};

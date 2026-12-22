"use client";

import { useEffect, useState } from "react";
import { sanitize } from "@/lib/purify";
import { getZipEntries, type ZipEntry } from "@/lib/unzip";
import { useParams } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasEffectiveSelfScope, PERM } from "@/lib/permissions";
import {
  getAssignmentById,
  getSubmissionDownloadUrl,
  submitAssignment,
  type Assignment,
  type Submission,
  type SubmissionType,
} from "@/lib/api";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { useT } from "@/lib/i18n";
import { msg, type Message } from "@/lib/i18n/core";

// ── Page ───────────────────────────────────────────────────────

export default function AssignmentDetailPage() {
  const t = useT();
  const { id: assignmentId } = useParams<{ id: string }>();
  const { data: userData, isLoading: userLoading } = useCurrentUser();
  const studentId = userData?.user?.id ?? "";
  const isStudent = hasEffectiveSelfScope(userData?.permissions);
  const canSubmit = isStudent && !!userData?.permissions.includes(PERM.assignments.submit);

  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState<string | null>(null);

  // Fetch on mount
  useEffect(() => {
    if (userLoading || !studentId) return;
    setLoading(true);
    getAssignmentById(assignmentId, studentId)
      .then(setAssignment)
      .catch(e => setError(e instanceof Error ? e.message : msg("Failed to load assignment.")))
      .finally(() => setLoading(false));
  }, [userLoading, assignmentId, studentId]);

  if (loading || userLoading) return <LoadingState />;

  if (error || !assignment) {
    return (
      <div style={glassCard}>
        <p style={S.label}>{t("Error")}</p>
        <p style={{ ...S.heading, marginTop: "12px" }}>{t(error ?? "Assignment not found.")}</p>
        <BackLink fallback="/dashboard/assignments" style={{ ...S.primaryBtn, display: "inline-block", marginTop: "16px", textDecoration: "none" }}>
          {t("← Back")}
        </BackLink>
      </div>
    );
  }

  const status     = assignment.submission_status ?? "NOT_STARTED";
  const isGraded   = status === "GRADED";
  const isSubmitted = status === "SUBMITTED" || status === "LATE" || status === "GRADING";
  const isPastDue  = new Date() > new Date(assignment.due_at);

  function onSubmitted(sub: Submission) {
    setAssignment(prev => prev ? { ...prev, submission_status: sub.status } : prev);
  }

  return (
    <div style={{ maxWidth: "760px" }}>
      {/* Back */}
      <BackLink fallback="/dashboard/assignments" style={{ fontSize: "13px", color: "#209379", textDecoration: "none", fontWeight: 600 }}>
        {t("← Back")}
      </BackLink>

      {/* Header card */}
      <div style={{ ...glassCard, marginTop: "16px", marginBottom: "20px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px" }}>
          <div style={{ flex: 1 }}>
            <div style={{ display: "flex", gap: "8px", marginBottom: "8px", flexWrap: "wrap" }}>
              <StatusBadge status={status} />
              {isPastDue && status !== "GRADED" && (
                <span style={{ display: "inline-block", padding: "3px 9px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, background: "rgba(220,38,38,0.1)", color: "#dc2626" }}>
                  {t("Past Due")}
                </span>
              )}
              {assignment.course_title && (
                <span style={{ display: "inline-block", padding: "3px 9px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, background: "rgba(32,147,121,0.1)", color: "#209379" }}>
                  {assignment.course_title}
                </span>
              )}
            </div>
            <h1 style={{ ...S.heading, fontSize: "22px", margin: "0 0 8px" }}>{assignment.title}</h1>
            <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
              {t.rich("Due: {when}", {
                when: (
                  <strong key="when" style={{ color: isPastDue ? "#dc2626" : "#034852" }}>
                    {t("{date} at {time}", {
                      date: new Date(assignment.due_at).toLocaleDateString(t.dateLocale()),
                      time: new Date(assignment.due_at).toLocaleTimeString(t.dateLocale(), { hour: "2-digit", minute: "2-digit" }),
                    })}
                  </strong>
                ),
              })}
            </p>
          </div>
        </div>

        {/* Instructions */}
        {assignment.instructions_html && (
          <div style={{ marginTop: "18px", paddingTop: "18px", borderTop: "1px solid rgba(3,72,82,0.08)" }}>
            <p style={{ ...S.sectionLabel, marginBottom: "10px" }}>{t("Instructions")}</p>
            <div
              style={{ fontSize: "14px", color: "#034852", lineHeight: 1.8 }}
              dangerouslySetInnerHTML={{ __html: sanitize(assignment.instructions_html) }}
            />
          </div>
        )}

        {/* Attachment */}
        {assignment.attachment_url && (
          <div style={{ marginTop: "14px" }}>
            <a
              href={assignment.attachment_url}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px", color: "#209379", fontWeight: 600, textDecoration: "none" }}
            >
              {t("📎 View Attachment")}
            </a>
          </div>
        )}
      </div>

      {/* Graded result — read from the caller's own submission (no grader API). */}
      {isGraded && isStudent && assignment.my_submission && (
        <GradedResult sub={assignment.my_submission} />
      )}

      {/* Prior submission (submitted but not yet graded) so students can see what
          they sent before resubmitting. */}
      {isSubmitted && isStudent && assignment.my_submission && (
        <PriorSubmission sub={assignment.my_submission} />
      )}

      {/* Submission form — only for students, hidden once GRADED */}
      {!isGraded && canSubmit && (
        <SubmissionForm
          assignmentId={assignmentId}
          studentId={studentId}
          submissionType={assignment.submission_type}
          isResubmit={isSubmitted}
          onSubmitted={onSubmitted}
        />
      )}
    </div>
  );
}

type MySubmission = NonNullable<Assignment["my_submission"]>;

// ── Prior submission (submitted, pre-grading) ──────────────────

function PriorSubmission({ sub }: { sub: MySubmission }) {
  const t = useT();
  return (
    <div style={{ ...glassCard, marginBottom: "20px", border: "1px solid rgba(3,72,82,0.1)" }}>
      <p style={{ ...S.sectionLabel, marginBottom: "10px" }}>
        {sub.is_late ? t("Your Submission · Late") : t("Your Submission")}
      </p>
      {sub.response_text && (
        <p style={{ fontSize: "14px", color: "#034852", lineHeight: 1.7, margin: "0 0 10px", whiteSpace: "pre-wrap" }}>{sub.response_text}</p>
      )}
      <SubmissionLink url={sub.link_url} />
      <SubmissionFiles files={sub.file_urls} />
      {sub.submitted_at && (
        <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.45)", margin: "10px 0 0" }}>
          {t("Submitted {date}", { date: new Date(sub.submitted_at).toLocaleString(t.dateLocale()) })}
        </p>
      )}
    </div>
  );
}

/** Renders a submitted Google Drive link, if there is one. */
function SubmissionLink({ url }: { url: string | null }) {
  const t = useT();
  if (!url) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={{
        display: "inline-flex", alignItems: "center", gap: "8px",
        padding: "8px 12px", marginBottom: "6px",
        background: "rgba(32,147,121,0.08)", borderRadius: "8px",
        border: "1px solid rgba(32,147,121,0.25)",
        fontSize: "13px", color: "#209379", fontWeight: 600, textDecoration: "none",
        maxWidth: "100%",
      }}
    >
      <span style={{ flexShrink: 0 }}>🔗</span>
      <span style={{ wordBreak: "break-all" }}>{t("Open Google Drive link ↗")}</span>
    </a>
  );
}

function SubmissionFiles({ files }: { files: string[] }) {
  const t = useT();
  const [entries, setEntries] = useState<ZipEntry[] | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!files || files.length === 0) { setLoadingFiles(false); return; }
    void (async () => {
      try {
        const nested = await Promise.all(
          files.map(async (key) => {
            const url = await getSubmissionDownloadUrl(key);
            return getZipEntries(url);
          })
        );
        setEntries(nested.flat());
      } catch {
        setLoadError(msg("Could not load submission files."));
      } finally {
        setLoadingFiles(false);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!files || files.length === 0) return null;
  if (loadingFiles) return <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.45)", margin: 0 }}>{t("Loading files…")}</p>;
  if (loadError) return <p style={{ fontSize: "12px", color: "#e53e3e", margin: 0 }}>{t(loadError)}</p>;
  if (!entries || entries.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      {entries.map((entry, i) => <FileEntryCard key={i} entry={entry} />)}
    </div>
  );
}

function FileEntryCard({ entry }: { entry: ZipEntry }) {
  const t = useT();
  const [opening, setOpening] = useState(false);

  async function handleOpen() {
    setOpening(true);
    try {
      await entry.open();
    } catch (err) {
      console.error("Failed to open file:", err);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: "8px 12px", background: "rgba(3,72,82,0.04)", borderRadius: "8px", border: "1px solid rgba(3,72,82,0.1)" }}>
      <span style={{ fontSize: "16px", flexShrink: 0 }}>📄</span>
      <span style={{ fontSize: "13px", color: "#034852", flex: 1, wordBreak: "break-all" }}>{entry.name}</span>
      <button
        onClick={() => void handleOpen()}
        disabled={opening}
        style={{ flexShrink: 0, padding: "4px 10px", border: "1px solid rgba(32,147,121,0.35)", borderRadius: "6px", background: opening ? "rgba(32,147,121,0.06)" : "rgba(32,147,121,0.1)", color: "#209379", fontSize: "11px", fontWeight: 700, cursor: opening ? "wait" : "pointer", whiteSpace: "nowrap" }}
      >
        {opening ? t("Opening…") : t("Open")}
      </button>
    </div>
  );
}

// ── Graded result banner ───────────────────────────────────────

function GradedResult({ sub }: { sub: MySubmission }) {
  const t = useT();
  return (
    <div style={{
      ...glassCard, marginBottom: "20px",
      border: "1px solid rgba(10,190,98,0.2)",
      background: "rgba(10,190,98,0.04)",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "16px", marginBottom: sub.feedback ? "14px" : 0 }}>
        <div style={{ textAlign: "center", flexShrink: 0 }}>
          <p style={{ ...S.sectionLabel, marginBottom: "4px" }}>{t("Score")}</p>
          <p style={{ fontFamily: "var(--font-heading)", fontSize: "28px", fontWeight: 700, color: "#0abe62", margin: 0 }}>
            {sub.score ?? "—"}
          </p>
        </div>
        <div style={{ flex: 1 }}>
          <p style={{ ...S.heading, fontSize: "16px", margin: "0 0 4px" }}>{t("Assignment Graded ✓")}</p>
          {sub.is_late && <p style={{ fontSize: "12px", color: "#956f00", margin: 0 }}>{t("Submitted late")}</p>}
        </div>
      </div>
      {sub.feedback && (
        <>
          <p style={{ ...S.sectionLabel, margin: "0 0 8px" }}>{t("Feedback")}</p>
          <p style={{ fontSize: "14px", color: "#034852", lineHeight: 1.7, margin: 0 }}>{sub.feedback}</p>
        </>
      )}
      {/* Each part renders on its own terms — gating the whole block on response_text
          hid the attachments of any submission that had no typed comment. */}
      {(sub.response_text || sub.link_url || sub.file_urls.length > 0) && (
        <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid rgba(3,72,82,0.08)" }}>
          <p style={{ ...S.sectionLabel, margin: "0 0 8px" }}>{t("Your Submission")}</p>
          {sub.response_text && (
            <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.7)", lineHeight: 1.7, margin: 0, whiteSpace: "pre-wrap" }}>{sub.response_text}</p>
          )}
          <div style={{ marginTop: "8px" }}>
            <SubmissionLink url={sub.link_url} />
            <SubmissionFiles files={sub.file_urls} />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Submission form ────────────────────────────────────────────

const ALLOWED_EXTENSIONS = [".pdf", ".doc", ".docx", ".jpg", ".jpeg", ".png"];
const MAX_FILE_SIZE_MB = 10;
const MAX_FILES = 3;

function SubmissionForm({
  assignmentId,
  studentId,
  submissionType,
  isResubmit,
  onSubmitted,
}: {
  assignmentId: string;
  studentId: string;
  submissionType: SubmissionType;
  isResubmit: boolean;
  onSubmitted: (s: Submission) => void;
}) {
  const t = useT();
  const [responseText, setResponseText] = useState("");
  const [files, setFiles]               = useState<File[]>([]);
  const [linkUrl, setLinkUrl]           = useState("");
  const [fileError, setFileError]       = useState<Message | null>(null);
  const [submitting, setSubmitting]     = useState(false);
  const [submitError, setSubmitError]   = useState<string | null>(null);
  const [submitted, setSubmitted]       = useState(false);
  const invalidate = useInvalidate();

  const allowsFiles = submissionType === "FILE" || submissionType === "BOTH";
  const allowsLink  = submissionType === "LINK" || submissionType === "BOTH";

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setFileError(null);
    const picked = Array.from(e.target.files ?? []);
    const combined = [...files, ...picked].slice(0, MAX_FILES);

    for (const f of picked) {
      const ext = "." + f.name.split(".").pop()!.toLowerCase();
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        setFileError([msg('"{name}" is not allowed. Accepted: PDF, Word, JPEG, PNG.'), { name: f.name }]);
        return;
      }
      if (f.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
        setFileError([msg('"{name}" exceeds {size} MB.'), { name: f.name, size: MAX_FILE_SIZE_MB }]);
        return;
      }
    }
    setFiles(combined);
  }

  function removeFile(idx: number) {
    setFiles(prev => prev.filter((_, i) => i !== idx));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Mirrors the server's rule: a typed comment is never a submission by itself.
    const trimmedLink = linkUrl.trim();
    if (allowsFiles && files.length === 0 && !(allowsLink && trimmedLink)) {
      setSubmitError(
        allowsLink
          ? msg("Attach a file or add a Google Drive link to submit.")
          : msg("Attach at least one file to submit."),
      );
      return;
    }
    if (submissionType === "LINK" && !trimmedLink) {
      setSubmitError(msg("Add your Google Drive link to submit."));
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const sub = await submitAssignment(assignmentId, {
        response_text: responseText.trim() || undefined,
        files: allowsFiles ? files : [],
        link_url: allowsLink ? trimmedLink || undefined : undefined,
      });
      invalidate('assignments');
      setSubmitted(true);
      onSubmitted(sub);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : msg("Submission failed."));
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div style={{ ...glassCard, textAlign: "center", padding: "40px" }}>
        <p style={{ fontSize: "32px", marginBottom: "8px" }}>✅</p>
        <p style={{ ...S.heading, fontSize: "18px", margin: "0 0 8px" }}>{t("Submitted successfully")}</p>
        <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.55)", margin: 0 }}>
          {t("Your assignment has been received. You'll be notified when it's graded.")}
        </p>
      </div>
    );
  }

  return (
    <div style={glassCard}>
      <p style={{ ...S.sectionLabel, marginBottom: "16px" }}>
        {isResubmit ? t("Update Your Submission") : t("Your Submission")}
      </p>

      <form onSubmit={(e) => void handleSubmit(e)}>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <p style={fieldLabel}>{t("Comments (optional)")}</p>
            <textarea
              value={responseText}
              onChange={e => setResponseText(e.target.value)}
              rows={6}
              placeholder={t("Anything you'd like your reviewer to know…")}
              style={{ ...S.input, resize: "vertical", lineHeight: 1.7 }}
            />
          </div>

          {/* Google Drive link */}
          {allowsLink && (
            <div>
              <p style={fieldLabel}>
                {submissionType === "BOTH" ? t("Google Drive link (optional)") : t("Google Drive link")}
              </p>
              <input
                type="url"
                value={linkUrl}
                onChange={e => setLinkUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/…"
                style={S.input}
              />
              <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.55)", margin: "6px 0 0", lineHeight: 1.6 }}>
                {t.rich("⚠️ Set sharing to {setting} — otherwise your reviewer can't open it.", {
                  setting: <strong key="setting">{t('"Anyone with the link"')}</strong>,
                })}
              </p>
            </div>
          )}

          {/* File upload */}
          {allowsFiles && (
          <div>
            <p style={fieldLabel}>
              {submissionType === "BOTH"
                ? t("Attachments (optional) — up to {max} files, {size} MB each (PDF, Word, JPEG, PNG)", { max: MAX_FILES, size: MAX_FILE_SIZE_MB })
                : t("Attachments — up to {max} files, {size} MB each (PDF, Word, JPEG, PNG)", { max: MAX_FILES, size: MAX_FILE_SIZE_MB })}
            </p>
            {files.length < MAX_FILES && (
              <label style={{
                display: "inline-flex", alignItems: "center", gap: "6px",
                padding: "8px 16px", borderRadius: "8px", cursor: "pointer",
                border: "1.5px dashed rgba(3,72,82,0.25)",
                fontSize: "13px", color: "#034852", fontWeight: 600,
              }}>
                {t("+ Add file")}
                <input type="file" multiple hidden accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={handleFileChange} />
              </label>
            )}
            {fileError && <p style={{ fontSize: "12px", color: "#e53e3e", fontWeight: 600, margin: "6px 0 0" }}>{t(...fileError)}</p>}
            {files.length > 0 && (
              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
                {files.map((f, i) => (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "8px 12px", background: "rgba(3,72,82,0.04)", borderRadius: "8px", border: "1px solid rgba(3,72,82,0.1)" }}>
                    <span style={{ fontSize: "13px", color: "#034852", flex: 1 }}>📄 {f.name}</span>
                    <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.45)" }}>{t("{size} MB", { size: (f.size / 1024 / 1024).toFixed(1) })}</span>
                    <button type="button" onClick={() => removeFile(i)} style={{ background: "none", border: "none", color: "rgba(220,38,38,0.6)", cursor: "pointer", fontSize: "15px", padding: "0 4px" }}>✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          )}

          {submitError && <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, margin: 0 }}>{t(submitError)}</p>}

          <button
            type="submit"
            disabled={submitting}
            style={{ ...S.primaryBtn, opacity: submitting ? 0.6 : 1 }}
          >
            {submitting ? t("Submitting…") : isResubmit ? t("Resubmit") : t("Submit Assignment")}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const t = useT();
  const map: Record<string, { bg: string; color: string; label: string }> = {
    NOT_STARTED: { bg: "rgba(3,72,82,0.07)",    color: "rgba(3,72,82,0.5)",  label: msg("Not Started") },
    SUBMITTED:   { bg: "rgba(10,190,98,0.1)",   color: "#0abe62",            label: msg("Submitted") },
    LATE:        { bg: "rgba(255,222,0,0.2)",   color: "#956f00",            label: msg("Late") },
    GRADING:     { bg: "rgba(100,149,237,0.15)", color: "#4169e1",           label: msg("Under Review") },
    GRADED:      { bg: "rgba(10,190,98,0.12)",  color: "#0abe62",            label: msg("Graded") },
  };
  const { bg, color, label } = map[status] ?? map.NOT_STARTED;
  return <span style={{ display: "inline-block", padding: "3px 10px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, letterSpacing: "0.06em", background: bg, color }}>{t(label)}</span>;
}

function LoadingState() {
  const t = useT();
  return (
    <div style={{ minHeight: "40vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ ...glassCard, textAlign: "center" }}>
        <p style={S.label}>{t("Loading")}</p>
        <p style={{ ...S.heading, marginTop: "12px" }}>{t("Fetching assignment…")}</p>
      </div>
    </div>
  );
}

// ── Styles ─────────────────────────────────────────────────────

const glassCard: React.CSSProperties = {
  background: "#ffffff",
  borderRadius: "24px", padding: "28px 32px", boxShadow: "0 4px 16px rgba(0,0,0,0.06)",
};

const S = {
  label:       { fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.28em", color: "#209379", margin: 0 } as React.CSSProperties,
  sectionLabel:{ fontSize: "10px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.18em", color: "rgba(3,72,82,0.5)", margin: 0 } as React.CSSProperties,
  heading:     { fontFamily: "var(--font-heading)", fontWeight: 700, color: "#034852" } as React.CSSProperties,
  input:       { width: "100%", padding: "10px 14px", background: "rgba(0,0,0,0.04)", border: "1px solid rgba(0,0,0,0.12)", borderRadius: "10px", color: "#034852", fontFamily: "var(--font-body)", fontSize: "14px", outline: "none", boxSizing: "border-box" } as React.CSSProperties,
  primaryBtn:  { padding: "12px 24px", border: "none", borderRadius: "10px", background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)", color: "#fff", fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: "14px", cursor: "pointer", boxShadow: "0 6px 14px rgba(10,190,98,0.2)", transition: "all 220ms ease" } as React.CSSProperties,
};

const fieldLabel: React.CSSProperties = { margin: "0 0 6px", fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "rgba(3,72,82,0.6)" };

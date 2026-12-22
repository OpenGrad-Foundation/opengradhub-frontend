"use client";
import { ZONE_LOWER } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

/**
 * School confirmations: a per-class public link a school opens to say "our
 * school attended". Whole-school and nothing more — it never marks an
 * individual student and never competes with the register.
 *
 * Renamed from "Live Classes", which read as if this tab were the live-class
 * attendance surface. It is not: individual attendance lives in Records.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useLiveClasses } from "@/lib/queries/live-classes";
import {
  useClassLinks,
  useGenerateLinks,
  useAddSchoolLinks,
  useRemoveLink,
  useOverrideLink,
  useRegenerateLink,
} from "@/lib/queries/attendance";
import { useQuery } from "@tanstack/react-query";
import { fetchSchools, getCourses, type Course } from "@/lib/api";
import { usePermissions } from "@/hooks/use-permission";
import { PERM } from "@/lib/permissions";
import { useBatches } from "@/lib/queries/batches";
import { PROGRAMME_KINDS } from "@/lib/programme-kinds";
import { SchoolMultiPicker } from "@/components/SchoolMultiPicker";
import type { LinkRow } from "@/lib/attendance-api";

/** House primary button — mirrors the gradient CTA used across the dashboard. */
const PRIMARY_BTN =
  "rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 " +
  "bg-[linear-gradient(135deg,#0abe62_0%,#006d6c_100%)] shadow-[0_4px_12px_rgba(10,190,98,0.2)]";

const SECONDARY_BTN =
  "rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-xs font-medium " +
  "text-[var(--dark-teal)] hover:bg-[var(--color-mint-soft)]";

const VIEW_LABEL = { all: msg("All"), upcoming: msg("Upcoming"), past: msg("Past") } as const;

function publicUrl(token: string): string {
  return `${window.location.origin}/a/${token}`;
}

function waShareHref(link: LinkRow, classTitle: string, scheduledAt: string): string {
  const when = new Date(scheduledAt).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const msg = `Attendance link for "${classTitle}" (${when}) — ${link.school_name}:\n${publicUrl(link.token)}\n\nOpen the link and tap "Mark our school present" after the class.`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

function ClassLinksPanel({ classId, classTitle, scheduledAt, canManage }: {
  classId: string;
  classTitle: string;
  scheduledAt: string;
  canManage: boolean;
}) {
  const t = useT();
  const { has } = usePermissions();
  const canChooseSchools = has(PERM.schools.view) || has(PERM.user_management.create);
  const { data: links, isLoading } = useClassLinks(classId);
  const generate = useGenerateLinks();
  const addSchools = useAddSchoolLinks();
  const removeLink = useRemoveLink();
  const override = useOverrideLink();
  const regenerate = useRegenerateLink();
  const [addingIds, setAddingIds] = useState<string[]>([]);

  const { data: schools, isError: schoolsFailed, isLoading: schoolsLoading } = useQuery({
    queryKey: ["og", "schools", "options"],
    queryFn: fetchSchools,
    staleTime: 5 * 60_000,
    enabled: canManage && canChooseSchools,
  });

  // Already-linked schools stay in the list but are disabled, rather than being
  // filtered out — filtering would drop a chip from the selection if someone
  // else linked that school between renders.
  const linkedIds = useMemo(() => (links ?? []).map((l) => l.school_id), [links]);

  if (isLoading) return <p className="p-3 text-sm text-slate-500">{t("Loading links…")}</p>;

  return (
    <div className="border-t border-slate-100 bg-slate-50/60 p-3 space-y-2">
      {(links ?? []).length === 0 && (
        <p className="text-sm text-slate-500">{t("No schools linked to this class yet.")}</p>
      )}
      {(links ?? []).map((link) => (
        <div key={link.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white border border-slate-200 px-3 py-2">
          <span className="font-medium text-sm text-[var(--dark-teal)]">{link.school_name}</span>
          {link.origin === "MANUAL" && (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">{t("MANUAL")}</span>
          )}
          {link.attended_at ? (
            <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
              {link.attended_via === "STAFF" ? t("Marked ✓ (staff)") : t("Marked ✓ (link)")}
            </span>
          ) : (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              {t("Not marked")}
            </span>
          )}
          <span className="flex-1" />
          <a
            href={waShareHref(link, classTitle, scheduledAt)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center rounded-lg bg-green-700 px-3 text-sm font-semibold text-white hover:bg-green-800"
          >
            {/* i18n-ignore: brand name */}
            WhatsApp
          </a>
          <button
            onClick={() => {
              void navigator.clipboard.writeText(publicUrl(link.token));
              toast.success(t("Link copied"));
            }}
            className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {t("Copy link")}
          </button>
          {canManage && (
            <>
              <button
                onClick={() => {
                  // Unmarking discards a confirmation the school actually made;
                  // marking present only adds one.
                  if (link.attended_at && !window.confirm(
                    t("Unmark this school? Its recorded confirmation for this class will be cleared."),
                  )) return;
                  override.mutate(
                    { linkId: link.id, attended: !link.attended_at },
                    { onError: (e) => toast.error(t(e.message)) },
                  );
                }}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {link.attended_at ? t("Unmark") : t("Mark present")}
              </button>
              <button
                onClick={() => {
                  // The old link has already been sent to a school. Rotating
                  // the token stops it working, and nothing can undo that.
                  if (!window.confirm(
                    t("Regenerate this link?\n\nThe link already shared with the school will stop working and cannot be restored."),
                  )) return;
                  regenerate.mutate(link.id, {
                    onSuccess: () => toast.success(t("Token regenerated — old link is dead")),
                    onError: (e) => toast.error(t(e.message)),
                  });
                }}
                title={t("Rotate the public token (use if the link leaked)")}
                className="min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {t("Regenerate")}
              </button>
              <button
                onClick={() => {
                  if (!window.confirm(t("Remove this school's link? Its confirmation for this class goes with it."))) return;
                  removeLink.mutate(link.id, {
                    onSuccess: () => toast.success(t("Link removed")),
                    onError: (e) => toast.error(t(e.message)),
                  });
                }}
                className="min-h-[44px] rounded-lg border border-red-200 px-3 text-sm font-medium text-[#c62828] hover:bg-red-50"
              >
                {t("Remove")}
              </button>
            </>
          )}
        </div>
      ))}

      {canManage && (
        <div className="pt-1 space-y-2">
          {!canChooseSchools ? <p className="text-sm text-slate-500">{t("View Schools permission is required to add a school.")}</p> : schoolsFailed ? (
            <p className="text-sm text-red-600">
              {t("Can't load the school list — your role may not have permission to view schools. Ask an admin.")}
            </p>
          ) : (
            <SchoolMultiPicker
              schools={schools ?? []}
              value={addingIds}
              onChange={setAddingIds}
              disabledIds={linkedIds}
              isLoading={schoolsLoading}
              placeholder={t("Add schools — search by name, code or {zone}…", { zone: t(ZONE_LOWER) })}
            />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={!canChooseSchools || addingIds.length === 0 || addSchools.isPending}
              onClick={() =>
                addSchools.mutate(
                  { classId, schoolIds: addingIds },
                  {
                    onSuccess: ({ linked, failed }) => {
                      if (failed.length === 0) {
                        toast.success(t.n(linked, "Added {count} school", "Added {count} schools"));
                        setAddingIds([]);
                      } else {
                        toast.error(t("{added} added, {failed} failed — {message}", { added: linked, failed: failed.length, message: t(failed[0].message) }));
                        // Keep only what still needs attention selected.
                        setAddingIds(failed.map((f) => f.id));
                      }
                    },
                    onError: (e) => toast.error(t(e.message)),
                  },
                )
              }
              className={PRIMARY_BTN}
            >
              {addSchools.isPending ? t("Adding…") : `${t("Add")}${addingIds.length ? ` (${addingIds.length})` : ""}`}
            </button>
            <span className="flex-1" />
            <button
              disabled={generate.isPending}
              onClick={() =>
                generate.mutate(classId, {
                  onSuccess: (r) => toast.success(t("Re-synced: +{added} / −{removed}", { added: r.added, removed: r.removed })),
                  onError: (e) => toast.error(t(e.message)),
                })
              }
              className={SECONDARY_BTN}
            >
              {t("Re-sync from targeting")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Course / batch / programme, the three ways a live class declares who it is
 * for. Filtering happens over the rows already on the client, so this costs no
 * request — the school set for each class is what is loaded lazily, per row.
 */
function AudienceFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  const { has } = usePermissions();
  const canViewCourses = has(PERM.courses.view);
  const canViewBatches = has(PERM.batches.view);
  const [courses, setCourses] = useState<Course[]>([]);
  useEffect(() => {
    if (!canViewCourses) return;
    let cancelled = false;
    getCourses(undefined, undefined, undefined, true)
      .then((cs) => { if (!cancelled) setCourses(cs); })
      .catch(() => { /* the picker just stays short; the list still works */ });
    return () => { cancelled = true; };
  }, [canViewCourses]);
  const batches = useBatches(undefined, canViewBatches);

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={t("Audience")}
      className="min-h-[44px] rounded-lg border border-[var(--color-border)] px-3 text-sm text-[var(--dark-teal)] min-w-[200px]"
    >
      <option value="">{t("All audiences")}</option>
      <optgroup label={t("Courses")}>
        {(canViewCourses ? courses : []).map((c) => <option key={c.id} value={`course:${c.id}`}>{c.title}</option>)}
      </optgroup>
      <optgroup label={t("Batches")}>
        {(canViewBatches ? batches.data ?? [] : []).map((b) => <option key={b.id} value={`batch:${b.id}`}>{b.name}</option>)}
      </optgroup>
      <optgroup label={t("Programmes")}>
        {PROGRAMME_KINDS.map((k) => <option key={k.value} value={`programme:${k.value}`}>{t(k.label)}</option>)}
      </optgroup>
    </select>
  );
}

export function SchoolConfirmationsTab({ canManage }: { canManage: boolean }) {
  const t = useT();
  const { data: classes, isLoading, error, refetch } = useLiveClasses();
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [view, setView] = useState<"all" | "upcoming" | "past">("all");
  // `course:<id>` | `batch:<id>` | `programme:<kind>` — the three ways a class
  // declares its audience, all already present on the rows this tab fetched.
  const [audience, setAudience] = useState("");

  // Read the clock on a tick rather than on every render: reading it during
  // render is impure (React 19 lint), but freezing it at mount meant a class
  // that ended while the tab was open never crossed into Past — this screen is
  // left open for long stretches.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const sorted = useMemo(() => {
    // Filtered client-side over the list this tab already fetches: the school
    // set for a class is loaded lazily per row, so a server round-trip would
    // buy nothing here.
    const needle = q.trim().toLowerCase();
    const list = (classes ?? []).filter((c) => {
      if (needle && !c.title.toLowerCase().includes(needle)) return false;

      if (audience) {
        const [kind, id] = audience.split(":");
        const matches =
          kind === "course" ? c.course_id === id
          : kind === "batch" ? (c.batch_ids ?? []).includes(id)
          : true;
        if (!matches) return false;
      }

      if (view === "all") return true;
      const ended = new Date(c.scheduled_at).getTime()
        + c.duration_minutes * 60_000 <= now;
      return view === "past" ? ended : !ended;
    });
    // Upcoming first (soonest at top), then past classes newest-first.
    return list.sort((a, b) => {
      const at = new Date(a.scheduled_at).getTime();
      const bt = new Date(b.scheduled_at).getTime();
      const aUp = at >= now, bUp = bt >= now;
      if (aUp !== bUp) return aUp ? -1 : 1;
      return aUp ? at - bt : bt - at;
    });
  }, [classes, now, q, view, audience]);

  if (isLoading) return <p className="text-slate-500">{t("Loading live classes…")}</p>;

  // Swallowing this rendered "No live classes yet" — a failure dressed as a
  // fact, with nothing for the user to do about it.
  if (error) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
        <p className="text-sm font-semibold text-[#c62828]">{t("Couldn't load live classes.")}</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="mt-3 min-h-[44px] rounded-lg border border-[var(--color-border)] px-4 text-sm font-semibold text-[var(--dark-teal)]"
        >
          {t("Retry")}
        </button>
      </div>
    );
  }

  const total = classes?.length ?? 0;

  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-500">
        {t.rich("A whole-school confirmation for a live class. This does not mark individual students — their attendance is in {records}.", { records: <b>{t("Records")}</b> })}
      </p>

      <div className="flex flex-wrap items-center gap-2 pb-1">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("Search class titles…")}
          aria-label={t("Search class titles")}
          className="min-h-[44px] rounded-lg border border-[var(--color-border)] px-3 text-sm text-[var(--dark-teal)] min-w-[200px]"
        />
        <div className="flex gap-1" role="group" aria-label={t("Time filter")}>
          {(["all", "upcoming", "past"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={
                "min-h-[44px] rounded-lg px-4 text-sm font-semibold capitalize " +
                (view === v
                  ? "text-white bg-[linear-gradient(135deg,#067a3f_0%,#005b5a_100%)]"
                  : "border border-[var(--color-border)] text-[var(--dark-teal)]")
              }
            >
              {t(VIEW_LABEL[v])}
            </button>
          ))}
        </div>
        <AudienceFilter value={audience} onChange={setAudience} />
        {sorted.length !== total && (
          <span className="text-xs text-slate-500">{t("{shown} of {total}", { shown: sorted.length, total })}</span>
        )}
      </div>

      {sorted.length === 0 && (
        <p className="text-slate-500">
          {total === 0 ? t("No live classes yet.") : t("No classes match these filters.")}
        </p>
      )}

      {sorted.map((cls) => (
        <div key={cls.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <button
            onClick={() => setOpenId(openId === cls.id ? null : cls.id)}
            className="w-full flex flex-wrap items-center gap-2 px-4 py-3 text-left hover:bg-slate-50"
          >
            <span className="font-semibold text-[var(--dark-teal)]" style={{ fontFamily: "var(--font-heading)" }}>
              {cls.title}
            </span>
            <span className="text-sm text-slate-500">
              {new Date(cls.scheduled_at).toLocaleString(t.dateLocale(undefined), {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </span>
            <span className="flex-1" />
            <span className="text-xs text-slate-400">{openId === cls.id ? "▲" : "▼"}</span>
          </button>
          {openId === cls.id && (
            <ClassLinksPanel
              classId={cls.id}
              classTitle={cls.title}
              scheduledAt={cls.scheduled_at}
              canManage={canManage}
            />
          )}
        </div>
      ))}
    </div>
  );
}

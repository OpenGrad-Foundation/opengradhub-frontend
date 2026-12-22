"use client";

import { BatchImpactNotice, mergeBatchImpacts } from "@/components/programme-batch-impact";
import { IN_CHARGE, ROLE_LABELS, ZONE, ZONE_LOWER, roleLabel } from "@/lib/labels";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, usePathname, useSearchParams } from "next/navigation";
import { usePermissions, usePermission, useAnyPermission } from "@/hooks/use-permission";
import { useCurrentUser } from "@/lib/queries/current-user";
import { PERM, programmeCapabilities, STUDENT_PROFILE_PERMISSIONS } from "@/lib/permissions";
import {
  ApiError, fetchSchools, getBatchImpact,
  type BatchImpact, type ProgrammeContentKind,
  type ProgrammeOverview, type ProgrammeStudent, type SchoolOption,
  type ProgrammeReachVia, type ProgrammeSchool, type ProgrammeMember,
} from "@/lib/api";
import {
  useAssignableBatches, useAssignableContent, useEligibleProgrammeMembers, useProgramme,
  useProgrammeBatches, useProgrammeContent, useProgrammeMembers, useProgrammeSchools,
  useProgrammeOverview, useProgrammeStudents, useEligibleProgrammeStudents,
} from "@/lib/queries/programmes";
import {
  useAssignProgrammeContent, useAttachProgrammeBatch, useAttachProgrammeSchool,
  useDetachProgrammeBatch, useDetachProgrammeSchool, useReleaseProgrammeContent,
  useAddProgrammeMember, useAddProgrammeStudents, useRemoveProgrammeMember, useUpdateProgramme,
} from "@/lib/mutations/programmes";
import {
  cardStyle, errorStyle, formLabelStyle, inputStyle, labelStyle, memberBadge,
  linkBtnStyle, noticeStyle, primaryButton, secondaryButton, tdStyle, thStyle, titleStyle,
} from "../styles";
import { SearchMultiPicker } from "@/components/SearchMultiPicker";
import { EntityLink } from "../_components/entity-link";
import { useRowNavigation } from "../_components/use-row-navigation";
import { readProgrammeState, updateProgrammeUrl, withFrom } from "@/lib/nav";
import { useCurrentUrl } from "@/lib/useCurrentUrl";
import { BackLink } from "@/components/back-link";
import { useT } from "@/lib/i18n";
import { msg, type Translate } from "@/lib/i18n/core";

/**
 * Not every message worth showing is a failure. Attaching content that another
 * programme also uses SUCCEEDS — it just grants less than the operator may
 * expect — and rendering that in the red error box read as "this did not work".
 */
type BannerTone = "error" | "info";
type Banner = { text: string; tone: BannerTone };
type Notify = (message: string | null, tone?: BannerTone) => void;

/**
 * What membership means, stated in the UI so it is not folklore.
 *
 * This used to be a level-by-level table — OWNER administers, EDITOR edits,
 * VIEWER reads. Backend migration 119 retired those: adding someone puts them in
 * the programme, and what they may do there is decided by their permissions.
 * Saying so plainly is the point, because the old screen let an operator believe
 * the dropdown was the authority when the permission always was.
 */
const MEMBERSHIP_HELP =
  msg("Adds them to this programme. Actions follow their effective permissions. Operational access remains limited to their assigned batches and permitted scope.");

/**
 * The hub is a workspace, not a report, so it is tabbed rather than a single
 * stacked scroll. The old page rendered all five sections at once, which meant
 * every visit fetched members, content, schools and batches even when the
 * operator came to do one thing — and put the destructive Archive control
 * directly under the batch table.
 *
 * Tabs also make the roster affordable: students are only fetched once that tab
 * is opened.
 */
const TABS = [
  { key: "overview", label: msg("Overview") },
  { key: "people",   label: msg("People") },
  { key: "students", label: msg("Students") },
  { key: "schools",  label: msg("Schools") },
  { key: "batches",  label: msg("Batches") },
  { key: "content",  label: msg("Content") },
  { key: "settings", label: msg("Settings") },
] as const;
type TabKey = (typeof TABS)[number]["key"];

function tabStyle(active: boolean): React.CSSProperties {
  return {
    padding: "10px 18px",
    border: "none",
    borderRadius: "10px",
    background: active ? "rgba(10,190,98,0.12)" : "transparent",
    color: active ? "#046b45" : "rgba(3,72,82,0.65)",
    fontFamily: "var(--font-heading)",
    fontWeight: 700,
    fontSize: "13px",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
}

export default function ProgrammeDetailPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { has } = usePermissions();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data: me } = useCurrentUser();

  const { data: programme, isLoading, error } = useProgramme(id);
  // Overview lands first. People was the default because it was the only tab
  // when this page was a membership editor; the hub now answers "how is this
  // programme doing" before "who is on it", and the numbers are the cheapest
  // thing here to fetch.
  const { tab } = readProgrammeState(params);
  const setTab = (tab: TabKey) => router.replace(updateProgrammeUrl(pathname, params, { tab }), { scroll: false });
  const [banner, setBanner] = useState<Banner | null>(null);
  const notify: Notify = (message, tone = "error") =>
    setBanner(message === null ? null : { text: message, tone });

  const isMember = Boolean(programme?.is_member);
  const capabilities = programmeCapabilities(has, isMember);
  const mayAdminister = capabilities.manage;
  // Assigning a student writes users.programme_id, so the button needs the user
  // edit right on top of administering this programme. The server enforces the
  // same three; this only decides whether the control is worth showing.
  const mayAssignStudents = mayAdminister && capabilities.students && has(PERM.user_management.edit);

  if (isLoading) return <div style={{ color: "rgba(3,72,82,0.6)" }}>{t("Loading…")}</div>;
  if (error || !programme) {
    return (
      <div style={errorStyle}>
        {error instanceof ApiError && error.status === 404
          ? t("Programme not found, or you are not a member of it.")
          : t("Failed to load programme.")}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <BackLink fallback="/dashboard/programmes" style={{ ...linkBtnStyle, alignSelf: "flex-start" }} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div style={labelStyle}>{programme.kind}{programme.state ? ` · ${programme.state}` : ""}</div>
          <h1 style={titleStyle}>
            {programme.name}
            {programme.status === "ARCHIVED" && (
              <span style={{ marginLeft: 12, fontSize: 13, fontWeight: 600, color: "rgba(3,72,82,0.45)" }}>
                {t("Archived")}
              </span>
            )}
          </h1>
          <div style={{ fontFamily: "monospace", fontSize: 12, color: "rgba(3,72,82,0.5)", marginTop: 4 }}>
            {programme.code}
          </div>
        </div>
        {/* The role label is presentation; effective permissions decide actions. */}
        {isMember && me?.role?.code && (
          <span style={memberBadge()}>{t(roleLabel(me.role.code))}</span>
        )}
      </div>

      {programme.status === "ARCHIVED" && (
        <div style={noticeStyle}>
          {t("This programme is archived. Editors cannot edit its content while it stays archived. Programme administrators keep administrative access, so this can be undone below.")}
        </div>
      )}
      {banner && (
        <div style={banner.tone === "error" ? errorStyle : noticeStyle}>{t(banner.text)}</div>
      )}

      <div
        role="tablist"
        aria-label={t("Programme sections")}
        style={{ display: "flex", gap: 4, flexWrap: "wrap", borderBottom: "1px solid rgba(3,72,82,0.08)", paddingBottom: 8 }}
      >
        {TABS.filter((tb) => tb.key !== "students" || capabilities.students).map((tb) => (
          <button
            key={tb.key}
            role="tab"
            aria-selected={tab === tb.key}
            style={tabStyle(tab === tb.key)}
            onClick={() => { setTab(tb.key); notify(null); }}
          >
            {t(tb.label)}
          </button>
        ))}
      </div>

      {tab === "people" && (
        <PeopleSection
          programmeId={id}
          canManage={capabilities.manageMembers}
          onError={notify}
        />
      )}
      {tab === "students" && (capabilities.students ? <StudentsSection programmeId={id} canAssign={mayAssignStudents} onError={notify} /> : <div style={noticeStyle}>{t("Student access requires the View Students permission.")}</div>)}
      {tab === "overview" && <OverviewSection programmeId={id} />}
      {tab === "schools" && <SchoolsSection programmeId={id} canManage={mayAdminister} onError={notify} />}
      {tab === "batches" && <BatchesSection programmeId={id} canManage={mayAdminister} onError={notify} />}
      {tab === "content" && <ContentSection programmeId={id} canManage={mayAdminister} onError={notify} />}
      {tab === "settings" && (
        mayAdminister
          ? <DangerSection programmeId={id} status={programme.status} onError={notify} />
          : (
            <div style={noticeStyle}>
              {t.rich("Changing a programme’s settings needs the {permission} permission and access to administer this programme.", { permission: <strong>{t("Manage Programmes")}</strong> })}
            </div>
          )
      )}
    </div>
  );
}

// ── people ───────────────────────────────────────────────────────────────────

/**
 * Staff order, broadest first. The hub groups people by ROLE rather than by
 * membership level because that is the question an operator actually arrives
 * with — "who runs this programme, and who is on the ground" — and because the
 * programme-root design makes the role the thing that decides reach.
 *
 * Roles are read from the data, so a role added later still renders; this list
 * only fixes the order of the ones we know about.
 */
const ROLE_ORDER = ["SUPER_ADMIN", "PROGRAM_MANAGER", "ZONAL_MANAGER", "FELLOW"];

function roleRank(role: string): number {
  const i = ROLE_ORDER.indexOf(role);
  return i === -1 ? ROLE_ORDER.length : i;
}

function PeopleSection({
  programmeId, canManage, onError,
}: { programmeId: string; canManage: boolean; onError: Notify }) {
  const t = useT();
  const { data: members = [], isLoading } = useProgrammeMembers(programmeId);
  const canSeeContacts = usePermission(PERM.staff.view_contacts);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);
  const addMember = useAddProgrammeMember();
  const removeMember = useRemoveProgrammeMember();

  const [adding, setAdding] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);

  // Gated on programme ownership, not on user_management.view. Using GET /users
  // here meant only a SUPER_ADMIN ever saw candidates: PROGRAM_MANAGER holds
  // programmes.manage_members but not user_management.view, so the picker 403'd
  // for exactly the role that staffs programmes — and the error was swallowed,
  // leaving an empty dropdown with no explanation.
  //
  // The endpoint already excludes students and existing members, so the filter
  // that used to live here is gone: one answer, on the server.
  const {
    data: candidates = [],
    isLoading: loadingStaff,
    error: staffError,
  } = useEligibleProgrammeMembers(programmeId, adding);

  async function run(fn: () => Promise<unknown>) {
    onError(null);
    try { await fn(); } catch (e) {
      onError(e instanceof ApiError ? e.message : msg("Something went wrong."));
    }
  }

  // Two sections, then roles inside each. The split is the point: a seated
  // member is a `programme_members` row and can be removed here; a derived one
  // is reached because a school they run was attached, grants no authority at
  // all, and cannot be removed from this page — you detach the school instead.
  const sections = useMemo(() => {
    const bySource = (src: ProgrammeMember["source"]) => {
      const by = new Map<string, ProgrammeMember[]>();
      for (const m of members.filter((x: ProgrammeMember) => x.source === src)) {
        by.set(m.role, [...(by.get(m.role) ?? []), m]);
      }
      return [...by.entries()]
        .sort(([a], [b]) => roleRank(a) - roleRank(b) || a.localeCompare(b))
        .map(([role, rows]) => [role, [...rows].sort((x, y) => x.name.localeCompare(y.name))] as const);
    };
    return [
      { src: "MEMBER" as const, label: msg("Seated in this programme"), groups: bySource("MEMBER") },
      { src: "SCHOOL" as const, label: msg("Reached through a school"), groups: bySource("SCHOOL") },
    ];
  }, [members]);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("People")}</h2>
        {canManage && !adding && (
          <button style={secondaryButton} onClick={() => setAdding(true)}>{t("Add member")}</button>
        )}
      </div>

      {canManage && adding && (
        <div style={{ ...cardStyle, padding: 16, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 300px" }}>
            <label style={formLabelStyle}>{t("Staff members")}</label>
            <SearchMultiPicker
              options={candidates.map((u) => ({
                id: u.user_id,
                label: u.name,
                sublabel: [t(u.role), canSeeContacts ? u.email : null].filter(Boolean).join(" · "),
              }))}
              value={picks}
              onChange={setPicks}
              isLoading={loadingStaff}
              disabled={Boolean(staffError)}
              placeholder={t("Search staff by name, role or email…")}
              emptyText={t("No staff left to add.")}
            />
            {/* An empty picker is indistinguishable from a failed one unless
                the failure is said out loud. */}
            {staffError && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#b91c1c" }}>
                {t(staffError instanceof ApiError
                  ? staffError.message
                  : "Failed to load staff.")}
              </div>
            )}
          </div>
          <div style={{ flex: "0 1 260px" }}>
            <div style={{ fontSize: 11, color: "rgba(3,72,82,0.5)", marginTop: 24 }}>
              {t(MEMBERSHIP_HELP)}
              {picks.length > 1 ? t(" Applies to all {count} selected.", { count: picks.length }) : ""}
            </div>
          </div>
          <button
            style={{ ...primaryButton, opacity: picks.length === 0 || addMember.isPending ? 0.6 : 1 }}
            disabled={picks.length === 0 || addMember.isPending}
            onClick={() => run(async () => {
              // Sequential on purpose: each add is its own authority check, and
              // a partial success must say exactly who failed.
              const failed: string[] = [];
              for (const userId of picks) {
                try {
                  await addMember.mutateAsync({ id: programmeId, userId });
                } catch {
                  const who = candidates.find((c) => c.user_id === userId);
                  failed.push(who?.name ?? userId);
                }
              }
              if (failed.length > 0) {
                setPicks(picks.filter((p) => failed.includes(candidates.find((c) => c.user_id === p)?.name ?? p)));
                throw new ApiError(
                  t("Added {done} of {total} — failed: {names}.", { done: picks.length - failed.length, total: picks.length, names: failed.join(", ") }),
                  400,
                );
              }
              setPicks([]); setAdding(false);
            })}
          >
            {addMember.isPending ? t("Adding…") : picks.length > 1 ? t("Add {count}", { count: picks.length }) : t("Add")}
          </button>
          <button style={secondaryButton} onClick={() => { setAdding(false); setPicks([]); }}>{t("Cancel")}</button>
        </div>
      )}

      <div style={cardStyle}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("Name")}</th>
              <th style={thStyle}>{t("Role")}</th>

              {canManage && <th style={thStyle} />}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td style={tdStyle} colSpan={4}>{t("Loading…")}</td></tr>}
            {!isLoading && members.length === 0 && (
              <tr><td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={4}>{t("No one is on this programme yet.")}</td></tr>
            )}
            {sections.map((section) => section.groups.length === 0 ? null : (
              <Fragment key={section.src}>
                {/* Only the derived section announces itself. "Seated in this
                    programme" named the default — every members table in the app
                    lists members — and cost a row of vertical space to say so. The
                    school banner has to stay: those rows carry no membership, no
                    Remove button, and disappear when the school is detached, none
                    of which is visible from the row itself. */}
                {section.src === "SCHOOL" && (
                  <tr style={{ background: "rgba(3,72,82,0.06)", borderTop: "2px solid rgba(3,72,82,0.10)" }}>
                    <td style={{ ...tdStyle, ...labelStyle, paddingTop: 12, paddingBottom: 12 }} colSpan={canManage ? 4 : 3}>
                      {t(section.label)}
                      <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0, marginLeft: 8, color: "rgba(3,72,82,0.55)" }}>
                        {t("— their school responsibility connects them here. Actions and operational access follow their effective permissions and assigned batches.")}
                      </span>
                    </td>
                  </tr>
                )}
                {section.groups.map(([role, rows]) => (
                  <Fragment key={`${section.src}-${role}`}>
                    <tr style={{ background: "rgba(3,72,82,0.03)", borderTop: "1px solid rgba(3,72,82,0.06)" }}>
                      <td style={{ ...tdStyle, ...labelStyle, paddingTop: 10, paddingBottom: 10 }} colSpan={canManage ? 4 : 3}>
                        {t(roleLabel(role))} · {rows.length}
                      </td>
                    </tr>
                    {rows.map((m) => (
                      <tr key={m.user_id} style={{ borderTop: "1px solid rgba(3,72,82,0.06)" }}>
                        <td style={tdStyle}>
                          <button style={linkBtnStyle} aria-expanded={selectedMember === m.user_id} onClick={() => setSelectedMember(selectedMember === m.user_id ? null : m.user_id)}>{m.name}</button>
                          {selectedMember === m.user_id && <div style={{ marginTop: 6, fontSize: 12 }}>{t(roleLabel(m.role))} · {m.source === "MEMBER" ? t("Programme member") : t("School responsibility")}</div>}
                          {canSeeContacts && m.email && <div style={{ fontSize: 12, color: "rgba(3,72,82,0.5)" }}>{m.email}</div>}
                          {m.via_schools.length > 0 && (
                            <div style={{ marginTop: 4, display: "flex", gap: 6, flexWrap: "wrap" }}>
                              {m.via_schools.map((v) => (
                                <span
                                  key={v.school_id}
                                  style={{
                                    fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999,
                                    background: "rgba(59,130,246,0.10)", color: "#1d4ed8",
                                  }}
                                  title={
                                    v.cause === "IN_CHARGE"
                                      ? t("They are the in-charge of this attached school.")
                                      : t("They manage the in-charge of this attached school.")
                                  }
                                >
                                  {t.rich("via {school}", { school: <EntityLink href={`/dashboard/schools/${v.school_id}`} permissions={[PERM.schools.view]}>{v.name}</EntityLink> })}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td style={tdStyle}>{t(roleLabel(m.role))}</td>
                        {canManage && (
                          <td style={{ ...tdStyle, textAlign: "right" }}>
                            {/* No Remove on a derived row: there is no membership
                                to delete, and offering the button would promise an
                                effect the endpoint cannot deliver. */}
                            {m.source === "MEMBER" ? (
                              <button
                                style={{ ...linkBtnStyle, color: "#b91c1c" }}
                                onClick={() => run(() => removeMember.mutateAsync({ id: programmeId, userId: m.user_id }))}
                                title={
                                  m.via_schools.length > 0
                                    ? t("Removing their seat leaves them reachable through their school.")
                                    : undefined
                                }
                              >
                                {t("Remove")}
                              </button>
                            ) : (
                              <span style={{ fontSize: 12, color: "rgba(3,72,82,0.4)" }}>{t("via school")}</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── analytics ────────────────────────────────────────────────────────────────

function statCardWith(t: Translate, label: string, value: string, hint?: string, href?: string) {
  const body = (
    <>
      <div style={{ ...labelStyle, marginBottom: 6 }}>{label}</div>
      <div style={{ fontFamily: "var(--font-heading)", fontSize: 26, fontWeight: 700, color: "#034852" }}>
        {value}
      </div>
      {hint && <div style={{ fontSize: 11, color: "rgba(3,72,82,0.5)", marginTop: 4 }}>{hint}</div>}
    </>
  );
  const box: React.CSSProperties = { ...cardStyle, padding: "16px 18px", minWidth: 150, flex: "1 1 150px" };

  // A number that names a list people can act on is a link to that list. The
  // ones with nowhere useful to go stay inert rather than growing a fake affordance.
  if (href) {
    return (
      <Link
        key={label}
        href={href}
        style={{ ...box, display: "block", textDecoration: "none", color: "inherit", cursor: "pointer" }}
        aria-label={t("{label}: {value} — open list", { label, value })}
      >
        {body}
      </Link>
    );
  }

  return <div key={label} style={box}>{body}</div>;
}

/**
 * Programme-level numbers.
 *
 * The activity figures come from the immutable programme stamped on each fact
 * when it was written, NOT from the student's current programme. That is the
 * difference between "how did this programme do last term" and "how are the
 * people who happen to be in it today doing" — and only the first is stable when
 * someone transfers. Said on screen, because a number nobody can interpret is
 * worse than no number.
 */
function OverviewSection({ programmeId }: { programmeId: string }) {
  const t = useT();
  const statCard = (label: string, value: string, hint?: string, href?: string) => statCardWith(t, label, value, hint, href);
  const { data, isLoading, error } = useProgrammeOverview(programmeId);
  const { has } = usePermissions();
  const currentUrl = useCurrentUrl();
  const params = useSearchParams();
  const pathname = usePathname();
  const hub = (tab: TabKey) => updateProgrammeUrl(pathname, params, { tab });
  const doubtHref = (status: string) => has(PERM.doubts.view) ? withFrom(`/dashboard/doubts?status=${status}&programme_id=${programmeId}`, currentUrl) : undefined;

  if (isLoading) return <div style={{ color: "rgba(3,72,82,0.6)" }}>{t("Loading…")}</div>;
  if (error || !data) return <div style={errorStyle}>{t("Failed to load programme overview.")}</div>;

  const o: ProgrammeOverview = data;
  const contentTotal =
    o.content.courses + o.content.assignments + o.content.resources + o.content.quizzes;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("Overview")}</h2>

      <div>
        <div style={{ ...labelStyle, marginBottom: 8 }}>{t("Reach")}</div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {/* Two student measures, because one would now be a lie: `activity`
              below is read from the immutable programme stamped on each fact,
              while reach is current. With the school arm on, a student assigned
              elsewhere who attends a hosted school enters the first number and
              never the second. */}
          {statCard(t("Students reached"), String(o.reachable_students), undefined, has(PERM.students.view) ? hub("students") : undefined)}
          {statCard(t("Assigned to programme"), String(o.assigned_students), undefined, has(PERM.students.view) ? updateProgrammeUrl(pathname, params, { tab: "students", via: "PROGRAMME", page: 0 }) : undefined)}
          {statCard(t("Schools"), String(o.schools), undefined, hub("schools"))}
          {statCard(t("Batches"), String(o.batches), undefined, hub("batches"))}
          {statCard(t("Staff"), String(o.staff), undefined, hub("people"))}
        </div>
      </div>

      <div>
        <div style={{ ...labelStyle, marginBottom: 8 }}>{t("Content owned")}</div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {statCard(t("Courses"), String(o.content.courses), undefined, hub("content"))}
          {statCard(t("Assignments"), String(o.content.assignments), undefined, hub("content"))}
          {statCard(t("Resources"), String(o.content.resources), undefined, hub("content"))}
          {statCard(t("Quizzes"), String(o.content.quizzes), undefined, hub("content"))}
        </div>
        {contentTotal === 0 && (
          <div style={{ ...noticeStyle, marginTop: 10 }}>
            {t("No content yet.")}
          </div>
        )}
      </div>

      <div>
        <div style={{ ...labelStyle, marginBottom: 8 }}>{t("Activity")}</div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {statCard(t("Quiz attempts"), String(o.activity.attempts))}
          {statCard(t("Average score"), o.activity.avg_score === null ? "—" : `${o.activity.avg_score}%`,
            o.activity.avg_score === null ? t("no completed attempts yet") : undefined)}
          {statCard(t("Register marks"), String(o.activity.attendance_marks), t("Recorded in offline attendance registers"))}
          {statCard(t("Tracker records"), String(o.activity.tracker_records))}
        </div>
      </div>

      <div>
        <div style={{ ...labelStyle, marginBottom: 8 }}>{t("Doubts")}</div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {/* Read through optional access, because during a rolling deploy this
              page is served by the new frontend while some requests still land
              on an instance of the old API that has never heard of `doubts`.
              Dereferencing it flat would take the whole Overview tab down with a
              TypeError for the length of the rollout. */}
          {statCard(t("status::Open"), String(o.doubts?.open ?? 0), undefined, doubtHref("OPEN"))}
          {statCard(t("status::Answered"), String(o.doubts?.answered ?? 0), undefined, doubtHref("ANSWERED"))}
        </div>
      </div>
    </section>
  );
}

// ── students ─────────────────────────────────────────────────────────────────

/**
 * The programme's roster, read-only.
 *
 * There is no "add student" control here on purpose. A student joins a
 * programme by having `users.programme_id` set, or by being enrolled in one of
 * its batches — both of which happen in User management and Batches. Offering a
 * third way in here would create a fourth answer to "which programme is this
 * student in", which is the ambiguity the programme-root work exists to remove.
 *
 * `via` is shown because the two routes are not equivalent: a PROGRAMME student
 * belongs to it, whereas a BATCH student is reached through an owned batch and
 * would stop being reachable if that batch moved.
 */
/**
 * Assign existing students to this programme.
 *
 * Server-side search: the candidate set is every unassigned student the caller
 * reaches, which at programme scale is far too large to filter in the browser.
 * The picker reports the needle and renders whatever comes back, and the
 * select-all control acts on the matches for the CURRENT needle — so "every
 * unassigned student at this school" is one search and one click.
 *
 * Partial success is the normal outcome, not an error: students sitting in
 * another programme's batch, or carrying a different programme type, are
 * refused individually and named here.
 */
function AddStudentsPanel({
  programmeId, onClose, onError,
}: { programmeId: string; onClose: () => void; onError: Notify }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [picks, setPicks] = useState<string[]>([]);
  const [report, setReport] = useState<{ assigned: number; failed: Array<{ name: string; reason: string }> } | null>(null);
  const { data, isFetching, error } = useEligibleProgrammeStudents(programmeId, query, true);
  const addStudents = useAddProgrammeStudents();

  const rows = data?.rows ?? [];
  const options = rows.map((r) => ({
    id: r.user_id,
    label: r.name,
    sublabel: [
      r.roll_number,
      r.school_name,
      r.programme_type,
      r.reached ? t("already reached by this programme") : null,
    ].filter(Boolean).join(" · ") || undefined,
  }));

  return (
    <div style={{ ...cardStyle, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <label style={formLabelStyle}>{t("Add students")}</label>
        <button style={linkBtnStyle} onClick={onClose}>{t("Cancel")}</button>
      </div>

      <SearchMultiPicker
        options={options}
        value={picks}
        onChange={setPicks}
        onQueryChange={setQuery}
        isLoading={isFetching}
        disabled={Boolean(error)}
        placeholder={t("Search unassigned students by name, roll number or school…")}
        emptyText={t("No unassigned students to add.")}
      />

      {error && (
        <div style={{ fontSize: 12, color: "#b91c1c" }}>
          {t(error instanceof ApiError ? error.message : "Failed to load students.")}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: "rgba(3,72,82,0.5)" }}>
          {t("Only students who belong to no programme yet are listed. A student in another programme’s batch, or of a different programme type, is refused and named.")}
        </span>
        <button
          style={{ ...primaryButton, marginLeft: "auto", opacity: picks.length === 0 || addStudents.isPending ? 0.6 : 1 }}
          disabled={picks.length === 0 || addStudents.isPending}
          onClick={async () => {
            onError(null);
            setReport(null);
            try {
              const res = await addStudents.mutateAsync({ id: programmeId, userIds: picks });
              setPicks([]);
              setReport({ assigned: res.assigned, failed: res.failed });
              if (res.failed.length === 0) onClose();
            } catch (e) {
              onError(e instanceof ApiError ? e.message : msg("Failed to add students."));
            }
          }}
        >
          {addStudents.isPending ? t("Adding…") : picks.length > 1 ? t("Add {count}", { count: picks.length }) : t("Add")}
        </button>
      </div>

      {report && (
        <div style={noticeStyle}>
          <strong>{t.n(report.assigned, "{count} student added.", "{count} students added.", { count: report.assigned })}</strong>
          {report.failed.length > 0 && (
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12, color: "#b91c1c" }}>
              {report.failed.map((f) => (
                <li key={f.name}>{f.name} — {f.reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StudentsSection({
  programmeId, canAssign, onError,
}: { programmeId: string; canAssign: boolean; onError: Notify }) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const rowNav = useRowNavigation();
  const canSeeStudent = usePermission(PERM.students.view);
  const canReadProfile = useAnyPermission(...STUDENT_PROFILE_PERMISSIONS);
  const canOpenStudent = canSeeStudent && canReadProfile;
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const { data: schools = [] } = useProgrammeSchools(programmeId);

  const { q, school: schoolId, via, page } = readProgrammeState(params);
  const update = (changes: Parameters<typeof updateProgrammeUrl>[2]) => router.replace(updateProgrammeUrl(pathname, params, changes), { scroll: false });
  const PAGE = 200;

  const { data, isLoading, error, isPlaceholderData } = useProgrammeStudents(
    programmeId,
    true,
    {
      q: q || undefined,
      school_id: schoolId || undefined,
      via: via || undefined,
      limit: PAGE,
      offset: page * PAGE,
    },
  );
  const students = data?.rows ?? [];
  const total = data?.total ?? 0;
  const filtering = Boolean(q || schoolId || via);

  const viaBadge = (v: ProgrammeReachVia) => {
    const style: React.CSSProperties = {
      fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 999,
      background:
        v === "PROGRAMME" ? "rgba(10,190,98,0.12)"
        : v === "SCHOOL" ? "rgba(59,130,246,0.12)"
        : "rgba(3,72,82,0.07)",
      color:
        v === "PROGRAMME" ? "#046b45"
        : v === "SCHOOL" ? "#1d4ed8"
        : "rgba(3,72,82,0.7)",
    };
    const title =
      v === "PROGRAMME" ? t("Assigned to this programme directly.")
      : v === "SCHOOL" ? t("Attends a school attached to this programme. Detaching the school ends it.")
      : t("Enrolled in one of this programme's batches. Moving that batch would end it.");
    const label = v === "PROGRAMME" ? t("Programme") : v === "SCHOOL" ? t("School") : t("Batch");
    return <span key={v} style={style} title={title}>{label}</span>;
  };

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("Students")}</h2>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canAssign && !adding && (
            <button style={secondaryButton} onClick={() => setAdding(true)}>{t("Add students")}</button>
          )}
          <input
            style={{ ...inputStyle, width: 240 }}
            placeholder={t("Search name, roll number or school")}
            value={q}
            onChange={(e) => update({ q: e.target.value, page: 0 })}
          />
          <select
            style={{ ...inputStyle, width: 200 }}
            value={schoolId}
            onChange={(e) => update({ school: e.target.value, page: 0 })}
          >
            <option value="">{t("All schools")}</option>
            {schools.map((sc: ProgrammeSchool) => (
              <option key={sc.school_id} value={sc.school_id}>{sc.name}</option>
            ))}
          </select>
          <select
            style={{ ...inputStyle, width: 170 }}
            value={via}
            onChange={(e) => update({ via: e.target.value as "" | ProgrammeReachVia, page: 0 })}
          >
            <option value="">{t("Reached any way")}</option>
            <option value="PROGRAMME">{t("Assigned to programme")}</option>
            <option value="BATCH">{t("Through a batch")}</option>
            <option value="SCHOOL">{t("Through a school")}</option>
          </select>
        </div>
      </div>

      {canAssign && adding && (
        <AddStudentsPanel
          programmeId={programmeId}
          onClose={() => setAdding(false)}
          onError={onError}
        />
      )}

      {error && <div style={errorStyle}>{t("Failed to load students.")}</div>}

      {!isLoading && total > 0 && (
        <div style={noticeStyle}>
          {filtering
            ? t.n(total, "{count} matching student", "{count} matching students", { count: total })
            : t.n(total, "{count} student", "{count} students", { count: total })}
          {total > PAGE && t(" · showing {from}–{to}", { from: page * PAGE + 1, to: Math.min((page + 1) * PAGE, total) })}
        </div>
      )}

      <div style={{ ...cardStyle, opacity: isPlaceholderData ? 0.6 : 1 }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("Name")}</th>
              <th style={thStyle}>{t("Roll number")}</th>
              <th style={thStyle}>{t("School")}</th>
              <th style={thStyle}>{t("Reached via")}</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td style={tdStyle} colSpan={4}>{t("Loading…")}</td></tr>}
            {!isLoading && total === 0 && !filtering && (
              <tr>
                <td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={4}>
                  {t("No students yet. A student joins by being assigned to this programme in User management, by being enrolled in one of its batches, or by attending one of its attached schools.")}
                </td>
              </tr>
            )}
            {!isLoading && total === 0 && filtering && (
              <tr><td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={4}>{t("No student matches these filters.")}</td></tr>
            )}
            {students.map((s: ProgrammeStudent) => (
              <tr
                key={s.user_id}
                style={{ borderTop: "1px solid rgba(3,72,82,0.06)" }}
                {...(canOpenStudent ? rowNav(`/dashboard/students/${s.user_id}`) : {})}
              >
                <td style={tdStyle}>
                  <EntityLink
                    href={`/dashboard/students/${s.user_id}`}
                    permissions={STUDENT_PROFILE_PERMISSIONS}
                    requiredPermissions={[PERM.students.view]}
                  >
                    {s.name}
                  </EntityLink>
                  {s.status !== "ACTIVE" && (
                    <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: "rgba(3,72,82,0.45)" }}>
                      {t(s.status)}
                    </span>
                  )}
                </td>
                <td style={{ ...tdStyle, fontFamily: "monospace", fontSize: 13 }}>{s.roll_number ?? "—"}</td>
                <td style={tdStyle}>{s.school_name ?? "—"}</td>
                <td style={tdStyle}>
                  <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                    {s.via.map(viaBadge)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {total > PAGE && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end" }}>
          <button style={secondaryButton} disabled={page === 0} onClick={() => update({ page: page - 1 })}>
            {t("Previous")}
          </button>
          <button
            style={secondaryButton}
            disabled={(page + 1) * PAGE >= total}
            onClick={() => update({ page: page + 1 })}
          >
            {t("Next")}
          </button>
        </div>
      )}
    </section>
  );
}

const KINDS: Array<{ key: ProgrammeContentKind; label: string; one: string; row: string }> = [
  { key: "courses", label: msg("Courses"), one: "course", row: msg("Course") },
  { key: "assignments", label: msg("Assignments"), one: "assignment", row: msg("Assignment") },
  { key: "resources", label: msg("Resources"), one: "resource", row: msg("Resource") },
  // Quizzes joined in migration 129. Only standalone ones appear: a module quiz
  // belongs to whoever owns its course, so it is assigned by assigning the
  // course, and offering a second way here is how the two start to disagree.
  { key: "quizzes", label: msg("Quizzes"), one: "quiz", row: msg("Quiz") },
];

/**
 * Where each content kind lives, and what it takes to open it.
 *
 * Resources open the focused list entry; quizzes open the existing builder
 * with its own read/write gates. Each destination keeps the hub return URL.
 */
const CONTENT_HREF: Record<string, ((id: string) => string) | undefined> = {
  courses: (id) => `/dashboard/courses/${id}`,
  assignments: (id) => `/dashboard/assignments/${id}`,
  quizzes: (id) => `/dashboard/quiz-builder/${id}`,
  resources: (id) => `/dashboard/resources?focus=${id}`,
};
const CONTENT_PERMS: Record<string, readonly string[]> = {
  courses: [PERM.courses.view],
  assignments: [PERM.assignments.view],
  resources: [PERM.resources.view],
  quizzes: [PERM.test_bank.view],
};

const KIND_ROW_LABEL = Object.fromEntries(KINDS.map((k) => [k.key, k.row])) as Record<
  ProgrammeContentKind,
  string
>;

/**
 * What the programme owns, and what owning it grants.
 *
 * Two things are deliberately explicit rather than implied:
 *
 *  - `editable: false` is shown, not hidden. A course a foreign programme also
 *    teaches is owned here but the resolver fails closed on it, so members get
 *    no edit rights. A row that looks granted and is not is worse than a
 *    warning.
 *  - Courses, assignments and resources appear; quizzes and bundles do not.
 *    Those two carry the same ownership column but nothing reads it, so
 *    offering them would report a grant that does not exist.
 *  - Resources are the strictest of the three. One is offered here only when it
 *    targets batches this programme has claimed. A resource aimed at a whole
 *    school never qualifies, because hosting a school is not the same as owning
 *    its students, so no programme can be said to bound who it reaches.
 */
function ContentSection({
  programmeId, canManage, onError,
}: { programmeId: string; canManage: boolean; onError: Notify }) {
  const t = useT();
  const { data: owned = [], isLoading } = useProgrammeContent(programmeId);
  const assign = useAssignProgrammeContent();
  const release = useReleaseProgrammeContent();

  const [kind, setKind] = useState<ProgrammeContentKind>("courses");
  const [search, setSearch] = useState("");
  const [picks, setPicks] = useState<string[]>([]);
  const { data: assignable = [], isLoading: loadingPick } =
    useAssignableContent(programmeId, kind, search, canManage);

  // AUTO-POPULATE. Anything the server marks `suggested` is already used by
  // this programme — taught on its batches, or carried by its bundles — so it
  // is pre-ticked and the admin only has to press Add.
  //
  // Seeded ONCE per kind, and never while a search is narrowing the list:
  // re-seeding would tick boxes again after somebody deliberately unticked
  // them, which is the difference between a helpful default and a control that
  // fights you. Suggesting is not claiming — the write still needs the click.
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    const key = `${programmeId}:${kind}`;
    if (seeded.current === key || search.trim() || assignable.length === 0) return;
    const suggested = assignable.filter((c) => c.suggested).map((c) => c.id);
    seeded.current = key;
    if (suggested.length > 0) setPicks(suggested);
  }, [programmeId, kind, search, assignable]);

  async function run(fn: () => Promise<unknown>) {
    onError(null);
    try { await fn(); } catch (e) {
      onError(e instanceof ApiError ? e.message : msg("Something went wrong."));
    }
  }

  const notEditable = owned.filter((c) => !c.editable).length;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("Content")}</h2>
      {canManage && (
        <div style={{ ...cardStyle, padding: 16, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: "0 0 150px" }}>
            <label style={formLabelStyle}>{t("Type")}</label>
            <select
              style={inputStyle}
              value={kind}
              onChange={(e) => { setKind(e.target.value as ProgrammeContentKind); setPicks([]); setSearch(""); }}
            >
              {KINDS.map((k) => <option key={k.key} value={k.key}>{t(k.label)}</option>)}
            </select>
          </div>
          <div style={{ flex: "1 1 320px" }}>
            <label style={formLabelStyle}>{t("Add to programme")}</label>
            {/* Server-search mode: typing re-queries the assignable list (the
                server caps at 50), and picks made under one query survive the
                next — the picker caches every option it has seen. */}
            <SearchMultiPicker
              options={assignable.map((c) => ({ id: c.id, label: c.title, sublabel: c.why }))}
              value={picks}
              onChange={setPicks}
              onQueryChange={setSearch}
              isLoading={loadingPick}
              placeholder={t("Search {kind} by title…", { kind: t(kind) })}
              emptyText={
                kind === "quizzes"
                  ? t("Nothing available to add. Only standalone quizzes no programme owns are offered — a module quiz is assigned by assigning its course.")
                  : t("Nothing available to add. Only unassigned {kind} you created or were invited to manage are offered.", { kind: t(kind) })
              }
            />
          </div>
          <button
            style={{ ...primaryButton, opacity: picks.length === 0 || assign.isPending ? 0.6 : 1 }}
            disabled={picks.length === 0 || assign.isPending}
            onClick={() => run(async () => {
              // Sequential on purpose: each assign is its own double gate, and
              // a partial success must say exactly what failed.
              const failed: string[] = [];
              let shared = 0;
              for (const resourceId of picks) {
                try {
                  const r = await assign.mutateAsync({ id: programmeId, kind, resourceId });
                  if (!r.editable) shared += 1;
                } catch {
                  failed.push(resourceId);
                }
              }
              setPicks(failed);
              // Assigned but not editable is a real outcome, not a failure —
              // say so at the moment it happens rather than leaving the admin
              // to notice a grey badge later.
              if (shared > 0) {
                onError(
                  t.n(shared, "{count} added but another programme also uses it — members get ownership, not edit rights.", "{count} added but another programme also uses them — members get ownership, not edit rights.", { count: shared }),
                  "info",
                );
              }
              if (failed.length > 0) {
                throw new ApiError(
                  t("Added {done} of {total} — the rest stay selected, try again.", { done: picks.length - failed.length, total: picks.length }),
                  400,
                );
              }
            })}
          >
            {assign.isPending ? t("Adding…") : picks.length > 1 ? t("Add {count}", { count: picks.length }) : t("Add")}
          </button>
        </div>
      )}

      <div style={cardStyle}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("Title")}</th>
              <th style={thStyle}>{t("Type")}</th>
              <th style={thStyle}>{t("Created by")}</th>
              <th style={thStyle}>{t("Members can edit")}</th>
              {canManage && <th style={thStyle} />}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td style={tdStyle} colSpan={5}>{t("Loading…")}</td></tr>}
            {!isLoading && owned.length === 0 && (
              <tr>
                <td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={5}>
                  {t("This programme owns nothing yet, so membership grants no edit rights.")}
                </td>
              </tr>
            )}
            {owned.map((c) => (
              <tr key={`${c.kind}:${c.id}`} style={{ borderTop: "1px solid rgba(3,72,82,0.06)" }}>
                <td style={tdStyle}>
                  {(() => {
                    const to = CONTENT_HREF[c.kind];
                    return to ? (
                      <EntityLink href={to(c.id)} permissions={CONTENT_PERMS[c.kind] ?? []}>
                        {c.title}
                      </EntityLink>
                    ) : c.title;
                  })()}
                </td>
                <td style={tdStyle}>{t(KIND_ROW_LABEL[c.kind] ?? c.kind)}</td>
                <td style={tdStyle}>{c.created_by_name ?? "—"}</td>
                <td style={tdStyle}>
                  {c.editable
                    ? <span style={{ color: "#047857", fontWeight: 600 }}>{t("Yes")}</span>
                    : <span style={{ color: "#b45309" }} title={t("Another programme also uses this, so editing stays with its creator.")}>
                        {t("No — shared")}
                      </span>}
                </td>
                {canManage && (
                  <td style={{ ...tdStyle, textAlign: "right" }}>
                    <button
                      style={{ ...linkBtnStyle, color: "#b91c1c" }}
                      onClick={() => run(() => release.mutateAsync({ id: programmeId, kind: c.kind, resourceId: c.id }))}
                    >
                      {t("Remove")}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {notEditable > 0 && (
        <div style={{ fontSize: 12, color: "rgba(3,72,82,0.6)" }}>
          {t("{count} item(s) are owned but shared with another programme. Editing those stays with their creator — that is deliberate, so one programme cannot change material another programme's students are sitting.", { count: notEditable })}
        </div>
      )}
    </section>
  );
}

// ── schools ──────────────────────────────────────────────────────────────────

function SchoolsSection({
  programmeId, canManage, onError,
}: { programmeId: string; canManage: boolean; onError: Notify }) {
  const t = useT();
  const rowNav = useRowNavigation();
  const canOpenSchool = usePermission(PERM.schools.view);
  const { data: attached = [], isLoading } = useProgrammeSchools(programmeId);
  const attach = useAttachProgrammeSchool();
  const detach = useDetachProgrammeSchool();
  const [all, setAll] = useState<SchoolOption[]>([]);
  const [picks, setPicks] = useState<string[]>([]);

  useEffect(() => {
    if (!canManage || !canOpenSchool) return;
    fetchSchools().then(setAll).catch(() => setAll([]));
  }, [canManage, canOpenSchool]);

  const attachedIds = useMemo(() => new Set(attached.map((s) => s.school_id)), [attached]);
  const candidates = all.filter((s) => !attachedIds.has(s.id));

  async function run(fn: () => Promise<unknown>) {
    onError(null);
    try { await fn(); } catch (e) {
      onError(e instanceof ApiError ? e.message : msg("Something went wrong."));
    }
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("Schools")}</h2>

      {canManage && canOpenSchool && (
        <div style={{ ...cardStyle, padding: 16, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 320px" }}>
            <label style={formLabelStyle}>{t("Attach schools")}</label>
            <SearchMultiPicker
              options={candidates.map((s) => ({
                id: s.id,
                label: s.name,
                sublabel: [s.code, s.district, s.state].filter(Boolean).join(" · ") || undefined,
              }))}
              value={picks}
              onChange={setPicks}
              placeholder={t("Search schools by name, code or {zone}…", { zone: t(ZONE_LOWER) })}
              emptyText={t("No schools left to attach.")}
            />
          </div>
          <button
            style={{ ...primaryButton, opacity: picks.length === 0 || attach.isPending ? 0.6 : 1 }}
            disabled={picks.length === 0 || attach.isPending}
            onClick={() => run(async () => {
              const failed: string[] = [];
              for (const schoolId of picks) {
                try {
                  await attach.mutateAsync({ id: programmeId, schoolId });
                } catch {
                  failed.push(candidates.find((c) => c.id === schoolId)?.name ?? schoolId);
                }
              }
              setPicks([]);
              if (failed.length > 0) {
                throw new ApiError(
                  t("Attached {done} of {total} — failed: {names}.", { done: picks.length - failed.length, total: picks.length, names: failed.join(", ") }),
                  400,
                );
              }
            })}
          >
            {attach.isPending ? t("Attaching…") : picks.length > 1 ? t("Attach {count}", { count: picks.length }) : t("Attach")}
          </button>
        </div>
      )}

      <div style={cardStyle}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("School")}</th>
              <th style={thStyle}>{t(ZONE)}</th>
              <th style={thStyle}>{t("State")}</th>
              <th style={thStyle}>{t(IN_CHARGE)}</th>
              <th style={thStyle}>{t(ROLE_LABELS.ZONAL_MANAGER)}</th>
              {canManage && <th style={thStyle} />}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td style={tdStyle} colSpan={6}>{t("Loading…")}</td></tr>}
            {!isLoading && attached.length === 0 && (
              <tr><td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={6}>{t("No schools attached.")}</td></tr>
            )}
            {attached.map((s) => (
              <tr
                key={s.school_id}
                style={{ borderTop: "1px solid rgba(3,72,82,0.06)" }}
                {...(canOpenSchool ? rowNav(`/dashboard/schools/${s.school_id}`) : {})}
              >
                <td style={tdStyle}>
                  <EntityLink href={`/dashboard/schools/${s.school_id}`} permissions={[PERM.schools.view]}>
                    {s.name}
                  </EntityLink>
                </td>
                <td style={tdStyle}>{s.district ?? "—"}</td>
                <td style={tdStyle}>{s.state ?? "—"}</td>
                <td style={tdStyle}>{s.fellow_name ?? "—"}</td>
                <td style={tdStyle}>{s.zm_name ?? "—"}</td>
                {canManage && (
                  <td style={{ ...tdStyle, textAlign: "right" }}>
                    <button
                      style={{ ...linkBtnStyle, color: "#b91c1c" }}
                      onClick={() => run(() => detach.mutateAsync({ id: programmeId, schoolId: s.school_id }))}
                    >
                      {t("Detach")}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── batches ──────────────────────────────────────────────────────────────────

/**
 * programme > school > batch, the middle level.
 *
 * Unlike content, attaching a batch grants nobody anything — nothing reads
 * batches.programme_id for authority. It makes the batch a CONSUMER, and the
 * closure check treats a batch in this programme as foreign to a course another
 * programme owns. So attaching can REVOKE that programme's editors' rights on
 * their own course. The impact preview runs before the click, not after.
 *
 * Only batches at a school this programme already hosts can be offered: the 088
 * composite FK rejects anything else, so listing them would only produce errors.
 */
function BatchesSection({
  programmeId, canManage, onError,
}: { programmeId: string; canManage: boolean; onError: Notify }) {
  const t = useT();
  const rowNav = useRowNavigation();
  const canOpenBatch = usePermission(PERM.batches.view);
  const { data: attached = [], isLoading } = useProgrammeBatches(programmeId);
  const { data: assignable = [], isLoading: loadingPick } =
    useAssignableBatches(programmeId, canManage);
  const attach = useAttachProgrammeBatch();
  const detach = useDetachProgrammeBatch();

  const [picks, setPicks] = useState<string[]>([]);
  const [impact, setImpact] = useState<BatchImpact[] | null>(null);
  // Separate from `impact === null`, which also means "not checked yet". Folding
  // the two together made a failed check render nothing — neither the amber
  // warning nor the green all-clear — so the user pressed Attach blind, which is
  // the exact thing this preview exists to prevent.
  const [impactFailed, setImpactFailed] = useState(false);
  const [checking, setChecking] = useState(false);

  // Look up the consequence as soon as batches are chosen, so the warning is on
  // screen before Attach is pressed rather than after. The preview covers the
  // WHOLE selection: attaching three batches at once has the union of their
  // costs, and a warning that described only one of them would understate it.
  useEffect(() => {
    setImpact(null);
    setImpactFailed(false);
    if (picks.length === 0) return;
    let cancelled = false;
    setChecking(true);
    Promise.allSettled(picks.map((b) => getBatchImpact(programmeId, b)))
      .then((results) => {
        if (cancelled) return;
        // allSettled, not all: one failed lookup must not hide the impacts that
        // did come back — it downgrades the notice, it does not erase it.
        setImpact(mergeBatchImpacts(results.flatMap(result => result.status === "fulfilled" ? [result.value] : [])));
        setImpactFailed(results.some((r) => r.status === "rejected"));
      })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [programmeId, picks]);

  async function run(fn: () => Promise<unknown>) {
    onError(null);
    try { await fn(); } catch (e) {
      onError(e instanceof ApiError ? e.message : msg("Something went wrong."));
    }
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 style={{ ...titleStyle, fontSize: 17 }}>{t("Batches")}</h2>
      {canManage && (
        <div style={{ ...cardStyle, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 320px" }}>
              <label style={formLabelStyle}>{t("Add batches")}</label>
              <SearchMultiPicker
                options={assignable.map((b) => ({
                  id: b.id,
                  label: b.name,
                  sublabel: [
                    b.school_name,
                    b.course_count ? t.n(b.course_count, "{count} course", "{count} courses", { count: b.course_count }) : null,
                  ].filter(Boolean).join(" · ") || undefined,
                }))}
                value={picks}
                onChange={setPicks}
                isLoading={loadingPick}
                placeholder={t("Search batches by name or school…")}
                emptyText={t("No unassigned batches at this programme's schools.")}
              />
            </div>
            <button
              style={{ ...primaryButton, opacity: picks.length === 0 || attach.isPending ? 0.6 : 1 }}
              disabled={picks.length === 0 || attach.isPending}
              onClick={() => run(async () => {
                // The server reports what each attach actually cost. Discarding
                // it meant a no-op and a batch that revoked five courses looked
                // identical.
                const failed: string[] = [];
                let noop = 0;
                let revoked = 0;
                for (const batchId of picks) {
                  try {
                    const r = await attach.mutateAsync({ id: programmeId, batchId });
                    if (!r.attached) noop += 1;
                    revoked += r.revokes_edit_on;
                  } catch {
                    failed.push(assignable.find((b) => b.id === batchId)?.name ?? batchId);
                  }
                }
                setPicks([]);
                if (revoked > 0) {
                  onError(
                    t.n(revoked, "Batches added. {count} course owned by another programme is now shared, so their editors lost edit rights.", "Batches added. {count} courses owned by another programme are now shared, so their editors lost edit rights.", { count: revoked }),
                    "info",
                  );
                } else if (noop > 0 && failed.length === 0) {
                  onError(
                    noop === picks.length ? t("Already attached to this programme.") : t("{count} already attached to this programme.", { count: noop }),
                    "info",
                  );
                }
                if (failed.length > 0) {
                  throw new ApiError(
                    t("Attached {done} of {total} — failed: {names}.", { done: picks.length - failed.length, total: picks.length, names: failed.join(", ") }),
                    400,
                  );
                }
              })}
            >
              {attach.isPending ? t("Adding…") : picks.length > 1 ? t("Add {count}", { count: picks.length }) : t("Add")}
            </button>
          </div>

          {checking && (
            <div style={{ fontSize: 12, color: "rgba(3,72,82,0.5)" }}>{t("Checking impact…")}</div>
          )}
          {impact !== null && picks.length > 0 && (impact.length > 0 || (!checking && !impactFailed)) && (
            <BatchImpactNotice items={impact} />
          )}
          {impactFailed && !checking && (
            <div style={{ ...noticeStyle, borderColor: "#f59e0b", background: "rgba(245,158,11,0.06)" }}>
              {picks.length === 1
                ? t("Could not check what attaching this batch would affect. Adding it may still remove edit rights from another programme.")
                : t("Could not check what attaching every selected batch would affect. Adding them may still remove edit rights from another programme.")}
            </div>
          )}
        </div>
      )}

      <div style={cardStyle}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead style={{ background: "rgba(3,72,82,0.03)" }}>
            <tr>
              <th style={thStyle}>{t("Batch")}</th>
              <th style={thStyle}>{t("School")}</th>
              <th style={thStyle}>{t("Courses")}</th>
              <th style={thStyle}>{t("Status")}</th>
              {canManage && <th style={thStyle} />}
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td style={tdStyle} colSpan={5}>{t("Loading…")}</td></tr>}
            {!isLoading && attached.length === 0 && (
              <tr>
                <td style={{ ...tdStyle, color: "rgba(3,72,82,0.55)" }} colSpan={5}>
                  {t("No batches in this programme yet.")}
                </td>
              </tr>
            )}
            {attached.map((b) => (
              <tr
                key={b.id}
                style={{ borderTop: "1px solid rgba(3,72,82,0.06)" }}
                {...(canOpenBatch ? rowNav(`/dashboard/batches/${b.id}`) : {})}
              >
                <td style={tdStyle}>
                  <EntityLink href={`/dashboard/batches/${b.id}`} permissions={[PERM.batches.view]}>
                    {b.name}
                  </EntityLink>
                </td>
                <td style={tdStyle}>{b.school_name ?? "—"}</td>
                <td style={tdStyle}>{b.course_count}</td>
                <td style={tdStyle}>{b.status ? t(b.status) : "—"}</td>
                {canManage && (
                  <td style={{ ...tdStyle, textAlign: "right" }}>
                    <button
                      style={{ ...linkBtnStyle, color: "#b91c1c" }}
                      onClick={() => run(() => detach.mutateAsync({ id: programmeId, batchId: b.id }))}
                    >
                      {t("Remove")}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── archive ──────────────────────────────────────────────────────────────────

function DangerSection({
  programmeId, status, onError,
}: { programmeId: string; status: "ACTIVE" | "ARCHIVED"; onError: Notify }) {
  const t = useT();
  const update = useUpdateProgramme();
  const archived = status === "ARCHIVED";

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
      <h2 style={{ ...titleStyle, fontSize: 17 }}>{archived ? t("Restore") : t("Archive")}</h2>
      <div style={{ ...cardStyle, padding: 16, display: "flex", justifyContent: "flex-start", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <button
          style={archived ? primaryButton : { ...secondaryButton, color: "#b91c1c", borderColor: "rgba(185,28,28,0.3)" }}
          disabled={update.isPending}
          onClick={async () => {
            onError(null);
            try {
              await update.mutateAsync({ id: programmeId, payload: { status: archived ? "ACTIVE" : "ARCHIVED" } });
            } catch (e) {
              onError(e instanceof ApiError ? e.message : msg("Failed to update programme."));
            }
          }}
        >
          {archived ? t("Restore programme") : t("Archive programme")}
        </button>
      </div>
    </section>
  );
}

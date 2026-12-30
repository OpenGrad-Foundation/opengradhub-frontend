// Sidebar / nav metadata.
//
// PBAC: the *set* of modules a user sees comes entirely from the backend
// (`GET /users/me` → `data.modules`, which already applies role defaults +
// per-user overrides). This file only carries the static presentation bits —
// human label and href — keyed by the DB `modules.code`. There is no role→module
// table here any more; that lived in the old RBAC world.

import { TRACKER_NAME, PARTNER_TRACKER_NAME } from "./labels";
import { msg } from "./i18n/core";

export type RoleCode =
  | "SUPER_ADMIN"
  | "PROGRAM_MANAGER"
  | "ZONAL_MANAGER"
  | "FELLOW"
  | "STUDENT"
  | "GOVERNMENT"
  | "FUNDING_PARTNER";

// The modules that have a dashboard page / nav entry. `notifications` is a real
// PBAC module but is surfaced through the bell icon, not the sidebar, so it is
// intentionally absent here. Keys must match `modules.code` in the DB exactly.
export type ModuleKey =
  | "dashboard"
  | "courses"
  | "bundles"
  | "assessments"
  | "test_bank"
  | "assignments"
  | "live_classes"
  | "calendar"
  | "resources"
  | "doubts"
  | "inbox"
  | "analytics"
  | "reports"
  | "student_export"
  | "students"
  | "user_management"
  | "role_management"
  | "programmes"
  | "schools"
  | "batches"
  | "tracker"
  | "shared_tracker"
  | "attendance";

export type ModuleMeta = { label: string; href: string };

export const MODULE_META: Record<ModuleKey, ModuleMeta> = {
  dashboard:        { label: msg("Dashboard"),       href: "/dashboard" },
  courses:          { label: msg("Courses"),         href: "/dashboard/courses" },
  bundles:          { label: msg("Bundles"),         href: "/dashboard/bundles" },
  assessments:      { label: msg("Quizzes"),         href: "/dashboard/assessments" },
  test_bank:        { label: msg("Question Bank"),    href: "/dashboard/test-bank" },
  assignments:      { label: msg("Assignments"),     href: "/dashboard/assignments" },
  live_classes:     { label: msg("Live Classes"),    href: "/dashboard/live-classes" },
  calendar:         { label: msg("Calendar"),        href: "/dashboard/calendar" },
  resources:        { label: msg("Resources"),       href: "/dashboard/resources" },
  doubts:           { label: msg("Doubts"),          href: "/dashboard/doubts" },
  inbox:            { label: msg("Inbox"),            href: "/dashboard/inbox" },
  analytics:        { label: msg("Analytics"),       href: "/dashboard/analytics" },
  reports:          { label: msg("Reports"),         href: "/dashboard/reports" },
  student_export:   { label: msg("Student Export"),  href: "/dashboard/student-export" },
  students:         { label: msg("Students"),        href: "/dashboard/students" },
  user_management:  { label: msg("User Management"), href: "/dashboard/user-management" },
  role_management:  { label: msg("Role Management"), href: "/dashboard/role-management" },
  programmes:       { label: msg("Programmes"),      href: "/dashboard/programmes" },
  schools:          { label: msg("Schools"),         href: "/dashboard/schools" },
  batches:          { label: msg("Batches"),         href: "/dashboard/batches" },
  tracker:          { label: TRACKER_NAME,      href: "/dashboard/tracker" },
  // Its own module, not a view of the tracker's. The nav is built from effective
  // MODULES, so filing the partner permission under `tracker` would have pointed
  // a funding official at /dashboard/tracker — the internal page their
  // permissions refuse. Same label now, different href: one module, one link,
  // somewhere they can actually read.
  shared_tracker:   { label: PARTNER_TRACKER_NAME, href: "/dashboard/shared-tracker" },
  attendance:       { label: msg("Attendance"),      href: "/dashboard/attendance" },
};

/**
 * Modules that exist in the codebase but are deliberately NOT exposed yet.
 *
 * The attendance registers / OMR feature rode along with the FellowTracker
 * release because its commits are interleaved with the tracker ones below the
 * programme cut, not because it was ready to show. Hiding it here — rather than
 * ripping the code out of a branch that is already deployed — keeps the change
 * small and reversible: delete the key to turn the module back on.
 *
 * This is presentation only. The backend still grants the module and its routes
 * still answer, so anyone holding a direct URL or a token can reach it. It is a
 * "not finished, don't show it" switch, NOT an access control.
 *
 * Note the live-class attendance marking inside Live Classes is a different
 * feature and is intentionally untouched.
 */
export const HIDDEN_MODULE_KEYS: ReadonlySet<ModuleKey> = new Set<ModuleKey>([
  "attendance",
]);

// ── Collapsible sidebar groups ──────────────────────────────────────────────
//
// Module keys that nest under a collapsible sidebar group instead of sitting
// flat in the rail. Order *within* a group still follows MODULE_ORDER
// (MODULE_META declaration order); the groups themselves render in the order
// declared here, after the pinned Dashboard and before the flat remainder.
//
// Presentation-only: the *set* of granted modules still comes from the backend,
// so listing a key here never grants it. A group whose members are all ungranted
// renders nothing at all.
//
// A key must appear in at most one group.

export type NavGroupKey = "lms" | "management";

export type NavGroup = {
  key: NavGroupKey;
  label: string;
  /** localStorage key holding this group's persisted open/closed state. */
  storageKey: string;
  members: ReadonlySet<ModuleKey>;
};

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: "lms",
    label: msg("LMS"),
    storageKey: "sidebar.lms.open",
    members: new Set<ModuleKey>([
      "courses",
      "bundles",
      "assessments",   // "Quizzes"
      "test_bank",     // "Question Bank"
      "assignments",
      "live_classes",
      "calendar",
      "resources",
      "doubts",
      "analytics",
      "reports",
      "student_export",
    ]),
  },
  {
    key: "management",
    label: msg("Management"),
    storageKey: "sidebar.management.open",
    members: new Set<ModuleKey>([
      "students",
      "user_management",
      "role_management",
      "programmes",
      "schools",
      "batches",
    ]),
  },
];

// Every key claimed by some group — used to compute the flat remainder.
export const GROUPED_MODULE_KEYS: ReadonlySet<ModuleKey> = new Set<ModuleKey>(
  NAV_GROUPS.flatMap((g) => [...g.members]),
);

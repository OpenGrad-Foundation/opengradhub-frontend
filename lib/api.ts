import { msg } from "@/lib/i18n/core";

import type {
  CurrentUserResponse,
  SignInPayload,
  SignInResponse,
  SignUpPayload,
  SignUpResponse,
} from "./types";
import type { PracticePayload } from "./practiceStore";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000";

// ── Auth token store ───────────────────────────────────────────────────────────
// For Clerk mode: a getter fn is registered so every apiFetch call gets a fresh
// token (Clerk caches internally, so this is cheap). This avoids the race where
// sessionStorage cache hit sets isLoading=false synchronously but the async
// getToken() call hasn't completed yet, causing API calls to go out token-less.
// For custom auth mode: setApiAuthToken is called with the stored JWT.
let _apiToken: string | null = null;
let _tokenGetter: (() => Promise<string | null>) | null = null;
// Last auth header apiFetch used. Unload-time flushes (pagehide /
// visibilitychange) cannot await _tokenGetter — the page can be frozen before
// the promise settles — so they read this synchronously instead. A token that
// has since expired just 401s, and the caller keeps its buffered payload for
// replay on the next page load.
let _lastAuthHeader: Record<string, string> = {};

export function setApiAuthToken(token: string): void {
  _apiToken = token;
}

export function setApiTokenGetter(getter: () => Promise<string | null>): void {
  _tokenGetter = getter;
}

/**
 * Reset both auth-token holders. Called by the sign-out flow so any in-flight
 * fetch fired after sign-out can't still resolve a token for the previous user.
 * The next `useCurrentUser` render re-registers a fresh getter for the new user.
 */
export function clearApiAuth(): void {
  _apiToken = null;
  _tokenGetter = null;
  _lastAuthHeader = {};
}

async function resolveAuthHeader(): Promise<Record<string, string>> {
  let header: Record<string, string> = {};
  if (_tokenGetter) {
    const token = await _tokenGetter();
    header = token ? { Authorization: `Bearer ${token}` } : {};
  } else if (_apiToken) {
    header = { Authorization: `Bearer ${_apiToken}` };
  }
  return header;
}

/**
 * The most recently resolved auth header, without awaiting Clerk.
 * Only for unload-time requests that cannot survive an await — everything
 * else must go through apiFetch. Empty until the first apiFetch resolves.
 */
export function getCachedAuthHeaderSync(): Record<string, string> {
  return _lastAuthHeader;
}

/**
 * Drop-in replacement for `fetch` that injects the current auth token.
 * Explicit `Authorization` headers in `init` take precedence over the stored token.
 */
export async function apiFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const explicitHeaders = init?.headers as Record<string, string> | undefined;
  const authHdr = explicitHeaders?.Authorization
    ? { Authorization: explicitHeaders.Authorization }
    : await resolveAuthHeader();
  _lastAuthHeader = authHdr;
  const headers: Record<string, string> = {
    ...authHdr,
    ...explicitHeaders,
  };
  return fetch(typeof input === "string" ? input : input.toString(), {
    ...init,
    headers,
  });
}

const DEFAULT_RATE_LIMIT_WAIT_MS = 5_000;

export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  readonly retryAfterAt: number | undefined;

  constructor(message: string, response: Response | number) {
    super(message);
    this.name = "ApiError";
    this.status = typeof response === "number" ? response : response.status;
    const header = typeof response === "number" ? undefined : response.headers?.get?.("Retry-After")?.trim();
    const seconds = header && /^\d+$/.test(header) ? Number(header) : NaN;
    const milliseconds = seconds * 1_000;
    this.retryAfterMs = Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
    const wait = this.retryAfterMs ?? (this.status === 429 ? DEFAULT_RATE_LIMIT_WAIT_MS : undefined);
    this.retryAfterAt = wait === undefined ? undefined : Date.now() + wait;
  }
}

/**
 * Fetch the current user's profile from the backend.
 *
 * @param token - The bearer token to send. In custom mode this is the local JWT;
 *                in Clerk mode this is the Clerk session token from useAuth().getToken().
 */
export async function fetchCurrentUser(token: string) {
  const response = await apiFetch(`${API_BASE_URL}/users/me`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    const errorMessage =
      errorBody?.message ??
      (response.status === 401
        ? msg("Your session is not valid anymore. Please sign in again.")
        : msg("We could not load your local OpenGradHub profile."));

    throw new ApiError(errorMessage, response);
  }

  return (await response.json()) as CurrentUserResponse;
}

export async function signIn(payload: SignInPayload) {
  return postJson<SignInResponse>("/auth/sign-in", payload);
}

export async function signUp(payload: SignUpPayload) {
  return postJson<SignUpResponse>("/auth/sign-up", payload);
}

async function postJson<TResponse>(
  path: string,
  payload: SignInPayload | SignUpPayload,
) {
  const response = await apiFetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string | string[] } | null;

    const message = Array.isArray(errorBody?.message)
      ? errorBody.message[0]
      : errorBody?.message ?? msg("The request could not be completed.");

    throw new ApiError(message, response);
  }

  return (await response.json()) as TResponse;
}

// ── Users API ──────────────────────────────────────────────────

export type SafeUser = {
  id: string;
  name: string;
  role: string;
  programme_id?: string | null;
  programme_type: string | null;
  school_id: string | null;
  zone: string | null;
  state: string | null;
  school_code: string | null;
  district: string | null;
  status: string;
  email: string | null;
  roll_number: string | null;
  phone: string | null;
  created_at: string;
  manager_id: string | null;
  tempPassword?: string;
};

/**
 * Fetch all users. Optionally filter by role code (e.g. "FELLOW").
 */
export async function getUsers(role?: string): Promise<SafeUser[]> {
  const url = new URL(`${API_BASE_URL}/users`);
  if (role) url.searchParams.set("role", role);

  const response = await apiFetch(url.toString());

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch users."), response);
  }

  return (await response.json()) as SafeUser[];
}

export type UserListPage = {
  items: SafeUser[];
  /** Every match, not just this page. */
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
};

/** One page of the user-management list; search/role/status run on the server. */
export async function getUsersPage(params: {
  search?: string;
  role?: string;
  status?: string;
  limit: number;
  offset: number;
}): Promise<UserListPage> {
  const url = new URL(`${API_BASE_URL}/users`);
  if (params.search) url.searchParams.set("search", params.search);
  if (params.role) url.searchParams.set("role", params.role);
  if (params.status) url.searchParams.set("status", params.status);
  url.searchParams.set("limit", String(params.limit));
  url.searchParams.set("offset", String(params.offset));

  const response = await apiFetch(url.toString(), { cache: "no-store" });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch users."), response);
  }
  return (await response.json()) as UserListPage;
}

export type FellowOption = { id: string; name: string; email: string | null };

/**
 * Fetch the list of assignable fellows for school-picker dropdowns.
 * Calls GET /users/fellows — gated by schools.edit, not user_management.view.
 */
export async function getFellows(): Promise<FellowOption[]> {
  const response = await apiFetch(`${API_BASE_URL}/users/fellows`);

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch school in-charges."), response);
  }

  return (await response.json()) as FellowOption[];
}

export type StudentRosterItem = {
  id: string;
  name: string;
  email: string | null;
  roll_number: string | null;
  school_id: string | null;
  school_name: string | null;
  programme_type: string | null;
  state: string | null;
  district: string | null;
};

export type StudentRosterPage = {
  items: StudentRosterItem[];
  /** Full match count for the filters sent, independent of the page size. */
  total: number;
  limit: number;
  offset: number;
  /** More rows match than this page carries. */
  has_more: boolean;
  /** Legacy alias of `has_more`. */
  truncated: boolean;
  /** The caller's view is bounded by their scope — lets an empty list explain itself. */
  scope_limited: boolean;
};

export type StudentRosterQuery = {
  state?: string;
  district?: string;
  /** A school UUID, or the literal "none" for students with no school. */
  school_id?: string;
  /** School NAME substring. */
  school_name?: string;
  programme_type?: string;
  search?: string;
  /** Drop students already enrolled in this batch, so the counts stay honest. */
  exclude_batch_id?: string;
  limit?: number;
  offset?: number;
};

function rosterUrl(q: StudentRosterQuery): string {
  const url = new URL(`${API_BASE_URL}/users/students`);
  for (const [key, value] of Object.entries(q)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

/**
 * Fetch a page of the student roster via GET /users/students, which Program
 * Managers can access (analytics.view_manager) unlike GET /users
 * (user_management.view).
 *
 * FILTERING IS THE SERVER'S JOB. This used to fetch one unfiltered page and let
 * callers filter it in the browser, so every student sorting after the server's
 * row cap was invisible and unsearchable — the picker's own "narrow it down"
 * advice could not work, because the filters never left the browser.
 *
 * Per-caller PII at a constant URL: never cached.
 */
export async function getStudentRoster(q: StudentRosterQuery = {}): Promise<StudentRosterPage> {
  const response = await apiFetch(rosterUrl(q), { cache: "no-store" });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch students."), response);
  }
  return toRosterPage(await response.json());
}

/**
 * GET /users/students pages its response; older backends answer with a bare
 * array, and backends between the two answer without `has_more`. Normalise all
 * three so a shape mismatch degrades into a missing row cap warning rather than
 * a crash on `page.items.filter`.
 */
function toRosterPage(body: unknown): StudentRosterPage {
  if (Array.isArray(body)) {
    const items = body as StudentRosterItem[];
    return {
      items, total: items.length, limit: items.length, offset: 0,
      has_more: false, truncated: false, scope_limited: false,
    };
  }
  const page = (body ?? {}) as Partial<StudentRosterPage>;
  const items = page.items ?? [];
  const total = page.total ?? items.length;
  const offset = page.offset ?? 0;
  const hasMore = page.has_more ?? page.truncated ?? offset + items.length < total;
  return {
    items,
    total,
    limit: page.limit ?? items.length,
    offset,
    has_more: hasMore,
    truncated: hasMore,
    scope_limited: page.scope_limited ?? false,
  };
}

/**
 * Fetch a single user by ID (mock-friendly — no auth required).
 */
export async function getMe(id: string): Promise<SafeUser> {
  const response = await apiFetch(`${API_BASE_URL}/users/me?id=${encodeURIComponent(id)}`);

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to fetch user."),
      response,
    );
  }

  return (await response.json()) as SafeUser;
}

// ── Analytics API ────────────────────────────────────────────

export type AnalyticsStudent = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  programme_type: string | null;
  school_name: string | null;
  zone: string | null;
  status: string;
  created_at: string;
};

export type AnalyticsSchool = {
  id: string;
  name: string;
  district: string | null;
  state: string | null;
};

export type AnalyticsStudentFilters = {
  role?: string;
  programme_type?: string;
  status?: string;
  school_id?: string;
  zone?: string;
  state?: string;
  year?: number | string;
  from?: string;
  to?: string;
};

function buildAnalyticsParams(filters: AnalyticsStudentFilters) {
  // Scope (which schools/students the caller may see) is derived server-side
  // from the JWT — the client never sends `caller_role`/`caller_id`.
  const params = new URLSearchParams();

  if (filters.role) params.set("role", filters.role);
  if (filters.programme_type) params.set("programme_type", filters.programme_type);
  if (filters.status) params.set("status", filters.status);
  if (filters.school_id) params.set("school_id", filters.school_id);
  if (filters.zone) params.set("zone", filters.zone);
  if (filters.state) params.set("state", filters.state);
  if (filters.year !== undefined && filters.year !== null && String(filters.year).trim() !== "") {
    params.set("year", String(filters.year));
  }
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);

  return params;
}

export async function getAnalyticsSchools(): Promise<AnalyticsSchool[]> {
  const response = await apiFetch(`${API_BASE_URL}/analytics/schools`);

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch schools."), response);
  }

  return (await response.json()) as AnalyticsSchool[];
}

export async function getAnalyticsStudents(
  filters: AnalyticsStudentFilters,
): Promise<AnalyticsStudent[]> {
  const params = buildAnalyticsParams(filters);
  const qs = params.toString();
  const response = await apiFetch(
    `${API_BASE_URL}/analytics/students${qs ? `?${qs}` : ""}`,
  );

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to fetch students."),
      response,
    );
  }

  const body = (await response.json()) as { rows: AnalyticsStudent[]; total: number };
  return body.rows;
}

export type AnalyticsStudentsPage = {
  rows: AnalyticsStudent[];
  total: number;
};

export type AnalyticsStudentsPageParams = AnalyticsStudentFilters & {
  search?: string;
  limit?: number;
  offset?: number;
};

export async function getAnalyticsStudentsPaged(
  params: AnalyticsStudentsPageParams,
): Promise<AnalyticsStudentsPage> {
  const sp = buildAnalyticsParams(params);
  if (params.search) sp.set("search", params.search);
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  const response = await apiFetch(
    `${API_BASE_URL}/analytics/students${qs ? `?${qs}` : ""}`,
  );
  if (!response.ok) {
    const e = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch students."), response);
  }
  return (await response.json()) as AnalyticsStudentsPage;
}

export async function downloadAnalyticsStudentsCsv(
  filters: AnalyticsStudentFilters,
  studentIds?: string[],
  includeMarks?: boolean,
): Promise<{ blob: Blob; filename: string }> {
  const response = await apiFetch(`${API_BASE_URL}/analytics/students/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filters,
      student_ids: studentIds,
      include_marks: includeMarks || false,
    }),
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to export students."),
      response,
    );
  }

  // Backend returns JSON { filename, data } where data is the CSV string — not a
  // binary blob with a Content-Disposition header. Build the Blob from data.
  const body = (await response.json()) as { filename?: string; data?: string };
  const blob = new Blob([body.data ?? ""], { type: "text/csv;charset=utf-8;" });
  const filename = body.filename || "opengrad_export.csv";

  return { blob, filename };
}

// ── Analytics Dashboard API ───────────────────────────────────

export type ManagerStudentRow = {
  id: string;
  name: string;
  completion_pct: number;
  best_score: number | null;
  avg_score: number | null;
  assignment_status: string;
};

export type QuizDistributionRow = {
  id: string;
  title: string;
  buckets: { label: string; count: number }[];
};

export type SchoolDetail = {
  school_id: string;
  school_name: string;
  enrolled_students: number;
  avg_completion: number;
  at_risk_count: number;
  courses: { id: string; title: string }[];
  section_scores: { section: string; avg_score: number }[];
  score_distribution: { label: string; count: number }[];
};

export async function getManagerAnalytics(
  courseId: string,
): Promise<{
  view: "students";
  students: ManagerStudentRow[];
  quiz_distribution: QuizDistributionRow[];
}> {
  const url = `${API_BASE_URL}/analytics/manager?course_id=${encodeURIComponent(courseId)}`;
  const res = await apiFetch(url);
  if (!res.ok) throw new ApiError(msg("Failed to fetch manager analytics."), res);
  return res.json() as Promise<{
    view: "students";
    students: ManagerStudentRow[];
    quiz_distribution: QuizDistributionRow[];
  }>;
}

// ── Programme Insights ─────────────────────────────────────────────────────

export type InsightsScope = {
  kind: "global" | "partner" | "programme" | "zone" | "school";
  label: string;
  school_ids?: string[];
  /** Present only for kind === "partner". [] means seated in nothing. */
  programme_ids?: string[];
  programme_filter: string | null;
  programme_filter_id: string | null;
};

export type InsightsResponse = {
  scope: InsightsScope;
  kpis: {
    students_reached:  { value: number; delta_pct: number | null; sparkline: number[] };
    districts_covered: { value: number; delta_pct: number | null; sparkline: number[] | null };
    ug_pg_split:       { ug: number; pg: number };
    avg_score:         { value: number; delta_pct: number | null; sparkline: number[] };
  };
  trend: Array<{ month: string; new_enrolments: number; avg_score: number | null }>;
  distribution: {
    entity: "district" | "school" | "course";
    rows: Array<{ id: string; name: string; count: number; avg_score: number | null }>;
  };
  needs_attention: null | {
    at_risk_students: Array<{
      id: string; name: string; school_name: string | null;
      completion_pct: number; avg_score: number | null;
      last_activity_at: string | null;
    }>;
    worst_quizzes: Array<{
      id: string; title: string; course_title: string;
      avg_score: number; attempts: number;
    }>;
  };
};

export type ProgrammeInsightsFilters = {
  programme?: string;
  /** A programme record ID. Mutually exclusive with the legacy kind filter. */
  programmeId?: string;
  state?: string;
  district?: string;
  schoolId?: string;
};

export async function getProgrammeInsights(
  filters: ProgrammeInsightsFilters = {},
): Promise<InsightsResponse> {
  const qs = new URLSearchParams();
  if (filters.programme)   qs.set("programme", filters.programme);
  if (filters.programmeId) qs.set("programme_id", filters.programmeId);
  if (filters.state)     qs.set("state", filters.state);
  if (filters.district)  qs.set("district", filters.district);
  if (filters.schoolId)  qs.set("school_id", filters.schoolId);
  const path = qs.toString() ? `?${qs}` : "";
  const res = await apiFetch(`${API_BASE_URL}/analytics/insights${path}`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch programme insights."), res);
  return (await res.json()) as InsightsResponse;
}

export async function getAnalyticsFilterProgrammes(): Promise<Array<{ id: string; name: string }>> {
  const res = await apiFetch(`${API_BASE_URL}/analytics/filters/programmes`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch programmes."), res);
  return (await res.json()) as Array<{ id: string; name: string }>;
}

export async function getAnalyticsFilterStates(programmeId?: string): Promise<string[]> {
  const qs = programmeId ? `?programme_id=${encodeURIComponent(programmeId)}` : "";
  const res = await apiFetch(`${API_BASE_URL}/analytics/filters/states${qs}`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch states."), res);
  return (await res.json()) as string[];
}

export async function getAnalyticsFilterDistricts(state?: string, programmeId?: string): Promise<string[]> {
  const qs = new URLSearchParams();
  if (state) qs.set("state", state);
  if (programmeId) qs.set("programme_id", programmeId);
  const res = await apiFetch(`${API_BASE_URL}/analytics/filters/districts${qs.size ? `?${qs}` : ""}`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch districts."), res);
  return (await res.json()) as string[];
}

export async function getAnalyticsFilterSchools(
  state?: string,
  district?: string,
  programmeId?: string,
): Promise<Array<{ id: string; name: string }>> {
  const qs = new URLSearchParams();
  if (state)    qs.set("state", state);
  if (district) qs.set("district", district);
  if (programmeId) qs.set("programme_id", programmeId);
  const path = qs.toString() ? `?${qs}` : "";
  const res = await apiFetch(`${API_BASE_URL}/analytics/filters/schools${path}`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch schools."), res);
  return (await res.json()) as Array<{ id: string; name: string }>;
}

export async function getSchoolDetail(
  schoolId: string,
  courseId?: string,
): Promise<SchoolDetail> {
  const params = new URLSearchParams({ school_id: schoolId });
  if (courseId) params.set("course_id", courseId);
  const res = await apiFetch(`${API_BASE_URL}/analytics/fellow/school?${params.toString()}`);
  if (!res.ok) throw new ApiError(msg("Failed to fetch school detail."), res);
  return (await res.json()) as SchoolDetail;
}

// ── Courses API ────────────────────────────────────────────────

export type Course = {
  id: string;
  title: string;
  description: string | null;
  programme_type: string;
  cover_image_url: string | null;
  locking_mode: string;
  access_type: string;
  status: string;
  tags: string[];
  created_by: string;
  created_at: string;
  lesson_count: number;
  quiz_count?: number;
  /** Management list only: caller is creator, collaborator, or SUPER_ADMIN. */
  can_manage?: boolean;
  /**
   * Management list view only: caller may edit this course's metadata and
   * curriculum. Wider than can_manage — it also covers programme editors, who
   * deliberately do NOT get the management view (student PII).
   */
  can_edit_content?: boolean;
  /** Staff listings only: which programme owns this course. */
  owner_programme_id?: string | null;
  owner_programme_name?: string | null;
  effective_scope_mode?: "LEGACY" | "PROGRAMME" | "GLOBAL";
};

export type CourseListParams = {
  programmeType?: string;
  studentId?: string;
  createdBy?: string;
  allStatuses?: boolean;
  /** "all" = browse-to-duplicate: every programme's ACTIVE courses (needs courses.create). */
  scope?: "all";
  search?: string;
  status?: string;
  accessType?: string;
  lockingMode?: string;
  tags?: string[];
  page?: number;
  pageSize?: number;
};

export type PaginatedCoursesResponse = {
  items: Course[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
};

function appendCourseListParams(url: URL, params: CourseListParams, paginate = false) {
  if (params.programmeType) url.searchParams.set("programme_type", params.programmeType);
  if (params.studentId) url.searchParams.set("student_id", params.studentId);
  if (params.createdBy) url.searchParams.set("created_by", params.createdBy);
  if (params.allStatuses) url.searchParams.set("all_statuses", "true");
  if (params.search) url.searchParams.set("search", params.search);
  if (params.status) url.searchParams.set("status", params.status);
  if (params.accessType) url.searchParams.set("access_type", params.accessType);
  if (params.lockingMode) url.searchParams.set("locking_mode", params.lockingMode);
  if (params.tags) {
    params.tags.forEach(tag => url.searchParams.append("tags", tag));
  }
  if (params.scope) url.searchParams.set("scope", params.scope);
  if (typeof params.page === "number") url.searchParams.set("page", String(params.page));
  if (typeof params.pageSize === "number") url.searchParams.set("page_size", String(params.pageSize));
  if (paginate) url.searchParams.set("paginate", "true");
}

/**
 * Fetch courses. Mode is determined by params:
 *   studentId   → enrolled courses for that student (ACTIVE only)
 *   createdBy   → all courses created by that user, all statuses (PM view)
 *   allStatuses → all courses regardless of status (SA view)
 *   default     → ACTIVE courses only
 */
export async function getCourses(
  programmeType?: string,
  studentId?: string,
  createdBy?: string,
  allStatuses?: boolean,
): Promise<Course[]> {
  const url = new URL(`${API_BASE_URL}/courses`);
  appendCourseListParams(url, { programmeType, studentId, createdBy, allStatuses });

  const response = await apiFetch(url.toString());

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch courses."), response);
  }

  return (await response.json()) as Course[];
}

export async function getCoursesPage(
  params: CourseListParams = {},
): Promise<PaginatedCoursesResponse> {
  const url = new URL(`${API_BASE_URL}/courses`);
  appendCourseListParams(url, params, true);

  const response = await apiFetch(url.toString());

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to fetch course catalogue."), response);
  }

  return (await response.json()) as PaginatedCoursesResponse;
}

/**
 * Enrol a student in a course.
 */
export async function assignCourse(
  studentId: string,
  courseId: string,
  assignedBy: string,
): Promise<{ id: string; student_id: string; course_id: string; enrolled_at: string }> {
  const response = await apiFetch(`${API_BASE_URL}/enrolments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId, course_id: courseId, assigned_by: assignedBy }),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to assign course."), response);
  }
  return (await response.json()) as { id: string; student_id: string; course_id: string; enrolled_at: string };
}

/**
 * Remove a single student's enrolment from a single course.
 */
export async function unassignCourse(
  studentId: string,
  courseId: string,
): Promise<{ removed: true; student_id: string; course_id: string }> {
  const response = await apiFetch(`${API_BASE_URL}/enrolments`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId, course_id: courseId }),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to remove student from course."), response);
  }
  return (await response.json()) as { removed: true; student_id: string; course_id: string };
}

/**
 * Get all courses a student is enrolled in.
 */
export async function getStudentEnrolments(studentId: string): Promise<Course[]> {
  const response = await apiFetch(`${API_BASE_URL}/users/${studentId}/enrolments`);
  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch enrolments."), response);
  }
  return (await response.json()) as Course[];
}

export type StudentCourse = Course & {
  total_lessons: number;
  completed_lessons: number;
  completion_percent: number;
};

export type CourseManagementActivity = {
  type: "LESSON_COMPLETED" | "QUIZ_SUBMITTED" | "ASSIGNMENT_SUBMITTED" | "ENROLLED";
  student_name: string;
  label: string;
  happened_at: string;
};

export type CourseManagementModuleSummary = {
  id: string;
  title: string;
  order_index: number;
  lesson_count: number;
  module_quiz: { id: string; title: string; published: boolean } | null;
  avg_completion_percent: number;
};

export type CourseManagementSummary = {
  course: Course;
  metrics: {
    enrolled_students: number;
    average_completion_percent: number;
    average_quiz_score_percent: number;
    assignment_submission_rate_percent: number;
    at_risk_students: number;
  };
  recent_activity: CourseManagementActivity[];
  module_progress: CourseManagementModuleSummary[];
};

export type CourseManagementStudentRow = {
  id: string;
  name: string;
  email: string | null;
  enrolled_at: string;
  progress_percent: number;
  completed_lessons: number;
  total_lessons: number;
  average_quiz_score_percent: number | null;
  assignment_status: string;
  last_active_at: string | null;
};

export type CourseManagementStudentDetail = CourseManagementStudentRow & {
  lessons: { id: string; title: string; module_title: string; is_complete: boolean; completed_at: string | null }[];
  quiz_attempts: { id: string; quiz_id: string; title: string; score_percent: number | null; passed: boolean | null; submitted_at: string | null }[];
  assignments: { id: string; title: string; status: string; score: number | null; submitted_at: string | null }[];
};

export type CourseManagementStudentsResponse = {
  items: CourseManagementStudentRow[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
};

export type CourseManagementAnalytics = {
  enrollment_trend: { date: string; enrolled_students: number }[];
  progress_distribution: { label: string; count: number }[];
  quiz_score_distribution: { label: string; count: number }[];
};

export async function getStudentCourses(studentId: string): Promise<StudentCourse[]> {
  const r = await apiFetch(`${API_BASE_URL}/students/${studentId}/courses`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch student courses."), r);
  return (await r.json()) as StudentCourse[];
}

export async function getCourseManagementSummary(
  courseId: string,
): Promise<CourseManagementSummary> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/management-summary`);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch course management summary."), r);
  }
  return (await r.json()) as CourseManagementSummary;
}

export async function getCourseManagementStudents(
  courseId: string,
  params: {
    search?: string;
    status?: string;
    progressBucket?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
  } = {},
): Promise<CourseManagementStudentsResponse> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/management-students`);
  if (params.search) url.searchParams.set("search", params.search);
  if (params.status) url.searchParams.set("status", params.status);
  if (params.progressBucket) url.searchParams.set("progress_bucket", params.progressBucket);
  if (params.sort) url.searchParams.set("sort", params.sort);
  if (typeof params.page === "number") url.searchParams.set("page", String(params.page));
  if (typeof params.pageSize === "number") url.searchParams.set("page_size", String(params.pageSize));
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch course management students."), r);
  }
  return (await r.json()) as CourseManagementStudentsResponse;
}

export async function getCourseManagementStudentDetail(
  courseId: string,
  studentId: string,
): Promise<CourseManagementStudentDetail> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/management-students/${studentId}`);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch student detail."), r);
  }
  return (await r.json()) as CourseManagementStudentDetail;
}

export async function getCourseManagementCurriculum(
  courseId: string,
): Promise<CourseManagementModuleSummary[]> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/management-curriculum`);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch course management curriculum."), r);
  }
  return (await r.json()) as CourseManagementModuleSummary[];
}

export async function getCourseManagementAnalytics(
  courseId: string,
): Promise<CourseManagementAnalytics> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/management-analytics`);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch course management analytics."), r);
  }
  return (await r.json()) as CourseManagementAnalytics;
}

export type LessonWithProgress = {
  id: string;
  module_id: string;
  title: string;
  youtube_url: string;
  duration_minutes: number | null;
  notes_html: string | null;
  order_index: number;
  is_complete: boolean;
};

export type ModuleWithProgress = {
  id: string;
  course_id: string;
  title: string;
  order_index: number;
  lessons: LessonWithProgress[];
  is_module_complete: boolean;
  is_locked: boolean;
  module_quizzes: Array<{ id: string; title: string; published: boolean; order_index: number; is_complete?: boolean }>;
};

export async function getCourseOverview(courseId: string, studentId?: string): Promise<ModuleWithProgress[]> {
  const url = new URL(`${API_BASE_URL}/courses/${courseId}/overview`);
  if (studentId) url.searchParams.set("student_id", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch course overview."), r);
  return (await r.json()) as ModuleWithProgress[];
}

/**
 * Create a new course (DRAFT by default).
 */
export async function getCourseById(id: string): Promise<Course> {
  const response = await apiFetch(`${API_BASE_URL}/courses/${id}`);
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to fetch course."), response);
  }
  return (await response.json()) as Course;
}

export async function createCourse(payload: {
  title: string;
  description?: string;
  programme_type: string;
  locking_mode?: string;
  access_type?: string;
  tags?: string[];
  cover_image_url?: string;
  created_by: string;
}): Promise<Course> {
  const response = await apiFetch(`${API_BASE_URL}/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to create course."), response);
  }

  return (await response.json()) as Course;
}

export async function updateCourse(
  id: string,
  payload: {
    title?: string;
    description?: string;
    programme_type?: string;
    locking_mode?: string;
    access_type?: string;
    tags?: string[];
    cover_image_url?: string;
    status?: string;
    caller_id: string;
    caller_role: string;
  },
): Promise<Course> {
  const response = await apiFetch(`${API_BASE_URL}/courses/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to update course."), response);
  }

  return (await response.json()) as Course;
}

// ── Questions / Test Bank API ──────────────────────────────────

export type EvaluationCriterion = { criteria: string; percentage: number };

export type QuestionOption = {
  id: string;
  option_text: string;
  is_correct: boolean;
};

export type Question = {
  id: string;
  quiz_id: string | null;
  question_type: "MCQ" | "FILL" | "NUMERICAL" | "GROUP" | "ESSAY";
  content_html: string;
  correct_answer: string | null;
  tolerance: number | null;
  programme_type: string | null;
  subject: string | null;
  topic: string | null;
  difficulty: string | null;
  explanation_video_url: string | null;
  marks: number | null;
  negative_marks: number | null;
  answer_time_minutes: number | null;
  instruction_html: string | null;
  evaluation_criteria_json: EvaluationCriterion[] | null;
  tag: string | null;
  solution: string | null;
  image_url: string | null;
  created_by: string | null;
  options: QuestionOption[];
  children: Question[];
};

export type CreateOptionPayload = { option_text: string; is_correct: boolean };

export type CreateChildPayload = {
  id?: string;
  question_type: "MCQ" | "FILL" | "NUMERICAL";
  content_html: string;
  correct_answer?: string;
  tolerance?: number;
  marks?: number;
  negative_marks?: number;
  answer_time_minutes?: number;
  instruction_html?: string;
  evaluation_criteria_json?: EvaluationCriterion[];
  options?: CreateOptionPayload[];
  tag?: string;
  subject?: string;
  topic?: string;
  difficulty?: string;
  solution?: string;
  image_url?: string;
  explanation_video_url?: string;
};

export type CreateQuestionPayload = {
  quiz_id?: string;
  question_type: "MCQ" | "FILL" | "NUMERICAL" | "GROUP" | "ESSAY";
  content_html: string;
  correct_answer?: string;
  tolerance?: number;
  programme_type?: string;
  subject?: string;
  topic?: string;
  difficulty?: string;
  explanation_video_url?: string;
  tag?: string;
  solution?: string;
  image_url?: string;
  marks?: number;
  negative_marks?: number;
  answer_time_minutes?: number;
  instruction_html?: string;
  evaluation_criteria_json?: EvaluationCriterion[];
  created_by?: string;
  options?: CreateOptionPayload[];
  children?: CreateChildPayload[];
};

export type QuestionFilters = {
  question_type?: string;
  programme_type?: string;
  subject?: string;
  topic?: string;
  difficulty?: string;
  /** Return only questions attached to this quiz. */
  quiz_id?: string;
  /** Search on content_html, subject and topic. */
  search?: string;
  tag?: string;
  /** Only these question ids (server caps at 200). */
  ids?: string[];
  /** Page size (server default 50, cap 200). */
  limit?: number;
  offset?: number;
};

export async function getQuestions(filters: QuestionFilters = {}): Promise<Question[]> {
  const url = new URL(`${API_BASE_URL}/questions`);
  if (filters.question_type) url.searchParams.set("question_type", filters.question_type);
  if (filters.programme_type) url.searchParams.set("programme_type", filters.programme_type);
  if (filters.subject) url.searchParams.set("subject", filters.subject);
  if (filters.topic) url.searchParams.set("topic", filters.topic);
  if (filters.difficulty) url.searchParams.set("difficulty", filters.difficulty);
  if (filters.quiz_id) url.searchParams.set("quiz_id", filters.quiz_id);
  if (filters.search) url.searchParams.set("search", filters.search);
  if (filters.tag) url.searchParams.set("tag", filters.tag);
  if (filters.ids) url.searchParams.set("ids", filters.ids.join(","));
  if (filters.limit) url.searchParams.set("limit", String(filters.limit));
  if (filters.offset) url.searchParams.set("offset", String(filters.offset));
  const response = await apiFetch(url.toString());
  if (!response.ok) throw new ApiError(msg("Failed to fetch questions."), response);
  return (await response.json()) as Question[];
}

export async function createQuestion(payload: CreateQuestionPayload): Promise<Question> {
  const response = await apiFetch(`${API_BASE_URL}/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create question."), response);
  }
  return (await response.json()) as Question;
}

export async function uploadQuestionImage(file: File): Promise<{ key: string }> {
  const formData = new FormData();
  formData.append("file", file);
  const response = await apiFetch(`${API_BASE_URL}/questions/images`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to upload image."), response);
  }
  return (await response.json()) as { key: string };
}

export async function updateQuestion(
  id: string,
  payload: {
    content_html?: string;
    correct_answer?: string;
    tolerance?: number | null;
    programme_type?: string;
    subject?: string;
    topic?: string;
    difficulty?: string;
    options?: CreateOptionPayload[];
    children?: CreateChildPayload[];
  },
): Promise<Question> {
  const response = await apiFetch(`${API_BASE_URL}/questions/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update question."), response);
  }
  return (await response.json()) as Question;
}

export async function deleteQuestion(id: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/questions/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!response.ok) {
    const err = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete question."), response);
  }
}

export type BulkQuestionResult = {
  created: number;
  skipped: number;
  errors: string[];
  skippedRows: Array<Record<string, string>>;
};

/**
 * CSV bulk upload. `createdBy` = current user's DB id. Without `target` the
 * questions land in the shared bank; with one they are also attached to that
 * quiz (`sectionId` required when the quiz is sectioned).
 */
export async function bulkUploadQuestions(
  file: File,
  createdBy?: string,
  target?: { quizId: string; sectionId?: string },
): Promise<BulkQuestionResult> {
  const formData = new FormData();
  formData.append("file", file);
  if (createdBy) formData.append("created_by", createdBy);
  if (target) {
    formData.append("quiz_id", target.quizId);
    if (target.sectionId) formData.append("section_id", target.sectionId);
  }
  const response = await apiFetch(`${API_BASE_URL}/questions/bulk`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to upload questions."), response);
  }
  return (await response.json()) as BulkQuestionResult;
}

/** Download URL for the bulk question upload CSV template. */
export function getQuestionTemplateUrl(): string {
  return `${API_BASE_URL}/questions/template`;
}

// ── Live Classes API ───────────────────────────────────────────

export type LiveClass = {
  id: string;
  title: string;
  description: string | null;
  scheduled_at: string;
  duration_minutes: number;
  meeting_url: string;
  course_id: string | null;
  course_title: string | null;
  batch_ids: string[] | null;
  created_by: string | null;
  created_at: string;
  attendee_count: number;
  /** Which store answers for this class. null = a legacy row nothing resolved. */
  attendance_mode: "ONLINE" | "SCHOOL_BASED" | null;
  /** True when every target is archived. Hidden from the staff list by default. */
  is_archived_target?: boolean;
  /**
   * The student's own canonical verdict. null while the class has not ended.
   * Replaces the old boolean `attended`, which could not express a
   * register-sourced UNKNOWN.
   */
  attendance_status?: "PRESENT" | "ABSENT" | "UNKNOWN" | null;
  /** Reported on create/edit: targeted students with no batch, so untrackable. */
  unresolved_students?: number;
};

export type LiveClassFilters = {
  /** 'upcoming' includes a class that is running right now. */
  view?: "upcoming" | "past";
  q?: string;
  audience_type?: "course" | "batch";
  audience_id?: string;
  include_archived?: boolean;
};

/**
 * Filters are all optional, and omitting them returns everything — the School
 * confirmations tab and the class edit page depend on that.
 */
export async function getLiveClasses(filters?: LiveClassFilters): Promise<LiveClass[]> {
  const params = new URLSearchParams();
  if (filters?.view) params.set("view", filters.view);
  if (filters?.q?.trim()) params.set("q", filters.q.trim());
  if (filters?.audience_type && filters?.audience_id) {
    params.set("audience_type", filters.audience_type);
    params.set("audience_id", filters.audience_id);
  }
  if (filters?.include_archived !== undefined) {
    params.set("include_archived", String(filters.include_archived));
  }
  const qs = params.toString();
  const r = await apiFetch(`${API_BASE_URL}/live-classes${qs ? `?${qs}` : ""}`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch live classes."), r);
  return (await r.json()) as LiveClass[];
}

export type AudiencePreview = {
  /** Active students matching every filter set. Zero is a real answer. */
  total: number;
  /** Of those, how many are in no active batch — untrackable for attendance. */
  untrackable: number;
};

/**
 * How many students a prospective target reaches. The create form's filters AND
 * together, so an empty intersection reads exactly like a full one in prose.
 */
export async function getAudiencePreview(t: {
  course_id?: string;
  batch_ids?: string[];
}): Promise<AudiencePreview> {
  const params = new URLSearchParams();
  if (t.course_id) params.set("course_id", t.course_id);
  if (t.batch_ids?.length) params.set("batch_ids", t.batch_ids.join(","));
  const r = await apiFetch(`${API_BASE_URL}/live-classes/audience-preview?${params.toString()}`);
  if (!r.ok) throw new ApiError(msg("Failed to preview the audience."), r);
  return (await r.json()) as AudiencePreview;
}

export async function getNextLiveClass(studentId: string): Promise<LiveClass | null> {
  const url = new URL(`${API_BASE_URL}/live-classes/next`);
  url.searchParams.set("studentId", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to load the next live class."), r);
  // No upcoming class: Nest sends the handler's `null` as a 200 with an empty body.
  const body = await r.text();
  return body ? (JSON.parse(body) as LiveClass | null) : null;
}

export async function joinLiveClass(
  liveClassId: string,
  studentId: string,
): Promise<{ meeting_url: string; live_class_id: string }> {
  const r = await apiFetch(`${API_BASE_URL}/live-classes/${liveClassId}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to join live class."), r);
  }
  const data = (await r.json()) as { meeting_url: string; live_class_id: string };
  // Links are stored as typed ("meet.google.com/x"). Without a scheme the
  // browser treats them as a relative path and the new tab stays blank.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(data.meeting_url)) data.meeting_url = `https://${data.meeting_url}`;
  return data;
}

export async function createLiveClass(payload: {
  title: string;
  description?: string;
  scheduled_at: string;
  duration_minutes: number;
  meeting_url: string;
  course_id?: string;
  batch_ids?: string[];
}): Promise<LiveClass> {
  const r = await apiFetch(`${API_BASE_URL}/live-classes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create live class."), r);
  }
  return (await r.json()) as LiveClass;
}

export async function updateLiveClass(
  id: string,
  payload: {
    title?: string;
    description?: string;
    scheduled_at?: string;
    duration_minutes?: number;
    meeting_url?: string;
    /**
     * PATCH leaves an OMITTED target alone and CLEARS an explicitly null one.
     * The distinction matters: switching a class between targeting modes has to
     * null the modes it is leaving, or the class keeps both audiences.
     */
    course_id?: string | null;
    batch_ids?: string[];
  },
): Promise<LiveClass> {
  const r = await apiFetch(`${API_BASE_URL}/live-classes/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update live class."), r);
  }
  return (await r.json()) as LiveClass;
}

export async function deleteLiveClass(id: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/live-classes/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete live class."), r);
  }
}

// ── Notifications API ──────────────────────────────────────────

export type Notification = {
  id: string;
  recipient_id: string;
  type: string;
  title: string;
  body: string;
  channel: "IN_APP" | "EMAIL" | "WHATSAPP";
  is_read: boolean;
  /** NULL for one-shot rows; N for a roll-up row standing in for N events. */
  rollup_count?: number | null;
  triggered_at: string;
  link: string | null;
};

export async function getNotifications(): Promise<Notification[]> {
  const r = await apiFetch(`${API_BASE_URL}/notifications`);
  if (!r.ok) throw new ApiError(msg("Failed to load notifications."), r);
  return (await r.json()) as Notification[];
}

export async function getUnreadCount(): Promise<number> {
  const r = await apiFetch(`${API_BASE_URL}/notifications/unread-count`);
  if (!r.ok) throw new ApiError(msg("Failed to load the unread notification count."), r);
  const data = await r.json() as { count: number };
  return data.count;
}

// ── Web Push ──────────────────────────────────────────────────────

/** The server's VAPID public key (public value); null when push is unconfigured. */
export async function getPushPublicKey(): Promise<string | null> {
  const r = await apiFetch(`${API_BASE_URL}/push/public-key`, { cache: "no-store" });
  if (!r.ok) throw new ApiError(msg("Could not load push notification settings."), r);
  const data = (await r.json()) as { publicKey: string | null };
  return data.publicKey;
}

export async function savePushSubscription(
  sub: PushSubscriptionJSON,
  userAgent?: string,
): Promise<void> {
  await apiFetch(`${API_BASE_URL}/push/subscriptions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...sub, userAgent }),
  });
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  await apiFetch(`${API_BASE_URL}/push/subscriptions`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  });
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch(`${API_BASE_URL}/notifications/mark-all-read`, {
    method: "PATCH",
    cache: "no-store",
  });
}

export async function markNotificationRead(id: string, read: boolean): Promise<void> {
  await apiFetch(`${API_BASE_URL}/notifications/${id}/read`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ read }),
    cache: "no-store",
  });
}

export async function archiveNotification(id: string): Promise<void> {
  await apiFetch(`${API_BASE_URL}/notifications/${id}/archive`, {
    method: "PATCH",
    cache: "no-store",
  });
}

export async function clearReadNotifications(): Promise<void> {
  await apiFetch(`${API_BASE_URL}/notifications/clear-read`, {
    method: "PATCH",
    cache: "no-store",
  });
}

/**
 * Dismiss EVERY notification, read or unread, in one call. The escape hatch for
 * an inbox that filled faster than the user could read it. Unread rows are
 * marked read server-side too, so the badge clears with the list.
 */
export async function clearAllNotifications(): Promise<{ archived: number }> {
  const response = await apiFetch(`${API_BASE_URL}/notifications/clear-all`, {
    method: "PATCH",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new ApiError(msg("Failed to clear notifications."), response);
  }
  return (await response.json()) as { archived: number };
}

// ── Assignments API ────────────────────────────────────────────

/**
 * What a student may submit for an assignment.
 * FILE — uploads only · LINK — a Google Drive URL only · BOTH — either.
 */
export type SubmissionType = "FILE" | "LINK" | "BOTH";

export type Assignment = {
  id: string;
  title: string;
  instructions_html: string | null;
  attachment_url: string | null;
  submission_type: SubmissionType;
  due_at: string;
  course_id: string | null;
  course_title: string | null;
  batch_id: string | null;
  batch_name: string | null;
  created_by: string | null;
  created_at: string;
  submission_status: string | null;
  /** True once any student has submitted — the type is locked from then on. */
  has_submissions?: boolean;
  /** The caller's own submission + grade (only populated by getAssignmentById). */
  my_submission?: {
    response_text: string | null;
    file_urls: string[];
    link_url: string | null;
    status: string;
    score: number | null;
    feedback: string | null;
    graded_at: string | null;
    is_late: boolean;
    submitted_at: string | null;
  } | null;
};

export type Submission = {
  id: string;
  assignment_id: string;
  student_id: string;
  student_name: string | null;
  student_roll: string | null;
  response_text: string | null;
  file_urls: string[];
  link_url: string | null;
  status: string;
  submitted_at: string | null;
  is_late: boolean;
  score: number | null;
  feedback: string | null;
  graded_by: string | null;
  graded_at: string | null;
};

export async function getAssignments(): Promise<Assignment[]> {
  const r = await apiFetch(`${API_BASE_URL}/assignments`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch assignments."), r);
  return (await r.json()) as Assignment[];
}

export async function getAssignmentById(id: string, studentId?: string): Promise<Assignment> {
  const url = new URL(`${API_BASE_URL}/assignments/${id}`);
  if (studentId) url.searchParams.set("student_id", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch assignment."), r);
  }
  return (await r.json()) as Assignment;
}

export async function createAssignment(payload: {
  title: string;
  instructions_html?: string;
  attachment_url?: string;
  submission_type?: SubmissionType;
  due_at: string;
  course_id?: string;
  batch_id?: string;
}): Promise<Assignment> {
  const r = await apiFetch(`${API_BASE_URL}/assignments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create assignment."), r);
  }
  return (await r.json()) as Assignment;
}

export async function updateAssignment(
  id: string,
  payload: {
    title: string;
    instructions_html?: string;
    attachment_url?: string;
    /** Omit to preserve the stored type; the server rejects a change once students have submitted. */
    submission_type?: SubmissionType;
    due_at: string;
    course_id?: string;
    batch_id?: string;
  },
): Promise<Assignment> {
  const r = await apiFetch(`${API_BASE_URL}/assignments/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update assignment."), r);
  }
  return (await r.json()) as Assignment;
}

export async function deleteAssignment(id: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/assignments/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete assignment."), r);
  }
}

export async function submitAssignment(
  assignmentId: string,
  payload: { response_text?: string; files?: File[]; link_url?: string },
): Promise<Submission> {
  const form = new FormData();
  if (payload.response_text) form.append("response_text", payload.response_text);
  if (payload.link_url) form.append("link_url", payload.link_url);
  for (const file of payload.files ?? []) {
    form.append("files", file);
  }

  // Do not set Content-Type — the browser sets multipart/form-data with the
  // correct boundary automatically when a FormData body is used.
  const r = await apiFetch(`${API_BASE_URL}/assignments/${assignmentId}/submit`, {
    method: "POST",
    body: form,
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to submit assignment."), r);
  }
  return (await r.json()) as Submission;
}

export async function getSubmissions(assignmentId: string): Promise<Submission[]> {
  const r = await apiFetch(`${API_BASE_URL}/assignments/${assignmentId}/submissions`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch submissions."), r);
  return (await r.json()) as Submission[];
}

export async function getSubmissionDownloadUrl(key: string): Promise<string> {
  const r = await apiFetch(`${API_BASE_URL}/assignments/submissions/download?key=${encodeURIComponent(key)}`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to get download URL."), r);
  }
  const { url } = (await r.json()) as { url: string };
  return url;
}

export async function patchSubmission(
  assignmentId: string,
  submissionId: string,
  payload: { score?: number; feedback?: string; status?: string; graded_by?: string },
): Promise<Submission> {
  const r = await apiFetch(`${API_BASE_URL}/assignments/${assignmentId}/submissions/${submissionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update submission."), r);
  }
  return (await r.json()) as Submission;
}

export type SubmissionQueueRow = {
  submission_id: string | null;
  assignment_id: string;
  assignment_title: string;
  due_at: string;
  course_title: string | null;
  student_id: string;
  student_name: string | null;
  student_roll: string | null;
  school_id: string;
  school_name: string | null;
  status: string;
  is_late: boolean;
  is_overdue: boolean;
  score: number | null;
  submitted_at: string | null;
  /** Submission content, so the queue's grade panel can show it without a second fetch. */
  response_text: string | null;
  file_urls: string[];
  link_url: string | null;
};

export type SubmissionQueueResult = {
  rows: SubmissionQueueRow[];
  schools: { id: string; name: string }[];
};

export async function getSubmissionQueue(filters: {
  schoolId?: string;
  overdue?: boolean;
  status?: string;
  q?: string;
}): Promise<SubmissionQueueResult> {
  const url = new URL(`${API_BASE_URL}/assignments/submission-queue`);
  if (filters.schoolId) url.searchParams.set("school_id", filters.schoolId);
  if (filters.overdue)  url.searchParams.set("overdue", "true");
  if (filters.status)   url.searchParams.set("status", filters.status);
  if (filters.q)        url.searchParams.set("q", filters.q);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch submission queue."), r);
  return (await r.json()) as SubmissionQueueResult;
}

// ── Quizzes API ────────────────────────────────────────────────

export type QuizSection = {
  id: string;
  quiz_id: string;
  title: string;
  order_index: number;
  duration_minutes: number | null;
  pass_threshold_percent: number | null;
  questions: Question[];
};

export type Quiz = {
  id: string;
  module_id: string | null;
  title: string;
  description: string | null;
  duration_minutes: number | null;
  max_attempts: number | null;
  pass_threshold_percent: number | null;
  shuffle_questions: boolean;
  show_answers_after: boolean;
  quiz_type: "MODULE_TEST" | "GLOBAL_TEST";
  published: boolean;
  created_by: string | null;
  created_at: string;
  questions: Question[];
  // ── Phase 3 additions ──
  is_sectioned: boolean;
  sequential_sections: boolean;
  sections: QuizSection[];
  // ── Phase 4 + 5 additions ──
  first_attempt_counts: boolean;
  require_fullscreen: boolean;
  negative_marking: boolean;
  correct_marks: number;
  wrong_marks: number;
  // ── Due date + archive ──
  // due_at is the quiz's DEFAULT deadline; a batch that sets its own due_at overrides it.
  due_at: string | null;
  archived_at: string | null;
  // ── Programme ownership (migration 128) ──
  // Present on list rows. For a module quiz these describe its COURSE's
  // programme, which is where a module quiz's ownership actually lives.
  owner_programme_id?: string | null;
  owner_programme_name?: string | null;
  effective_scope_mode?: "LEGACY" | "PROGRAMME" | "GLOBAL";
};

export type CreateQuizPayload = {
  module_id?: string;
  title: string;
  duration_minutes?: number;
  max_attempts?: number;
  pass_threshold_percent?: number;
  shuffle_questions?: boolean;
  show_answers_after?: boolean;
  quiz_type: "MODULE_TEST" | "GLOBAL_TEST";
  /**
   * Owning programme, for a GLOBAL_TEST. Omit when you belong to exactly one —
   * the server fills it in. A module quiz ignores this: it belongs to whichever
   * programme owns its course.
   */
  programme_id?: string | null;
  // No created_by: the server takes authorship from the access token.
  is_sectioned?: boolean;
  sequential_sections?: boolean;
  first_attempt_counts?: boolean;
  require_fullscreen?: boolean;
  negative_marking?: boolean;
  correct_marks?: number;
  wrong_marks?: number;
};

/**
 * Copy a quiz into a programme you belong to.
 *
 * The sanctioned way to use another programme's material: a quiz belongs to one
 * programme, so you take a copy rather than sharing theirs. The copy reuses the
 * same question rows — the question bank is global — and starts unpublished
 * with no batch or bundle assignments.
 */
export async function duplicateQuiz(
  quizId: string,
  programmeId?: string | null,
): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/duplicate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ programme_id: programmeId }),
  });
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    // The server's message is the useful one here — it names why the copy was
    // refused (not a member of that programme, quiz not visible).
    throw new ApiError(e?.message ?? msg("Failed to duplicate quiz."), r);
  }
  return (await r.json()) as Quiz;
}

/**
 * Give an UNOWNED quiz to a programme. Assign, not reassign — a quiz another
 * programme already owns has to be duplicated instead.
 */
export async function assignQuizProgramme(
  quizId: string,
  programmeId: string | null,
): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/programme`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ programme_id: programmeId }),
  });
  if (!r.ok) {
    const e = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to assign quiz."), r);
  }
  return (await r.json()) as Quiz;
}

export async function getQuizzes(
  params: { module_id?: string; quiz_type?: string; archived?: boolean; scope?: "all" } = {},
): Promise<Omit<Quiz, "questions">[]> {
  const url = new URL(`${API_BASE_URL}/quizzes`);
  if (params.module_id) url.searchParams.set("module_id", params.module_id);
  if (params.quiz_type) url.searchParams.set("quiz_type", params.quiz_type);
  // Default (omitted) lists live quizzes only; archived=true shows the archive.
  if (params.archived) url.searchParams.set("archived", "true");
  // scope=all is the browse-to-duplicate window: every programme's quizzes.
  if (params.scope) url.searchParams.set("scope", params.scope);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch quizzes."), r);
  return (await r.json()) as Omit<Quiz, "questions">[];
}

/** Hard-close a quiz: hidden from students, unassignable, in-flight attempts voided. */
export async function archiveQuiz(id: string): Promise<{ archived: true; voided_attempts: number }> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/archive`, { method: "POST" });
  if (!r.ok) throw new ApiError(msg("Failed to archive quiz."), r);
  return (await r.json()) as { archived: true; voided_attempts: number };
}

/** Restore an archived quiz. Attempts voided by the archive stay voided. */
export async function unarchiveQuiz(id: string): Promise<{ archived: false }> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/unarchive`, { method: "POST" });
  if (!r.ok) throw new ApiError(msg("Failed to restore quiz."), r);
  return (await r.json()) as { archived: false };
}

/** Live attempt count — powers the archive confirm dialog's warning. */
export async function getInFlightCount(id: string): Promise<number> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/in-flight-count`);
  if (!r.ok) throw new ApiError(msg("Failed to check in-flight attempts."), r);
  return ((await r.json()) as { count: number }).count;
}

export type ModuleQuiz = Omit<Quiz, "questions"> & {
  course_id: string;
  course_title: string;
  module_title: string;
  /** SEQUENTIAL courses: prior module incomplete or this module's lessons unfinished. */
  is_locked: boolean;
};

export type BatchDimension = {
  peer_count: number;
  student_avg_pct: number;
  peer_avg_pct: number;
  percentile: number;
};

export type BatchComparison = {
  course_batch:    BatchDimension;
  school_peers:    BatchDimension | null;
  programme_peers: BatchDimension | null;
  /** Real cohort (batch_enrolments) peers — null when the student has no batch. */
  cohort_batch:    (BatchDimension & { batch_name: string }) | null;
};

// ── Calendar ──────────────────────────────────────────────────────────────────

export type CalendarItem = {
  id: string;
  title: string;
  description: string | null;
  event_type: string;
  starts_at: string;
  ends_at: string | null;
  is_all_day: boolean;
  source: "custom" | "live_class" | "assignment";
  ref_id: string | null;
  // Audience fields — only populated for source === 'custom', used by the edit modal
  programme_type?: string | null;
  state?: string | null;
  batch_ids?: string[] | null;
};

export type CreateCalendarEventPayload = {
  title: string;
  description?: string;
  event_type: "EXAM" | "HOLIDAY" | "WORKSHOP" | "OTHER";
  starts_at: string;
  ends_at?: string;
  is_all_day?: boolean;
  programme_type?: string;
  state?: string;
  school_ids?: string[];
  course_ids?: string[];
  batch_ids?: string[];
};

export async function getCalendar(from?: string, to?: string): Promise<CalendarItem[]> {
  const url = new URL(`${API_BASE_URL}/calendar`);
  if (from) url.searchParams.set("from", from);
  if (to)   url.searchParams.set("to", to);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch calendar."), r);
  return (await r.json()) as CalendarItem[];
}

export async function createCalendarEvent(payload: CreateCalendarEventPayload): Promise<{ id: string }> {
  const r = await apiFetch(`${API_BASE_URL}/calendar`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new ApiError(msg("Failed to create event."), r);
  return (await r.json()) as { id: string };
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/calendar/${id}`, { method: "DELETE" });
  if (!r.ok) throw new ApiError(msg("Failed to delete event."), r);
}

export type UpdateCalendarEventPayload = {
  title?: string;
  description?: string | null;
  event_type?: "EXAM" | "HOLIDAY" | "WORKSHOP" | "OTHER";
  starts_at?: string;
  ends_at?: string | null;
  is_all_day?: boolean;
  programme_type?: string | null;
  state?: string | null;
  batch_ids?: string[] | null;
};

export async function updateCalendarEvent(
  id: string,
  payload: UpdateCalendarEventPayload,
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/calendar/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new ApiError(msg("Failed to update event."), r);
}


export async function deleteQuestions(ids: string[]): Promise<{ deleted: number; skipped: number }> {
  const r = await apiFetch(`${API_BASE_URL}/questions/bulk-delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete questions."), r);
  }
  return (await r.json()) as { deleted: number; skipped: number };
}

export async function cleanupOrphanedImages(): Promise<{ checked: number; deleted: number }> {
  const r = await apiFetch(`${API_BASE_URL}/questions/cleanup-images`, {
    method: "POST",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to run garbage collection."), r);
  }
  return (await r.json()) as { checked: number; deleted: number };
}
export async function getBatchComparison(studentId: string, courseId: string): Promise<BatchComparison> {
  const r = await apiFetch(`${API_BASE_URL}/analytics/students/${studentId}/batch-comparison?course_id=${courseId}`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch batch comparison."), r);
  return (await r.json()) as BatchComparison;
}

export async function getModuleQuizzes(): Promise<ModuleQuiz[]> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/module-tests`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch module quizzes."), r);
  return (await r.json()) as ModuleQuiz[];
}

export async function getQuizById(id: string): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch quiz."), r);
  }
  return (await r.json()) as Quiz;
}

export async function deleteQuiz(id: string): Promise<{ success: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}`, {
    method: "DELETE",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete quiz."), r);
  }
  return (await r.json()) as { success: boolean };
}

export async function getUniqueQuestionsForQuiz(id: string): Promise<{ id: string; content_html: string; question_type: string }[]> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/unique-questions`, {
    method: "GET",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch unique questions."), r);
  }
  return (await r.json()) as { id: string; content_html: string; question_type: string }[];
}

export async function createQuiz(payload: CreateQuizPayload): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create quiz."), r);
  }
  return (await r.json()) as Quiz;
}

/**
 * Where a bulk-imported quiz lands. Mandatory on every persistence call — the
 * server has no default and rejects a missing destination, so an omitted one
 * cannot silently become a global test-bank import.
 */
export type QuizDestination =
  // programmeId: the owning programme. Omit when you belong to exactly one.
  | { kind: "GLOBAL"; programmeId?: string }
  | { kind: "MODULE"; moduleId: string };

export type QuizMovePreflight = {
  quiz_id: string;
  title: string;
  current: {
    kind: "GLOBAL" | "MODULE";
    module_id: string | null;
    module_title: string | null;
    course_id: string | null;
    course_title: string | null;
  };
  attempts: number;
  in_progress_attempts: number;
  bundle_assignments: number;
  batch_assignments: number;
  blockers: string[];
  can_move: boolean;
};

export async function getQuizMovePreflight(id: string): Promise<QuizMovePreflight> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/move-preflight`, { cache: "no-store" });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to check whether this quiz can be moved."), r);
  }
  return (await r.json()) as QuizMovePreflight;
}

/** Global ↔ module scope conversion. Attempts stay attached to the quiz. */
export async function moveQuiz(id: string, destination: QuizDestination): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ destination }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to move quiz."), r);
  }
  return (await r.json()) as Quiz;
}

export async function bulkImportQuiz(
  fileContent: string,
  destination: QuizDestination,
): Promise<{ quiz_id: string; sections: number; questions: number }> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_content: fileContent, destination }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to import quiz."), r);
  }
  return (await r.json()) as { quiz_id: string; sections: number; questions: number };
}

/**
 * Enqueues a background import of a PDF quiz (parse + persist). Returns the
 * BullMQ job handle; poll getBulkParseJobStatus() until it completes with a
 * { quiz_id, sections, questions } result.
 */
export async function bulkImportQuizFromPdf(
  file: File,
  destination: QuizDestination,
): Promise<BulkPdfJobHandle> {
  const formData = new FormData();
  formData.append("file", file);
  // Serialized explicitly: append() would stringify the object to
  // "[object Object]". The controller JSON.parses this field.
  formData.append("destination", JSON.stringify(destination));
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-import-pdf`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to import quiz from PDF."), r);
  }
  return (await r.json()) as BulkPdfJobHandle;
}

// ── Parsed bulk quiz types (mirror of backend ParsedBulkQuiz) ────────────────

export interface ParsedOption {
  text: string;
  is_correct: boolean;
}

export interface ParsedQuestion {
  instruction?: string;
  /** The author's own question number (the n in `Q.n)`), for UI labels. */
  number?: number;
  /** 1-based source line where this question (or group) starts. */
  line?: number;
  content: string;
  question_type: "MCQ" | "NUMERICAL" | "FILL" | "ESSAY" | "GROUP";
  options: ParsedOption[];
  correct_answer?: string;
  tolerance?: number;
  marks?: number;
  negative_marks?: number;
  tag?: string;
  difficulty?: string;
  answer_time_minutes?: number;
  solution?: string;
  subject?: string;
  topic?: string;
  image?: string;
  evaluation_criteria?: Array<{ criteria: string; percentage: number }>;
  children?: ParsedQuestion[];
}

export interface ParsedSection {
  title: string;
  /** 1-based source line of the [SECTION] tag. */
  line?: number;
  duration_minutes?: number;
  marks?: number;
  questions: ParsedQuestion[];
}

export interface ParsedBulkQuiz {
  title?: string;
  instruction?: string;
  duration_minutes?: number;
  max_marks?: number;
  sections: ParsedSection[];
  /** Parser + validator issues found at parse time. */
  diagnostics?: ParseDiagnostic[];
}

// ── Import diagnostics (mirror of backend ParseDiagnostic) ───────────────────

export type ParseDiagnosticWhere =
  | "quiz"
  | { s: number }
  | { s: number; q: number; child?: number };

export interface ParseDiagnosticFix {
  op: "set" | "move" | "discard";
  field?: keyof ParsedQuestion;
  value?: string | number;
  from?: keyof ParsedQuestion;
  occurrence?: number;
}

export interface ParseDiagnostic {
  id?: string;
  code: string;
  severity: "error" | "warning" | "info";
  message: string;
  where: ParseDiagnosticWhere;
  field?: keyof ParsedQuestion;
  line?: number;
  raw?: string;
  /** The known tag this line most likely meant, for source-level repair. */
  suggestedTag?: string;
  fix?: ParseDiagnosticFix;
}

/**
 * Re-runs the backend's SEMANTIC validation rules over an edited quiz — the
 * single source of truth the preview calls after every edit, so the rule set
 * is never mirrored client-side. Syntactic (line-anchored) diagnostics exist
 * only on the original parse result.
 */
export async function bulkValidateQuiz(quiz: ParsedBulkQuiz): Promise<ParseDiagnostic[]> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quiz }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to validate quiz."), r);
  }
  return ((await r.json()) as { diagnostics: ParseDiagnostic[] }).diagnostics ?? [];
}

// ── Question-bank facets (suggestion datalists) ──────────────────────────────

export interface QuestionFacets {
  subjects: Array<{ value: string; count: number }>;
  topics: Array<{ value: string; subject: string | null; count: number }>;
  tags: Array<{ value: string; count: number }>;
}

/** Distinct subject/topic/tag values already in the question bank. */
export async function getQuestionFacets(): Promise<QuestionFacets> {
  const r = await apiFetch(`${API_BASE_URL}/questions/facets`, { cache: "no-store" });
  if (!r.ok) throw new ApiError(msg("Failed to load suggestions."), r);
  return (await r.json()) as QuestionFacets;
}

export async function bulkParseQuiz(fileContent: string): Promise<ParsedBulkQuiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_content: fileContent }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to parse quiz."), r);
  }
  return (await r.json()) as ParsedBulkQuiz;
}

// ── Background PDF parse/import jobs (BullMQ) ────────────────────────────────

/** Returned when a PDF is accepted for background processing. */
export interface BulkPdfJobHandle {
  jobId: string;
  status: string;
}

export interface BulkParseJobStatus {
  jobId: string;
  status: "waiting" | "active" | "delayed" | "completed" | "failed" | string;
  progress: number;
  /** ParsedBulkQuiz for parse jobs; { quiz_id, ... } for import jobs. */
  result?:
    | (ParsedBulkQuiz & {
        image_keys?: string[];
        /** Extracted PDF text — the "source" the repair step edits. */
        source_text?: string;
        source_truncated?: boolean;
        /** Extraction worked but the text failed to parse — repair the source. */
        parse_error?: string;
      })
    | { quiz_id: string; sections: number; questions: number };
  error?: string;
}

/**
 * Enqueues a background parse of a PDF (no DB write). Returns the BullMQ job
 * handle; poll getBulkParseJobStatus() until it completes with a
 * ParsedBulkQuiz result.
 */
export async function bulkParseQuizFromPdf(file: File): Promise<BulkPdfJobHandle> {
  const formData = new FormData();
  formData.append("file", file);
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-parse-pdf`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to parse PDF."), r);
  }
  return (await r.json()) as BulkPdfJobHandle;
}

/** Polls the status of a background PDF parse/import job. */
export async function getBulkParseJobStatus(jobId: string): Promise<BulkParseJobStatus> {
  const r = await apiFetch(
    `${API_BASE_URL}/quizzes/bulk-parse/status/${encodeURIComponent(jobId)}`,
    { cache: "no-store" },
  );
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch job status."), r);
  }
  return (await r.json()) as BulkParseJobStatus;
}

/**
 * Deletes images uploaded by a bulk parse whose preview was abandoned.
 * The backend only deletes keys that are not referenced by any saved quiz.
 */
export async function bulkParseCancel(imageKeys: string[]): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-parse-cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ keys: imageKeys }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to clean up uploaded images."), r);
  }
}

/**
 * Queues a parsed quiz for saving at `destination` — the backend requires the
 * typed destination beside the quiz rather than a module_id mixed into the
 * (client-editable) payload.
 */
export async function bulkSaveQuiz(
  parsedData: ParsedBulkQuiz,
  destination: QuizDestination,
  /**
   * The client's still-unresolved syntactic diagnostics (quarantined typo-tag
   * lines). The server cannot reconstruct these from the parsed structure, so
   * it refuses the save if any error-severity item is still in here.
   */
  unresolved: ParseDiagnostic[] = [],
): Promise<{ jobId: string }> {
  // diagnostics are derived data — never round-trip them inside the payload.
  const { diagnostics: _diagnostics, ...quiz } = parsedData;
  const r = await apiFetch(`${API_BASE_URL}/quizzes/bulk-save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quiz, destination, unresolved }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to save quiz."), r);
  }
  return (await r.json()) as { jobId: string };
}

export async function updateQuiz(
  id: string,
  payload: {
    title?: string;
    description?: string | null;
    duration_minutes?: number | null;
    max_attempts?: number | null;
    pass_threshold_percent?: number | null;
    shuffle_questions?: boolean;
    show_answers_after?: boolean;
    is_sectioned?: boolean;
    sequential_sections?: boolean;
    first_attempt_counts?: boolean;
    require_fullscreen?: boolean;
    negative_marking?: boolean;
    correct_marks?: number;
    wrong_marks?: number;
    // Omit to leave unchanged; null clears the deadline.
    due_at?: string | null;
  },
): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update quiz."), r);
  }
  return (await r.json()) as Quiz;
}

export async function addQuizQuestion(
  quizId: string,
  payload: CreateQuestionPayload,
): Promise<Question> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/questions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add question."), r);
  }
  return (await r.json()) as Question;
}

export async function attachQuizQuestion(
  quizId: string,
  questionId: string,
): Promise<Question> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/questions/attach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question_id: questionId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to attach question."), r);
  }
  return (await r.json()) as Question;
}

export async function reorderQuizQuestions(quizId: string, ids: string[]): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/questions/reorder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
    cache: "no-store",
  });
  if (!r.ok) throw new ApiError(msg("Failed to reorder questions."), r);
}

export async function removeQuizQuestion(quizId: string, questionId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/questions/${questionId}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) throw new ApiError(msg("Failed to remove question."), r);
}

// ── Sectioning ──────────────────────────────────────────────

export async function createQuizSection(
  quizId: string,
  payload: { title: string; duration_minutes?: number | null; pass_threshold_percent?: number | null },
): Promise<QuizSection> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new ApiError(msg("Failed to create section."), r);
  return (await r.json()) as QuizSection;
}

export async function updateQuizSection(
  quizId: string,
  sectionId: string,
  payload: { title?: string; duration_minutes?: number | null; pass_threshold_percent?: number | null },
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/${sectionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new ApiError(msg("Failed to update section."), r);
}

export async function deleteQuizSection(quizId: string, sectionId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/${sectionId}`, { method: "DELETE" });
  if (!r.ok) throw new ApiError(msg("Failed to delete section."), r);
}

export async function reorderQuizSections(quizId: string, ids: string[]): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/reorder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to reorder sections."), r);
}

export async function attachQuestionToSection(
  quizId: string,
  sectionId: string,
  questionId: string,
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/${sectionId}/questions/attach`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question_id: questionId }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to attach question."), r);
}

export async function removeQuestionFromSection(
  quizId: string,
  sectionId: string,
  questionId: string,
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/${sectionId}/questions/${questionId}`, {
    method: "DELETE",
  });
  if (!r.ok) throw new ApiError(msg("Failed to remove question."), r);
}

export async function reorderSectionQuestions(
  quizId: string,
  sectionId: string,
  ids: string[],
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/sections/${sectionId}/questions/reorder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to reorder questions."), r);
}

export type SectionAdvanceResult =
  | { type: "next"; section_index: number; section_meta: StartedAttemptSection; snapshots: QuizAttemptQuestion[] }
  | { type: "done"; result: { attempt_id: string; score: number; max_score: number; passed: boolean | null; submitted_at: string } };

export async function advanceQuizSection(
  attemptId: string,
  answers: { snapshot_id: string; student_answer: string | null; time_taken_seconds?: number | null }[],
): Promise<SectionAdvanceResult> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/sections/advance`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to advance section."), r);
  }
  return (await r.json()) as SectionAdvanceResult;
}

export async function publishQuiz(quizId: string): Promise<Quiz> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/publish`, {
    method: "POST",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to publish quiz."), r);
  }
  return (await r.json()) as Quiz;
}

// ── Lesson detail + progress ───────────────────────────────────

export type LessonDetail = {
  id: string;
  title: string;
  module_id: string;
  module_name: string;
  course_id: string;
  course_title: string;
  duration_minutes: number | null;
  notes_html: string | null;
  /** Extracted server-side — the raw YouTube URL is never returned. */
  video_id: string;
  order_index: number;
  module_quiz_ids: string[];
  prev_lesson_id: string | null;
  next_lesson_id: string | null;
  /** Whether this student has already completed the lesson (watched ≥ 80%). */
  is_complete?: boolean;
  /** Percentage watched in the most recent session, if returned by the API. */
  watched_percent?: number;
  /** True when next_lesson_id belongs to a different module. */
  next_in_new_module?: boolean;
  /** Whether the caller has finished this lesson's module (lessons + quizzes). */
  current_module_complete?: boolean;
  /** Every OTHER lesson in this module is complete — combine with live watched% to unlock the module test. */
  module_other_lessons_complete?: boolean;
};

export async function getLessonById(lessonId: string): Promise<LessonDetail> {
  const r = await apiFetch(`${API_BASE_URL}/lessons/${lessonId}`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch lesson."), r);
  }
  return (await r.json()) as LessonDetail;
}

export type LessonProgressPayload = {
  student_id: string;
  lesson_id: string;
  watched_percent: number;
  /** Length the caller's YouTube player reported. Backfills the lesson's
   *  duration_minutes while that column is still NULL. Sent once per view. */
  duration_seconds?: number | null;
};

export async function patchLessonProgress(
  payload: LessonProgressPayload,
): Promise<{ id: string; is_complete: boolean; watched_percent: number }> {
  const r = await apiFetch(`${API_BASE_URL}/lesson-progress`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update progress."), r);
  }
  return (await r.json()) as { id: string; is_complete: boolean; watched_percent: number };
}

/**
 * Unload-safe progress flush, for `pagehide` / `visibilitychange → hidden`.
 *
 * Uses `keepalive` rather than navigator.sendBeacon because beacon cannot set
 * an Authorization header, and putting the Clerk token in the body would leak
 * it into request logs. Reads the cached auth header synchronously — awaiting
 * Clerk here risks the page freezing before the request is even issued.
 *
 * Never throws and never awaits a response body: the caller has already
 * persisted the payload locally, and a failure just leaves it queued for the
 * next replay.
 */
export function flushLessonProgressOnUnload(payload: LessonProgressPayload): void {
  try {
    void fetch(`${API_BASE_URL}/lesson-progress`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...getCachedAuthHeaderSync() },
      body: JSON.stringify(payload),
      cache: "no-store",
      keepalive: true,
    }).catch(() => { /* buffered locally; replayed on next load */ });
  } catch {
    /* buffered locally; replayed on next load */
  }
}

export type QuizAttempt = {
  id: string;
  quiz_id: string;
  student_id: string;
  attempt_number: number;
  score: number | null;
  max_score: number | null;
  started_at: string;
  submitted_at: string | null;
  is_complete: boolean;
  passed: boolean | null;
  counts_toward_grade: boolean;
};

export async function getQuizAttempts(quizId: string, studentId?: string): Promise<QuizAttempt[]> {
  const url = new URL(`${API_BASE_URL}/quiz-attempts`);
  url.searchParams.set("quiz_id", quizId);
  if (studentId) url.searchParams.set("student_id", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch quiz attempts."), r);
  return (await r.json()) as QuizAttempt[];
}

/**
 * Batch: all attempts for the resolved student across every quiz, in one
 * request. Omits quiz_id so the backend returns the full list; callers group
 * by quiz_id locally. Replaces the per-quiz fetch loop on reports/assessments.
 */
export async function getMyQuizAttempts(studentId?: string): Promise<QuizAttempt[]> {
  const url = new URL(`${API_BASE_URL}/quiz-attempts`);
  if (studentId) url.searchParams.set("student_id", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch quiz attempts."), r);
  return (await r.json()) as QuizAttempt[];
}

export type QuizAttemptWithStudent = QuizAttempt & {
  student_name: string;
  roll_number: string | null;
  school_name: string | null;
  answered_count: number;
  correct_count: number;
};

/** Every student's attempts for one quiz, for the Quiz Details "Attempts" tab. */
export async function getAllQuizAttempts(quizId: string): Promise<QuizAttemptWithStudent[]> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/all-attempts`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch quiz attempts."), r);
  return (await r.json()) as QuizAttemptWithStudent[];
}

export async function deleteQuizAttempt(attemptId: string): Promise<{ success: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}`, {
    method: "DELETE",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete quiz attempt."), r);
  }
  return (await r.json()) as { success: boolean };
}

// Live-attempt question payload. Intentionally has NO correct_answer / is_correct
// — the server never sends the answer key during an attempt (anti-cheat).
export type QuizAttemptQuestion = {
  snapshot_id: string;
  section_id?: string | null;
  question_type: string;
  content_html: string;
  instruction_html?: string | null;
  tolerance: number | null;
  image_url?: string | null;
  options: { id: string; option_text: string }[];
  children: {
    snapshot_id: string;
    section_id?: string | null;
    question_type: string;
    content_html: string;
    instruction_html?: string | null;
    tolerance: number | null;
    image_url?: string | null;
    options: { id: string; option_text: string }[];
  }[];
  /** Set by flattenGroups on a GROUP child: the shared passage + this child's part number. */
  group?: {
    content_html: string;
    instruction_html: string | null;
    image_url: string | null;
    part: number;
    count: number;
  };
};

export type StartedAttemptSection = {
  section_id: string;
  title: string;
  order_index: number;
  duration_minutes: number | null;
  pass_threshold_percent: number | null;
};

export type StartedAttempt = {
  attempt_id: string;
  attempt_number: number;
  started_at: string;
  questions: QuizAttemptQuestion[];
  sections: StartedAttemptSection[];
  current_section_index?: number;
  /** Server clock when the response was built — the timer corrects the device clock against it. */
  server_now?: string;
  /** Resume only: answers autosaved on the server, for a device with no local draft. */
  saved_answers?: Record<string, string | null>;
  /** Resume of a sequential sectioned attempt: when the active section's timer started. */
  current_section_started_at?: string;
};

export async function startQuizAttempt(quizId: string): Promise<StartedAttempt> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quiz_id: quizId }),
  });
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to start quiz attempt."), r);
  }
  return (await r.json()) as StartedAttempt;
}

export async function submitQuizAttempt(
  attemptId: string,
  answers: { snapshot_id: string; student_answer: string | null; time_taken_seconds?: number | null }[],
): Promise<{ attempt_id: string; score: number; max_score: number; passed: boolean | null; submitted_at: string }> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/submit`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to submit quiz attempt."), r);
  }
  return await r.json() as { attempt_id: string; score: number; max_score: number; passed: boolean | null; submitted_at: string };
}

/** Autosave of in-progress answers (ungraded). Not for sequential sectioned quizzes. */
export async function saveQuizAnswers(
  attemptId: string,
  answers: { snapshot_id: string; student_answer: string | null }[],
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/answers`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answers }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to save answers."), r);
}

// ── Analytics — new endpoints ──────────────────────────────────

export type AttemptReviewQuestion = {
  snapshot_id: string;
  section_id: string | null;
  question_type: string;
  content_html: string;
  instruction_html: string | null;
  image_url: string | null;
  parent_snapshot_id: string | null;
  parent_content_html: string | null;
  parent_instruction_html: string | null;
  parent_image_url: string | null;
  student_answer: string | null;
  correct_answer: string | null;
  is_correct: boolean | null;
  marks_awarded: number;
  time_taken_seconds: number | null;
  explanation_video_url: string | null;
  options: { id: string; option_text: string; is_correct: boolean }[];
  avg_time_seconds: number | null;
  batch_correct_count: number;
  batch_total_count: number;
  solution_html?: string | null;
};

export type AttemptReviewSection = {
  section_id: string;
  title: string;
  order_index: number;
  score: number | null;
  max_score: number | null;
  passed: boolean | null;
};

export type AttemptReview = {
  attempt_id: string;
  quiz_id: string;
  score: number;
  max_score: number;
  passed: boolean | null;
  submitted_at: string;
  /** Quiz-level "Test Instructions" (quizzes.description), read live. */
  description: string | null;
  questions: AttemptReviewQuestion[];
  sections: AttemptReviewSection[];   // ← new
};

export async function getAttemptReview(attemptId: string): Promise<AttemptReview> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/review`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load review."), r);
  }
  return (await r.json()) as AttemptReview;
}

export type WrongExplanation = {
  snapshot_id: string;
  content_html: string;
  explanation_video_url: string;
};

export async function getAttemptExplanations(attemptId: string): Promise<WrongExplanation[]> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/explanations`);
  if (!r.ok) return [];
  const data = await r.json() as { questions: WrongExplanation[] };
  return data.questions ?? [];
}

export async function logProctorEvent(attemptId: string, eventType: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/quiz-attempts/${attemptId}/proctor-event`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event_type: eventType }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to log proctor event."), r);
}

export type LeaderboardEntry = {
  rank: number;
  student_id: string;
  name: string;
  score_pct: number;
  correct_count: number;
  submitted_at: string;
};

export type QuizLeaderboard = {
  quiz_id: string;
  rankings: LeaderboardEntry[];
  viewer_rank: number | null;
};

export async function getQuizLeaderboard(quizId: string): Promise<QuizLeaderboard> {
  const r = await apiFetch(`${API_BASE_URL}/analytics/quizzes/${quizId}/leaderboard`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load leaderboard."), r);
  }
  return (await r.json()) as QuizLeaderboard;
}

export type TopicStrengthRow = {
  subject: string;
  topic: string | null;
  correct: number;
  total: number;
  accuracy_pct: number;
};

export type StudentProfileCourse = {
  id: string;
  title: string;
  lessons_total: number;
  lessons_done: number;
  completion_pct: number;
  avg_score: number | null;
};

export type StudentProfile = {
  student: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    roll_number: string | null;
    programme: string | null;
    status: string;
    school_id: string | null;
    school_name: string | null;
    district: string | null;
    state: string | null;
    batches: { id: string; name: string }[];
  };
  kpis: {
    completion_pct: number;
    avg_score: number | null;
    attempts: number;
    last_activity_at: string | null;
    at_risk: boolean;
  };
  courses: StudentProfileCourse[];
};

/** Staff view of one student. Backend asserts the caller's org scope. */
export async function getStudentProfile(studentId: string): Promise<StudentProfile> {
  const r = await apiFetch(`${API_BASE_URL}/analytics/students/${studentId}/profile`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load student profile."), r);
  }
  return (await r.json()) as StudentProfile;
}

// ── Staff profile (non-student users) ─────────────────────────────────────────
export type StaffProfileTask = {
  record_id: string; template_id: string; name: string; target_name: string | null; school_name: string | null;
  school_id: string | null; issued_at: string; deadline: string | null; target_type: string;
  priority: "low" | "medium" | "high"; status: string; blocked: boolean;
  lifecycle: "done" | "blocked" | "overdue" | "not_started" | "in_progress";
};
/**
 * Optional keys are OMITTED by the server when the caller lacks that module's
 * permission; present keys may be empty. Every row is clamped to the caller.
 */
export type StaffProfile = {
  user: {
    id: string; name: string; role: string; role_label: string; status: string;
    state: string | null; district: string | null; zone: string | null; category: string | null;
    created_at: string; last_check_in_at: string | null;
    programmes: { id: string; name: string }[];
    email?: string | null; phone?: string | null;
  };
  /** manage: caller may open the user-management drawer (its actions gate themselves). */
  caps: { manage: boolean };
  edit_user?: SafeUser;
  org: {
    manager: { id: string; name: string; role: string } | null; manager_hidden: boolean;
    reports: { id: string; name: string; role: string }[]; reports_total: number;
  };
  tracker?: {
    counts: { total: number; done: number; overdue: number; blocked: number; in_progress: number; not_started: number };
    tasks: StaffProfileTask[];
  };
  doubts?: {
    open_for_responsibility: number; answered_by_user: number;
    recent: { id: string; subject: string; student_name: string | null; school_name: string | null; status: string; created_at: string }[];
  };
  schools?: { total: number; items: { id: string; name: string; district: string | null; student_count?: number }[] };
  attendance?: { live_classes_marked_30d: number; registers_uploaded_30d: number; last_marked_at: string | null };
  content?: {
    courses?: number; quizzes?: number; batches?: number;
    recent: { kind: "course" | "quiz" | "batch"; id: string; title: string; created_at: string }[];
  };
  activity: { at: string; kind: string; label: string; link: string | null }[];
};

export async function getStaffProfile(id: string): Promise<StaffProfile> {
  const r = await apiFetch(`${API_BASE_URL}/users/${id}/profile`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load profile."), r);
  }
  return r.json();
}

export type Opt = { id: string; name: string };

export type DirectoryStudent = {
  user_id: string;
  name: string;
  roll_number: string | null;
  school_id: string | null;
  school_name: string | null;
  in_charge_id: string | null;
  in_charge_name: string | null;
  state: string | null;
  district: string | null;
  programme_id: string | null;
  programme_name: string | null;
  email?: string | null;
  phone?: string | null;
};

export type StudentDirectoryFilters = {
  q?: string; programme_id?: string; school_id?: string; state?: string;
  district?: string; batch_id?: string; in_charge_id?: string;
  limit?: number; offset?: number;
};

export type StudentFacets = {
  programmes: Opt[]; schools: Opt[]; batches: Opt[]; inCharges: Opt[];
};

/** The scope-bounded student directory. The backend decides who is in it. */
export async function getStudentsDirectory(
  f: StudentDirectoryFilters,
): Promise<{ total: number; rows: DirectoryStudent[] }> {
  const url = new URL(`${API_BASE_URL}/students`);
  for (const [k, v] of Object.entries(f)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load students."), r);
  }
  return (await r.json()) as { total: number; rows: DirectoryStudent[] };
}

/** Filter options the caller may ask for. Prevents offering a filter the
 *  endpoint would reject with a 400. */
export async function getStudentFacets(): Promise<StudentFacets> {
  const r = await apiFetch(`${API_BASE_URL}/students/facets`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load student filters."), r);
  }
  return (await r.json()) as StudentFacets;
}

export async function getTopicStrength(studentId: string): Promise<TopicStrengthRow[]> {
  const r = await apiFetch(`${API_BASE_URL}/analytics/students/${studentId}/topic-strength`);
  if (!r.ok) {
    const err = await r.json().catch(() => null) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load topic strength."), r);
  }
  return (await r.json()) as TopicStrengthRow[];
}

// ── Course Content API (modules + lessons) ─────────────────────

export type CourseLesson = {
  id: string;
  module_id: string;
  title: string;
  youtube_url: string;
  duration_minutes: number | null;
  notes_html: string | null;
  order_index: number;
};

export type CourseModule = {
  id: string;
  course_id: string;
  title: string;
  order_index: number;
  lessons: CourseLesson[];
  module_quizzes: Array<{ id: string; title: string; published: boolean; order_index: number }>;
};

export async function getCourseModules(courseId: string): Promise<CourseModule[]> {
  const r = await apiFetch(`${API_BASE_URL}/courses/${courseId}/modules`);
  if (!r.ok) throw new ApiError(msg("Failed to load modules."), r);
  return (await r.json()) as CourseModule[];
}

export async function createModule(courseId: string, title: string): Promise<CourseModule> {
  const r = await apiFetch(`${API_BASE_URL}/courses/${courseId}/modules`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to create module."), r); }
  return (await r.json()) as CourseModule;
}

export async function reorderModules(courseId: string, ids: string[]): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/courses/${courseId}/modules/reorder`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to reorder modules."), r); }
}

export async function updateModule(moduleId: string, title: string): Promise<CourseModule> {
  const r = await apiFetch(`${API_BASE_URL}/modules/${moduleId}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to update module."), r); }
  return (await r.json()) as CourseModule;
}

export async function deleteModule(moduleId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/modules/${moduleId}`, { method: "DELETE", cache: "no-store" });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to delete module."), r); }
}

export async function createLesson(
  moduleId: string,
  payload: { title: string; youtube_url: string; duration_minutes?: number; notes_html?: string },
): Promise<CourseLesson> {
  const r = await apiFetch(`${API_BASE_URL}/modules/${moduleId}/lessons`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to create lesson."), r); }
  return (await r.json()) as CourseLesson;
}

export async function reorderModuleItems(moduleId: string, items: { id: string, type: 'LESSON' | 'QUIZ' }[]): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/modules/${moduleId}/items/reorder`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to reorder items."), r); }
}

export async function updateLesson(
  lessonId: string,
  payload: { title?: string; youtube_url?: string; duration_minutes?: number | null; notes_html?: string | null },
): Promise<CourseLesson> {
  const r = await apiFetch(`${API_BASE_URL}/lessons/${lessonId}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), cache: "no-store",
  });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to update lesson."), r); }
  return (await r.json()) as CourseLesson;
}

export async function deleteLesson(lessonId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/lessons/${lessonId}`, { method: "DELETE", cache: "no-store" });
  if (!r.ok) { const e = await r.json().catch(() => null) as { message?: string } | null; throw new ApiError(e?.message ?? msg("Failed to delete lesson."), r); }
}

// ── Resources API ──────────────────────────────────────────────

export type Resource = {
  id: string;
  title: string;
  description: string | null;
  url: string;
  type: string | null;
  programme_type: string | null;
  batch_ids: string[] | null;
  school_ids: string[] | null;
  created_at: string;
  /**
   * Row-level authority, decided by the server. AND these with the caller's
   * PBAC permission before showing a button — the permission is the verb, this
   * is the scope, and neither implies the other. Do not infer them from
   * ownership fields on the client: the rule involves programme membership and
   * target closure, and a second implementation of it would drift.
   */
  can_edit: boolean;
  can_delete: boolean;
};

/**
 * Fetch all resources. Optionally filter by programme type.
 */
export async function getResources(programmeType?: string): Promise<Resource[]> {
  const url = new URL(`${API_BASE_URL}/resources`);
  if (programmeType) url.searchParams.set("programme_type", programmeType);

  const response = await apiFetch(url.toString());

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch resources."), response);
  }

  return (await response.json()) as Resource[];
}

/**
 * Create a new resource.
 */
export async function createResource(payload: {
  title: string;
  description?: string;
  url: string;
  type?: string;
  programme_type?: string;
  batch_ids?: string[];
  school_ids?: string[];
  uploaded_by: string;
  role: string;
}): Promise<Resource> {
  const response = await apiFetch(`${API_BASE_URL}/resources`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to create resource."),
      response,
    );
  }

  return (await response.json()) as Resource;
}

/**
 * Update an existing resource.
 */
export async function updateResource(
  id: string,
  payload: {
    title: string;
    description?: string;
    url: string;
    type?: string;
    programme_type?: string;
    batch_ids?: string[];
    school_ids?: string[];
  },
): Promise<Resource> {
  const response = await apiFetch(`${API_BASE_URL}/resources/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to update resource."),
      response,
    );
  }

  return (await response.json()) as Resource;
}

/**
 * Delete a resource by id.
 */
export async function deleteResource(id: string): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/resources/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to delete resource."),
      response,
    );
  }
}

// ── User Management API ────────────────────────────────────────

export type SchoolOption = {
  id: string;
  name: string;
  state: string | null;
  district: string | null;
  code: string | null;
  fellow_id: string | null;
  fellow_name: string | null;
  /** The in-charge's manager (Zonal Manager); null when unassigned or unmanaged. */
  zm_id?: string | null;
  zm_name?: string | null;
  /** Optional school-visit verification geometry; null until an admin sets it.
   *  Optional on the type so payloads cached before migration 096 still typecheck. */
  latitude?: number | null;
  longitude?: number | null;
  /** Overrides the 200 m default when set. */
  verification_radius_m?: number | null;
};

/** The optional geo trio accepted by school create/update. */
export type SchoolGeoInput = {
  latitude?: number | null;
  longitude?: number | null;
  verification_radius_m?: number | null;
};

/**
 * Fetch all schools (id + name) for user-creation pickers.
 * Backed by GET /schools (gated by user_management.create OR schools.view).
 */
export async function fetchSchools(): Promise<SchoolOption[]> {
  const response = await apiFetch(`${API_BASE_URL}/schools`);

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch schools."), response);
  }

  return (await response.json()) as SchoolOption[];
}

/**
 * Schools the caller may TARGET — a strictly smaller set than `fetchSchools`.
 *
 * The plain listing adds every school with no fellow assigned, so a manager can
 * pick one and assign that fellow. Broadcasting study material to a school's
 * students is a much larger act, and the write path checks this narrower set.
 * A picker that chooses an AUDIENCE must use this one, or it offers schools the
 * save then refuses.
 */
export async function fetchTargetableSchools(): Promise<SchoolOption[]> {
  const response = await apiFetch(`${API_BASE_URL}/schools?scope=targeting`);

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch schools."), response);
  }

  return (await response.json()) as SchoolOption[];
}

/** Create a single school. */
export async function createSchool(payload: {
  name: string;
  district?: string;
  state?: string;
  code?: string;
} & SchoolGeoInput): Promise<SchoolOption> {
  const response = await apiFetch(`${API_BASE_URL}/schools`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to create school."), response);
  }
  return (await response.json()) as SchoolOption;
}

/** Update a single school. */
export async function updateSchool(
  id: string,
  payload: { name?: string; district?: string; state?: string; code?: string } & SchoolGeoInput,
): Promise<SchoolOption> {
  const response = await apiFetch(`${API_BASE_URL}/schools/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to update school."), response);
  }
  return (await response.json()) as SchoolOption;
}

/** Bulk-upload schools from a CSV file. */
export async function bulkUploadSchools(
  file: File,
  programmeId?: string | null,
): Promise<{ created: number; skipped: number; errors: string[]; corrections: string[]; skippedRows: Array<Record<string, string>> }> {
  const formData = new FormData();
  formData.append("file", file);
  // Optional: every created school is attached to this programme (server checks
  // the same authority as the hub's attach button).
  if (programmeId) formData.append("programme_id", programmeId);
  const response = await apiFetch(`${API_BASE_URL}/schools/bulk`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to upload schools."), response);
  }
  return (await response.json()) as { created: number; skipped: number; errors: string[]; corrections: string[]; skippedRows: Array<Record<string, string>> };
}

/** Download URL for the bulk school upload CSV template. */
export function getSchoolTemplateUrl(): string {
  return `${API_BASE_URL}/schools/template`;
}

/** Set (or clear) the single fellow assigned to a school. */
export async function setSchoolFellow(
  schoolId: string,
  fellowId: string | null,
): Promise<SchoolOption> {
  const response = await apiFetch(`${API_BASE_URL}/schools/${schoolId}/fellow`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fellow_id: fellowId }),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to update school in-charge."), response);
  }
  return (await response.json()) as SchoolOption;
}

export type SchoolRosterStudent = {
  id: string;
  name: string;
  roll_number: string | null;
  email: string | null;
  programme: string | null;
  status: string;
};

export type SchoolRosterDetail = {
  school: SchoolOption & { fellow_email: string | null; zm_email?: string | null };
  stats: {
    student_count: number;
    programmes: { programme: string | null; count: number }[];
  };
  students: SchoolRosterStudent[];
  /** ACTIVE batches hosted at this school, each with its ACTIVE student members (may include students from other schools; empty batches included). */
  batches: {
    id: string;
    name: string;
    programme_type: string | null;
    students: SchoolRosterStudent[];
  }[];
};

/** Detail for one school: row + fellow, quick stats, ACTIVE student roster. */
export async function fetchSchoolRosterDetail(schoolId: string): Promise<SchoolRosterDetail> {
  const response = await apiFetch(`${API_BASE_URL}/schools/${schoolId}`, { cache: "no-store" });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to fetch school."), response);
  }
  return (await response.json()) as SchoolRosterDetail;
}

/**
 * Create a single user.
 */
export type StudentCreationDestinations = {
  requires_batch: boolean;
  programmes: Array<{ id: string; name: string; kind: string }>;
  batches: Array<{ id: string; name: string; programme_id: string }>;
};
export async function getStudentCreationDestinations(): Promise<StudentCreationDestinations> {
  const response = await apiFetch(`${API_BASE_URL}/users/create-destinations`, { cache: "no-store" });
  if (!response.ok) throw new ApiError(msg("Could not load student destinations."), response);
  return response.json() as Promise<StudentCreationDestinations>;
}

export async function createUser(payload: {
  name: string;
  email?: string;
  phone?: string;
  role: string;
  programme_type?: string;
  programme_id?: string;
  batch_id?: string;
  fellow_id?: string;
  school_id?: string;
  state?: string;
  school_code?: string;
  roll_number?: string;
  district?: string;
  password?: string;
  manager_id?: string | null;
}): Promise<SafeUser> {
  const response = await apiFetch(`${API_BASE_URL}/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to create user."),
      response,
    );
  }

  return (await response.json()) as SafeUser;
}

export async function updateUser(
  userId: string,
  payload: {
    name?: string;
    email?: string;
    phone?: string;
    programme_type?: string;
    programme_id?: string;
    school_id?: string;
    state?: string;
    school_code?: string;
    roll_number?: string;
    district?: string;
    manager_id?: string | null;
  },
): Promise<SafeUser> {
  const response = await apiFetch(`${API_BASE_URL}/users/${userId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to update user."), response);
  }
  return (await response.json()) as SafeUser;
}

/** Hard-delete: removes the user row + Clerk account. Irreversible. */
export async function deleteUser(userId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/${userId}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to delete user."), response);
  }
}

/** Bulk hard-delete: deletes multiple users in one request. Returns per-ID results. */
export async function bulkDeleteUsers(ids: string[]): Promise<{
  deleted: string[];
  failed: { id: string; reason: string }[];
}> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/bulk`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to bulk delete users."), response);
  }
  return response.json() as Promise<{ deleted: string[]; failed: { id: string; reason: string }[] }>;
}

/** Archive (soft-delete): sets status → INACTIVE. Reversible. */
export async function archiveUser(userId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/${userId}/archive`,
    { method: "PATCH", cache: "no-store" },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to archive user."), response);
  }
}

export type ManagerOption = {
  id: string;
  full_name: string;
  state: string | null;
  zone: string | null;
};

/**
 * Fetch users eligible to be a manager, filtered by role.
 * Used to populate manager dropdowns when creating/editing users.
 */
export async function getManagers(
  role: "PROGRAM_MANAGER" | "ZONAL_MANAGER",
): Promise<ManagerOption[]> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/managers?role=${encodeURIComponent(role)}`,
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? `getManagers failed: ${response.status}`, response);
  }
  return (await response.json()) as ManagerOption[];
}

export type FellowSchoolAssignment = {
  id: string;
  name: string;
  district: string | null;
  state: string | null;
  assigned_at: string;
};

/** Schools currently assigned to a fellow. */
export async function getSchoolAssignments(userId: string): Promise<FellowSchoolAssignment[]> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/${userId}/school-assignments`,
    { cache: "no-store" },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to load school assignments."), response);
  }
  return (await response.json()) as FellowSchoolAssignment[];
}

/** Assign a school to a fellow. */
export async function assignFellowSchool(userId: string, schoolId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/${userId}/school-assignments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ school_id: schoolId }),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to assign school."), response);
  }
}

/** Remove a fellow's school assignment. */
export async function unassignFellowSchool(userId: string, schoolId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/users/${userId}/school-assignments/${schoolId}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to remove school assignment."), response);
  }
}

/**
 * Bulk upload users via CSV file.
 */
export async function bulkUploadUsers(
  file: File,
): Promise<{ created: number; skipped: number; errors: string[]; credentials: Array<{ name: string; rollNumber: string; tempPassword?: string }>; corrections: string[]; skippedRows: Array<Record<string, string>> }> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await apiFetch(`${API_BASE_URL}/users/bulk`, {
    method: "POST",
    body: formData,
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;

    throw new ApiError(
      errorBody?.message ?? msg("Failed to upload users."),
      response,
    );
  }

  return (await response.json()) as {
    created: number;
    skipped: number;
    errors: string[];
    credentials: Array<{ name: string; rollNumber: string; tempPassword?: string }>;
    corrections: string[];
    skippedRows: Array<Record<string, string>>;
  };
}

/**
 * Download CSV template for bulk user upload.
 */
export function getUserTemplateUrl(role?: string): string {
  if (role && role.trim()) {
    const params = new URLSearchParams({ role: role.trim() });
    return `${API_BASE_URL}/users/export/template?${params.toString()}`;
  }
  return `${API_BASE_URL}/users/export/template`;
}

// ── Announcements API ──────────────────────────────────────────

export type Announcement = {
  id: string;
  title: string;
  body: string;
  target_roles: string[];
  programme_type: string | null;
  created_at: string;
  is_read: boolean;
};

export async function getAnnouncements(role?: string): Promise<Announcement[]> {
  const params = new URLSearchParams();
  if (role) params.append("role", role);

  const url = `${API_BASE_URL}/announcements${params.toString() ? `?${params.toString()}` : ""}`;

  const response = await apiFetch(url, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });

  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch announcements."), response);
  }

  return (await response.json()) as Announcement[];
}

export async function createAnnouncement(payload: {
  title: string;
  body: string;
  target_roles: string[];
  programme_type?: string;
  batch_ids?: string[];
  created_by: string;
  role: string;
}): Promise<Announcement> {
  const response = await apiFetch(`${API_BASE_URL}/announcements`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;
    throw new ApiError(
      errorBody?.message ?? msg("Failed to create announcement."),
      response,
    );
  }

  return (await response.json()) as Announcement;
}

export type SendNotificationDto = {
  title: string;
  body: string;
  scope: "all_my_students" | "schools" | "users";
  school_ids?: string[];
  user_ids?: string[];
  link?: string;
};

export async function sendNotification(
  dto: SendNotificationDto,
): Promise<{ delivered: number; dropped: number }> {
  const response = await apiFetch(`${API_BASE_URL}/notifications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dto),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;
    throw new ApiError(
      errorBody?.message ?? msg("Failed to send notification."),
      response,
    );
  }

  return (await response.json()) as { delivered: number; dropped: number };
}

export async function getAnnouncementUnreadCount(): Promise<{ count: number }> {
  const response = await apiFetch(
    `${API_BASE_URL}/announcements/unread-count`,
    {
      method: "GET",
      headers: { "Content-Type": "application/json" },
    },
  );

  if (!response.ok) {
    throw new ApiError(
      msg("Failed to fetch announcement unread count."),
      response,
    );
  }

  return (await response.json()) as { count: number };
}

export async function markAnnouncementRead(id: string): Promise<void> {
  await apiFetch(`${API_BASE_URL}/announcements/${id}/read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
}

export async function markAllAnnouncementsRead(): Promise<void> {
  await apiFetch(`${API_BASE_URL}/announcements/mark-all-read`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
  });
}

// ── Doubts API ─────────────────────────────────────────────────

export type Doubt = {
  id: string;
  student_id: string;
  student_name: string | null;
  school_name: string | null;
  subject: string;
  body: string;
  status: "OPEN" | "ANSWERED";
  answer: string | null;
  /** The cohort this doubt was asked in, frozen at submission. NULL whenever
   *  the student's affiliation is unknown, which today is most of them. */
  programme_id: string | null;
  answered_by_user_id: string | null;
  answered_at: string | null;
  created_at: string;
};

/**
 * Fetch doubts. Backend scopes by req.auth; role/studentId params are
 * accepted for call-site compatibility but no longer interpolated into the URL.
 */
export async function getDoubts(_role?: string, _studentId?: string): Promise<Doubt[]> {
  const r = await apiFetch(`${API_BASE_URL}/doubts`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load doubts."), r);
  }
  return r.json();
}

/**
 * Answer an existing doubt (FELLOW / admin roles).
 */
export async function answerDoubt(id: string, answer: string): Promise<Doubt> {
  const r = await apiFetch(`${API_BASE_URL}/doubts/${id}/answer`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answer }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to answer doubt."), r);
  }
  return r.json();
}

export async function deleteDoubt(id: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/doubts/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete doubt."), r);
  }
}

/**
 * Submit a new doubt (STUDENT only).
 */
export async function submitDoubt(payload: {
  student_id: string;
  subject: string;
  body: string;
  role: string;
}): Promise<Doubt> {
  const response = await apiFetch(`${API_BASE_URL}/doubts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;
    throw new ApiError(
      errorBody?.message ?? msg("Failed to submit doubt."),
      response,
    );
  }

  return (await response.json()) as Doubt;
}

// ── Bundles API ───────────────────────────────────────────────

export type Bundle = {
  id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  course_count: number;
  student_count: number;
};

export type BundleCourse = {
  id: string;
  title: string;
  programme_type: string;
  status: string;
  order_index: number;
};

export type BundleEnrolledStudent = {
  id: string;
  name: string;
  email: string;
  roll_number: string | null;
  enrolled_at: string;
  /** Set when the enrolment was granted via a batch — managed there, not here. */
  via_batch_id?: string | null;
  via_batch_name?: string | null;
};

export type BundleTest = {
  id: string;
  title: string;
  question_count: number;
  published: boolean;
  duration_minutes: number | null;
  max_attempts: number | null;
  order_index: number;
};

export type BundleDetail = {
  id: string;
  name: string;
  description: string | null;
  created_by: string | null;
  created_at: string;
  courses: BundleCourse[];
  enrolled_students: BundleEnrolledStudent[];
  tests: BundleTest[];
};

export async function getBundles(studentId?: string): Promise<Bundle[]> {
  const url = new URL(`${API_BASE_URL}/bundles`);
  if (studentId) url.searchParams.set("student_id", studentId);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch bundles."), r);
  return (await r.json()) as Bundle[];
}

export async function getBundleById(id: string): Promise<BundleDetail> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${id}`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch bundle."), r);
  }
  return (await r.json()) as BundleDetail;
}

export async function createBundle(payload: {
  name: string;
  description?: string;
}): Promise<Bundle> {
  const r = await apiFetch(`${API_BASE_URL}/bundles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create bundle."), r);
  }
  return (await r.json()) as Bundle;
}

export async function deleteBundle(id: string): Promise<{ deleted: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete bundle."), r);
  }
  return (await r.json()) as { deleted: boolean };
}

export async function addCourseToBundle(
  bundleId: string,
  courseId: string,
): Promise<{ added: boolean; students_enrolled: number }> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${bundleId}/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ course_id: courseId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add course to bundle."), r);
  }
  return (await r.json()) as { added: boolean; students_enrolled: number };
}

export async function removeCourseFromBundle(
  bundleId: string,
  courseId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(
    `${API_BASE_URL}/bundles/${bundleId}/courses/${courseId}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove course from bundle."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export async function reorderBundleCourses(
  bundleId: string,
  ids: string[],
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${bundleId}/courses/reorder`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to reorder courses."), r);
  }
}

export async function enrolStudentInBundle(
  bundleId: string,
  studentId: string,
): Promise<{ enrolled: boolean; courses_enrolled: number }> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${bundleId}/enrol`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ student_id: studentId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to enrol student in bundle."), r);
  }
  return (await r.json()) as { enrolled: boolean; courses_enrolled: number };
}

export async function getBundleEnrolledStudents(bundleId: string): Promise<BundleEnrolledStudent[]> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${bundleId}/enrol`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch bundle students."), r);
  return (await r.json()) as BundleEnrolledStudent[];
}

export async function removeStudentFromBundle(
  bundleId: string,
  studentId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(
    `${API_BASE_URL}/bundles/${bundleId}/enrol/${studentId}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove student from bundle."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export async function addTestToBundle(
  bundleId: string,
  quizId: string,
): Promise<{ added: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/bundles/${bundleId}/tests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quiz_id: quizId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add quiz to bundle."), r);
  }
  return (await r.json()) as { added: boolean };
}

export async function removeTestFromBundle(
  bundleId: string,
  quizId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(
    `${API_BASE_URL}/bundles/${bundleId}/tests/${quizId}`,
    { method: "DELETE", cache: "no-store" },
  );
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove quiz from bundle."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export type AvailableQuiz = Omit<Quiz, "questions"> & {
  /** false when the quiz is batch-granted and outside its availability window. */
  attemptable?: boolean;
  /**
   * Past due with nothing to show for it — no completed attempt, no grace window.
   * Server-derived: never recompute it from due_at on the client, or the badge
   * stops matching what the backend actually enforced.
   */
  missed?: boolean;
  available_from?: string | null;
  due_at?: string | null;
};

export async function getAvailableQuizzes(): Promise<AvailableQuiz[]> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/available`);
  if (!r.ok) throw new ApiError(msg("Failed to fetch available quizzes."), r);
  return (await r.json()) as AvailableQuiz[];
}

// ── Bulk enrolment API ─────────────────────────────────────────
//
// What is left of the retired Bulk Assign module: the User Management
// "Bulk Assign" panel filters students and enrols them in courses/bundles in
// one call. The standalone /dashboard/bulk-manage page and its unenrol +
// enrolled-items endpoints are gone; enrolment at scale belongs to Batches.

export type StudentForBulk = {
  id: string;
  name: string;
  roll_number: string | null;
  programme_type: string | null;
  state: string | null;
  district: string | null;
  school_name: string | null;
};

export type StudentFilters = {
  state?: string;
  district?: string;
  school_id?: string;
  programme_type?: string;
  search?: string;
};

/**
 * Returns the PAGE, not a bare array: callers were dropping `truncated` on the
 * floor and rendering a silent prefix of the matches as if it were all of them.
 *
 * `school_name` rather than `school_id` — this caller has always sent free text
 * from a "School name" input, which the server used to interpret as a name
 * substring under the `school_id` parameter name.
 */
export async function getStudentsForBulk(
  filters: StudentFilters,
): Promise<StudentRosterPage> {
  return getStudentRoster({
    state:          filters.state,
    district:       filters.district,
    school_name:    filters.school_id,
    programme_type: filters.programme_type,
    search:         filters.search,
  });
}

export async function bulkEnrol(payload: {
  student_ids: string[];
  course_ids?: string[];
  bundle_ids?: string[];
}): Promise<{ enrolled_courses: number; enrolled_bundles: number; skipped: number }> {
  const r = await apiFetch(`${API_BASE_URL}/enrolments/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to bulk enrol."), r);
  }
  return (await r.json()) as { enrolled_courses: number; enrolled_bundles: number; skipped: number };
}

// ── Student Report PDFs ────────────────────────────────────────
//
// The report endpoints are protected by the same bearer-token auth as the rest
// of the API. A plain `window.open` would NOT carry the Authorization header,
// so the PDF is fetched as a blob through `apiFetch` (which injects the token)
// and the resulting object URL is opened/downloaded by the caller.

export type StudentReportPdf = { blob: Blob; filename: string };

function extractFilename(response: Response, fallback: string): string {
  const header = response.headers.get("content-disposition");
  if (header) {
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
    if (match?.[1]) return decodeURIComponent(match[1]);
  }
  return fallback;
}

/**
 * Download a course report PDF for a single student.
 * Backend: GET /reports/students/:studentId/pdf?scope=course&ref_id=<courseId>
 */
export async function downloadStudentCourseReportPdf(
  studentId: string,
  courseId: string,
): Promise<StudentReportPdf> {
  const url = new URL(`${API_BASE_URL}/reports/students/${studentId}/pdf`);
  url.searchParams.set("scope", "course");
  url.searchParams.set("ref_id", courseId);

  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to download course report."), r);
  }
  return { blob: await r.blob(), filename: extractFilename(r, "course-report.pdf") };
}

/**
 * Download a single-test report PDF for a student.
 * Backend: GET /reports/students/:studentId/pdf?scope=test&ref_id=<quizId>
 */
export async function downloadStudentTestReportPdf(
  studentId: string,
  quizId: string,
): Promise<StudentReportPdf> {
  const url = new URL(`${API_BASE_URL}/reports/students/${studentId}/pdf`);
  url.searchParams.set("scope", "test");
  url.searchParams.set("ref_id", quizId);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to download quiz report."), r);
  }
  return { blob: await r.blob(), filename: extractFilename(r, "test-report.pdf") };
}

/**
 * Download the current month-to-date period report PDF for a single student.
 * Backend: GET /reports/students/:studentId/period/pdf?type=MONTHLY&start=<iso>&end=<iso>
 *
 * An explicit UTC range (1st of the current month → now) is sent so the report
 * always reflects the *current* month-to-date. Without dates the backend
 * defaults MONTHLY to the last *completed* calendar month, which shows an empty
 * report for recent test data when downloaded mid-month.
 */
export async function downloadStudentMonthlyReportPdf(
  studentId: string,
): Promise<StudentReportPdf> {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const end = now.toISOString();
  const url = new URL(`${API_BASE_URL}/reports/students/${studentId}/period/pdf`);
  url.searchParams.set("type", "MONTHLY");
  url.searchParams.set("start", start);
  url.searchParams.set("end", end);
  const r = await apiFetch(url.toString());
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to download monthly report."), r);
  }
  return { blob: await r.blob(), filename: extractFilename(r, "monthly-report.pdf") };
}

/**
 * Download the full-history report PDF for a single student.
 * Backend: GET /reports/students/:studentId/full/pdf
 */
export async function downloadStudentFullReportPdf(
  studentId: string,
): Promise<StudentReportPdf> {
  const url = `${API_BASE_URL}/reports/students/${studentId}/full/pdf`;
  const r = await apiFetch(url);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to download full report."), r);
  }
  return { blob: await r.blob(), filename: extractFilename(r, "full-report.pdf") };
}

// ── Student Performance History ────────────────────────────────

export type PerformanceHistoryRow = {
  attempt_id: string;
  quiz_id: string;
  quiz_title: string;
  quiz_type: string;
  submitted_at: string;
  batch_label: string | null;
  subjects: { subject: string; score: number; max: number; rank: number }[];
  total: { marks: number; max: number; percent: number };
  ranks: { test: number; school: number | null; programme: number | null };
  percentile: number;
  total_students: number;
};
export type PerformanceHistoryResponse = { rows: PerformanceHistoryRow[] };

/**
 * Fetch every past completed attempt for the student with per-subject scores + ranks.
 * Backend: GET /reports/students/:studentId/history
 */
export async function getStudentPerformanceHistory(studentId: string): Promise<PerformanceHistoryResponse> {
  const r = await apiFetch(`${API_BASE_URL}/reports/students/${studentId}/history`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to load performance history."), r);
  }
  return (await r.json()) as PerformanceHistoryResponse;
}

/**
 * Fetch the one-time practice payload for a quiz (questions + answers).
 * Backend: GET /quizzes/:id/practice-payload
 */
export async function getPracticePayload(quizId: string): Promise<PracticePayload> {
  const r = await apiFetch(`${API_BASE_URL}/quizzes/${quizId}/practice-payload`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Practice is not available for this quiz."), r);
  }
  return (await r.json()) as PracticePayload;
}

// ---------------------------------------------------------------------------
// Bulk report jobs
// ---------------------------------------------------------------------------

export type BulkReportStatus = {
  status: "pending" | "running" | "done" | "error";
  total: number;
  done: number;
  failed: number;
  percent: number;
  error?: string;
};

export async function startBulkReport(body: {
  scope: "monthly" | "course" | "full";
  courseId?: string;
  filters: AnalyticsStudentsPageParams;
}): Promise<{ jobId: string }> {
  const response = await apiFetch(`${API_BASE_URL}/reports/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const e = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to start bulk download."), response);
  }
  return (await response.json()) as { jobId: string };
}

export async function getBulkReportStatus(jobId: string): Promise<BulkReportStatus> {
  const response = await apiFetch(`${API_BASE_URL}/reports/bulk/${jobId}`);
  if (!response.ok) {
    const e = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to fetch bulk status."), response);
  }
  return (await response.json()) as BulkReportStatus;
}

export async function downloadBulkReport(jobId: string): Promise<StudentReportPdf> {
  const response = await apiFetch(`${API_BASE_URL}/reports/bulk/${jobId}/download`);
  if (!response.ok) {
    const e = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(e?.message ?? msg("Failed to download ZIP."), response);
  }
  const blob = await response.blob();
  return { blob, filename: `OpenGrad-Reports-${jobId}.zip` };
}

// ─ Assessments overview (Spec B) ───────────────────────────────────────────

export type AssessmentsOverviewItem = {
  quiz_id: string;
  title: string;
  type: 'MODULE' | 'PROGRAM';
  course_title: string | null;
  bundle_title: string | null;
  duration_minutes: number | null;
  /** The owning programme, when the row was reached through the caller's own. */
  programme_name: string | null;
  max_attempts: number | null;
  attempts_count: number;
  students_attempted: number;
  avg_score_pct: number | null;
  pass_rate_pct: number | null;
  last_attempted_at: string | null;
};

export type AssessmentsOverview = {
  items: AssessmentsOverviewItem[];
  page: number;
  size: number;
  total: number;
};

export type AssessmentsOverviewFilters = {
  type?: 'MODULE' | 'PROGRAM' | 'ALL';
  course_id?: string;
  bundle_id?: string;
  batch_id?: string;
  programme_id?: string;
  from?: string;
  to?: string;
  q?: string;
  page?: number;
  size?: number;
};

export async function getAssessmentsOverview(
  filters: AssessmentsOverviewFilters = {},
): Promise<AssessmentsOverview> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const r = await apiFetch(`${API_BASE_URL}/analytics/assessments-overview?${qs.toString()}`, { cache: 'no-store' });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg('Failed to load quizzes overview.'), r);
  }
  return r.json();
}

// ─ Question stats (Spec B) ─────────────────────────────────────────────────

export type QuestionStat = {
  snapshot_id: string;
  content_html: string;
  subject: string | null;
  topic: string | null;
  correct_count: number;
  wrong_count: number;
  skipped_count: number;
  total_attempts: number;
  avg_time_correct_seconds: number | null;
};

export async function getQuestionStats(quizId: string): Promise<QuestionStat[]> {
  const r = await apiFetch(`${API_BASE_URL}/analytics/quizzes/${quizId}/question-stats`, { cache: 'no-store' });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg('Failed to load question stats.'), r);
  }
  return r.json();
}

// ── Batches API ────────────────────────────────────────────────

export type Batch = {
  id: string;
  name: string;
  school_id: string | null;
  school_name: string | null;
  /** Owning programme (null on legacy batches). */
  programme_id?: string | null;
  programme_type: string | null;
  /** Where this cohort's official individual attendance comes from. */
  delivery_mode: "ONLINE" | "SCHOOL_BASED";
  /** True once attendance history exists — after that the mode is frozen. */
  delivery_mode_locked: boolean;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  created_by: string | null;
  created_at: string;
  member_count: number;
  course_count: number;
  bundle_count: number;
  test_count: number;
  /**
   * Members with no school in-charge in any batch of this programme: no Zonal
   * Manager or in-charge reaches them, so staff-assigned student tasks skip them.
   * Optional until every backend serves it.
   */
  members_without_in_charge?: number;
};

export type BatchMember = {
  id: string;
  name: string;
  email: string;
  roll_number: string | null;
  enrolled_at: string;
  fellow_id: string | null;
  fellow_name: string | null;
  /** The student's own school. Optional until every backend serves it. */
  school_id?: string | null;
  school_name?: string | null;
};

export type BatchCourseEntry = {
  id: string;
  title: string;
  programme_type: string;
  status: string;
  /** true when pinned directly on the batch; false when it only comes from a bundle. */
  is_direct: boolean;
  /** names of the batch's bundles that supply this course. */
  via_bundles: string[];
};

export type BatchBundleEntry = {
  id: string;
  name: string;
  course_count: number;
};

export type BatchTestEntry = {
  id: string;
  title: string;
  published: boolean;
  available_from: string | null;
  due_at: string | null;
};

export type BatchDetail = Batch & {
  members: BatchMember[];
  courses: BatchCourseEntry[];
  bundles: BatchBundleEntry[];
  tests: BatchTestEntry[];
};

export type BatchPayload = {
  name?: string;
  /** Owning programme; create only — the API ignores it on update. */
  programme_id?: string | null;
  school_id?: string | null;
  programme_type?: string | null;
  /** Required on create — the API rejects a batch without one. */
  delivery_mode?: "ONLINE" | "SCHOOL_BASED";
  status?: string;
  starts_on?: string | null;
  ends_on?: string | null;
};

export async function getBatches(status?: "ACTIVE" | "ARCHIVED" | "all"): Promise<Batch[]> {
  const url = new URL(`${API_BASE_URL}/batches`);
  if (status) url.searchParams.set("status", status);
  const r = await apiFetch(url.toString());
  if (!r.ok) throw new ApiError(msg("Failed to fetch batches."), r);
  return (await r.json()) as Batch[];
}

export async function getBatchById(id: string): Promise<BatchDetail> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${id}`);
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to fetch batch."), r);
  }
  return (await r.json()) as BatchDetail;
}

export async function createBatch(payload: BatchPayload): Promise<Batch> {
  const r = await apiFetch(`${API_BASE_URL}/batches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to create batch."), r);
  }
  return (await r.json()) as Batch;
}

export async function updateBatch(id: string, payload: BatchPayload): Promise<Batch> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update batch."), r);
  }
  return (await r.json()) as Batch;
}

export async function deleteBatch(id: string): Promise<{ deleted: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${id}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to delete batch."), r);
  }
  return (await r.json()) as { deleted: boolean };
}

export async function addBatchMembers(
  batchId: string,
  userIds: string[],
): Promise<{ enrolled: number; already_enrolled: number }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_ids: userIds }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add students to batch."), r);
  }
  return (await r.json()) as { enrolled: number; already_enrolled: number };
}

export type RollResolution = {
  roll_number: string;
  status: "ready" | "already_enrolled" | "inactive" | "other_programme" | "not_found" | "duplicate";
  student: { id: string; name: string; school_name: string | null } | null;
};

/** Preview for a roll-number upload: one row per input, in order. Enrols nobody. */
export async function resolveBatchRollNumbers(
  batchId: string,
  rollNumbers: string[],
): Promise<RollResolution[]> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/members/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roll_numbers: rollNumbers }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to check roll numbers."), r);
  }
  return ((await r.json()) as { rows: RollResolution[] }).rows;
}

export async function removeBatchMember(
  batchId: string,
  userId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/members/${userId}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove student from batch."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export async function setBatchMembersFellow(
  batchId: string,
  userIds: string[],
  fellowId: string | null,
  reassignOpen = false,
): Promise<{ updated: number; reassigned: number }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/members/fellow`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_ids: userIds, fellow_id: fellowId, reassign_open: reassignOpen }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to set batch school in-charge."), r);
  }
  return (await r.json()) as { updated: number; reassigned: number };
}

/** Give every member with no school in-charge their own school's in-charge. Never replaces a chosen one. */
export async function fillBatchMembersFellowFromSchool(
  batchId: string,
): Promise<{ updated: number; still_missing: number; no_school: number; school_without_in_charge: number }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/members/fellow/from-school`, {
    method: "POST",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to set batch school in-charge."), r);
  }
  return (await r.json()) as { updated: number; still_missing: number; no_school: number; school_without_in_charge: number };
}

export async function addCourseToBatch(
  batchId: string,
  courseId: string,
): Promise<{ added: boolean; students_enrolled: number }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/courses`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ course_id: courseId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add course to batch."), r);
  }
  return (await r.json()) as { added: boolean; students_enrolled: number };
}

export async function removeCourseFromBatch(
  batchId: string,
  courseId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/courses/${courseId}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove course from batch."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export async function addBundleToBatch(
  batchId: string,
  bundleId: string,
): Promise<{ added: boolean; students_enrolled: number }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/bundles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle_id: bundleId }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add bundle to batch."), r);
  }
  return (await r.json()) as { added: boolean; students_enrolled: number };
}

export async function removeBundleFromBatch(
  batchId: string,
  bundleId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/bundles/${bundleId}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove bundle from batch."), r);
  }
  return (await r.json()) as { removed: boolean };
}

export async function addTestToBatch(
  batchId: string,
  quizId: string,
  window?: { available_from?: string | null; due_at?: string | null },
): Promise<{ added: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/tests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quiz_id: quizId, ...window }),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to add quiz to batch."), r);
  }
  return (await r.json()) as { added: boolean };
}

export async function updateBatchTest(
  batchId: string,
  quizId: string,
  window: { available_from?: string | null; due_at?: string | null },
): Promise<{ updated: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/tests/${quizId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(window),
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to update quiz window."), r);
  }
  return (await r.json()) as { updated: boolean };
}

export async function removeTestFromBatch(
  batchId: string,
  quizId: string,
): Promise<{ removed: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/batches/${batchId}/tests/${quizId}`, {
    method: "DELETE",
    cache: "no-store",
  });
  if (!r.ok) {
    const err = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(err?.message ?? msg("Failed to remove quiz from batch."), r);
  }
  return (await r.json()) as { removed: boolean };
}


// ── Tests (Deprecated Name) / Assessments (New Name) ────────────────────────────────────────────

export type PasswordResetRequest = {
  id: string;
  user_id: string;
  student_name: string;
  roll_number: string;
  school_name: string | null;
  created_at: string;
};

/** Public — called from the sign-in page before any session exists. */
export async function requestUgPasswordReset(
  rollNumber: string,
  dob: string,
): Promise<{ message: string }> {
  const response = await fetch(`${API_BASE_URL}/auth/forgot-password/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rollNumber, dob }),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new ApiError(msg("Could not submit the request. Please try again later."), response);
  }
  return (await response.json()) as { message: string };
}

export async function getPasswordResetRequests(): Promise<PasswordResetRequest[]> {
  const response = await apiFetch(`${API_BASE_URL}/auth/password-reset-requests`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new ApiError(msg("Failed to fetch password reset requests."), response);
  }
  return (await response.json()) as PasswordResetRequest[];
}

export async function approvePasswordResetRequest(id: string, password: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/auth/password-reset-requests/${id}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? msg("Failed to approve request."), response);
  }
}

export async function rejectPasswordResetRequest(id: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE_URL}/auth/password-reset-requests/${id}/reject`,
    { method: "POST", cache: "no-store" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? msg("Failed to reject request."), response);
  }
}

// ── Question reports ───────────────────────────────────────────────────────

export const REPORT_CATEGORIES = [
  "WRONG_ANSWER", "UNCLEAR_OR_TYPO", "IMAGE_BROKEN", "OPTIONS_WRONG", "OTHER",
] as const;
export type ReportCategory = typeof REPORT_CATEGORIES[number];

/** Student-facing labels. Keep in sync with REPORT_CATEGORIES. */
export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  WRONG_ANSWER:    msg("Wrong or missing answer"),
  UNCLEAR_OR_TYPO: msg("Typo or unclear wording"),
  IMAGE_BROKEN:    msg("Image or diagram broken"),
  OPTIONS_WRONG:   msg("Options are wrong"),
  OTHER:           msg("Something else"),
};

export type QuestionReport = {
  id: string;
  question_id: string;
  parent_question_id: string | null;
  quiz_id: string;
  attempt_id: string | null;
  question_snapshot_id: string | null;
  student_id: string;
  category: ReportCategory;
  note: string | null;
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
};

export type QuestionReportRow = QuestionReport & {
  student_name: string;
  quiz_title: string;
  used_in_quizzes: number;
};

export type MyQuestionReport = {
  question_snapshot_id: string | null;
  question_id: string;
  category: ReportCategory;
  status: string;
};

export async function reportQuestion(
  snapshotId: string,
  category: ReportCategory,
  note?: string | null,
): Promise<QuestionReport> {
  const r = await apiFetch(`${API_BASE_URL}/question-reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ snapshot_id: snapshotId, category, note: note ?? null }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to submit report."), r);
  return r.json();
}

export async function getMyQuestionReports(attemptId: string): Promise<MyQuestionReport[]> {
  const r = await apiFetch(`${API_BASE_URL}/question-reports/mine?attempt_id=${attemptId}`);
  if (!r.ok) throw new ApiError(msg("Failed to load your reports."), r);
  return r.json();
}

export async function getQuestionReports(
  params: { quiz_id?: string; status?: string; question_id?: string } = {},
): Promise<QuestionReportRow[]> {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][],
  ).toString();
  const r = await apiFetch(`${API_BASE_URL}/question-reports${qs ? `?${qs}` : ""}`);
  if (!r.ok) throw new ApiError(msg("Failed to load reports."), r);
  return r.json();
}

export async function getQuestionReportCounts(
  quizId?: string,
): Promise<{ bank_question_id: string; open_count: number }[]> {
  const r = await apiFetch(
    `${API_BASE_URL}/question-reports/counts${quizId ? `?quiz_id=${quizId}` : ""}`,
  );
  if (!r.ok) throw new ApiError(msg("Failed to load report counts."), r);
  return r.json();
}

export async function getOpenReportedCount(): Promise<number> {
  const r = await apiFetch(`${API_BASE_URL}/question-reports/open-count`);
  if (!r.ok) throw new ApiError(msg("Failed to load reported-question count."), r);
  const body = (await r.json()) as { count: number };
  return body.count;
}

export async function resolveQuestionReport(
  id: string,
  status: "RESOLVED" | "DISMISSED",
  resolutionNote?: string | null,
): Promise<QuestionReport> {
  const r = await apiFetch(`${API_BASE_URL}/question-reports/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, resolution_note: resolutionNote ?? null }),
  });
  if (!r.ok) throw new ApiError(msg("Failed to update report."), r);
  return r.json();
}

export async function getQuestionById(id: string): Promise<Question> {
  const r = await apiFetch(`${API_BASE_URL}/questions/${id}`);
  if (!r.ok) throw new ApiError(msg("Failed to load question."), r);
  return r.json();
}

// ── programmes ─────────────────────────────────────────────────────────────


export interface Programme {
  id: string;
  code: string;
  name: string;
  kind: string;
  state: string | null;
  cohort_label: string | null;
  status: "ACTIVE" | "ARCHIVED";
  created_by: string | null;
  created_at: string;
  /**
   * Whether the caller is on this programme's member list.
   *
   * Replaces `my_level`. Membership is a fact; what a member may DO is a
   * permission, and the two used to contradict each other on screen — the hub
   * badge read OWNER above a Settings tab that refused the same person, because
   * the badge came from programme_members.level and the gate came from PBAC.
   * Backend migration 119 retired the column.
   */
  is_member?: boolean;
}

export interface ProgrammeMemberViaSchool {
  school_id: string;
  name: string;
  /** IN_CHARGE = the school's own in-charge; MANAGER = someone above them. */
  cause: "IN_CHARGE" | "MANAGER";
}

export interface ProgrammeMember {
  user_id: string;
  name: string;
  /** Null on a derived row unless you administer this programme. */
  email: string | null;
  role: string;
  /** Null on a derived row — nobody added them, a school attachment did. */
  added_at: string | null;
  /**
   * MEMBER = seated in the programme, and the only kind that can be removed
   * here. SCHOOL = reached because a school they run was attached; grants no
   * authority whatsoever.
   */
  source: "MEMBER" | "SCHOOL";
  /** Populated on seated members too, where it answers "if I remove them, do
   *  they actually go away?" — when a school still justifies them, they do not. */
  via_schools: ProgrammeMemberViaSchool[];
}

export interface ProgrammeOverview {
  /**
   * Everyone the programme currently reaches, including — when the school arm
   * is on — students assigned elsewhere who attend a school it hosts.
   */
  reachable_students: number;
  /** Students whose profile says this programme. The only student measure that
   *  shares a denominator with `activity`, which is read from immutable stamps. */
  assigned_students: number;
  schools: number;
  batches: number;
  staff: number;
  content: { courses: number; assignments: number; resources: number; quizzes: number };
  /** Read from the immutable programme stamp on each fact, not from the
   *  student's current programme — so a transfer does not restate history. */
  activity: {
    attempts: number;
    avg_score: number | null;
    attendance_marks: number;
    tracker_records: number;
  };
  /** Doubts carrying this programme's stamp. Unstamped doubts belong to no
   *  programme and are deliberately absent from both counts.
   *
   *  Optional because an API instance from before this field existed can still
   *  serve a request during a rolling deploy — the type says what the consumer
   *  must actually handle, rather than what the current backend happens to send. */
  doubts?: { open: number; answered: number };
}

export type ProgrammeReachVia = "PROGRAMME" | "BATCH" | "SCHOOL";

export interface ProgrammeStudent {
  user_id: string;
  name: string;
  roll_number: string | null;
  school_id: string | null;
  school_name: string | null;
  status: string;
  /**
   * EVERY reason this programme reaches them, not just the strongest one — a
   * student can belong to the programme, sit in one of its batches AND attend a
   * school it hosts, and the tab exists to explain which.
   */
  via: ProgrammeReachVia[];
}

export interface ProgrammeStudentPage {
  rows: ProgrammeStudent[];
  /** Matching rows before the page limit — the roster is now server-filtered. */
  total: number;
}

export interface ProgrammeStudentQuery {
  q?: string;
  school_id?: string;
  via?: ProgrammeReachVia;
  limit?: number;
  offset?: number;
}

export interface ProgrammeSchool {
  school_id: string;
  name: string;
  district: string | null;
  state: string | null;
  /** Assigned in-charge and their zonal manager; null when unassigned. */
  fellow_name?: string | null;
  zm_name?: string | null;
}

async function programmeJson<T>(r: Response, fallback: string): Promise<T> {
  if (!r.ok) {
    const body = (await r.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(body?.message ?? fallback, r);
  }
  return (await r.json()) as T;
}

export async function getProgrammes(includeArchived = false): Promise<Programme[]> {
  const url = new URL(`${API_BASE_URL}/programmes`);
  if (includeArchived) url.searchParams.set("include_archived", "true");
  return programmeJson(await apiFetch(url.toString()), msg("Failed to load programmes."));
}

export async function getProgramme(id: string): Promise<Programme> {
  return programmeJson(await apiFetch(`${API_BASE_URL}/programmes/${id}`), msg("Failed to load programme."));
}

export async function createProgramme(payload: {
  code: string;
  name: string;
  kind: string;
  state?: string;
  cohort_label?: string;
}): Promise<Programme> {
  const r = await apiFetch(`${API_BASE_URL}/programmes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return programmeJson(r, msg("Failed to create programme."));
}

export async function updateProgramme(
  id: string,
  payload: { name?: string; state?: string; cohort_label?: string; status?: "ACTIVE" | "ARCHIVED" },
): Promise<Programme> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return programmeJson(r, msg("Failed to update programme."));
}

export async function getProgrammeMembers(id: string): Promise<ProgrammeMember[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/members`),
    msg("Failed to load members."),
  );
}

/** Counts for the hub's Analytics tab. */
export async function getProgrammeOverview(id: string): Promise<ProgrammeOverview> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/overview`),
    msg("Failed to load programme overview."),
  );
}

/**
 * The students this programme reaches.
 *
 * Reach is `users.programme_id` plus members of the programme's own batches —
 * never the schools it hosts. A school can host two cohorts, so a school-based
 * arm would return the other one's roster.
 */
export async function getProgrammeStudents(
  id: string,
  query: ProgrammeStudentQuery = {},
): Promise<ProgrammeStudentPage> {
  // Filtering and search moved to the server when the school arm made this
  // roster large enough that the browser could no longer hold all of it.
  const qs = new URLSearchParams();
  if (query.q?.trim()) qs.set("q", query.q.trim());
  if (query.school_id) qs.set("school_id", query.school_id);
  if (query.via) qs.set("via", query.via);
  if (query.limit !== undefined) qs.set("limit", String(query.limit));
  if (query.offset !== undefined) qs.set("offset", String(query.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/students${suffix}`),
    msg("Failed to load students."),
  );
}

/**
 * Staff this programme can still take on.
 *
 * Deliberately not `getUsers()`: that needs `user_management.view`, which only
 * SUPER_ADMIN holds, so the picker used to 403 for the PROGRAM_MANAGER who owns
 * the programme — the one person most likely to be staffing it. This endpoint
 * is gated on programme ownership instead.
 */
export async function getEligibleProgrammeMembers(
  id: string,
): Promise<Array<{ user_id: string; name: string; email: string | null; role: string }>> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/members/eligible`),
    msg("Failed to load staff."),
  );
}

export type EligibleProgrammeStudent = {
  user_id: string;
  name: string;
  roll_number: string | null;
  school_name: string | null;
  programme_type: string | null;
  /** Already reached through this programme's schools or batches. */
  reached: boolean;
};

export async function getEligibleProgrammeStudents(
  id: string,
  q?: string,
): Promise<{ rows: EligibleProgrammeStudent[]; total: number }> {
  const url = new URL(`${API_BASE_URL}/programmes/${id}/students/eligible`);
  if (q?.trim()) url.searchParams.set("q", q.trim());
  // Server-side search, so the picker asks for a page rather than the roster.
  url.searchParams.set("limit", "200");
  return programmeJson(await apiFetch(url.toString()), msg("Failed to load students."));
}

/** Assign students. Partial success is normal — `failed` names each refusal. */
export async function addProgrammeStudents(
  id: string,
  userIds: string[],
): Promise<{ assigned: number; failed: Array<{ user_id: string; name: string; reason: string }> }> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_ids: userIds }),
    }),
    msg("Failed to add students."),
  );
}

export async function addProgrammeMember(
  id: string,
  userId: string,
): Promise<{ added: true }> {
  // PUT, not POST: adding a member is idempotent on (programme, user). There is
  // no body — the level that used to be in it is gone.
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/members/${userId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return programmeJson(r, msg("Failed to add member."));
}

export async function removeProgrammeMember(id: string, userId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/members/${userId}`, {
    method: "DELETE",
  });
  await programmeJson(r, msg("Failed to remove member."));
}

export async function getProgrammeSchools(id: string): Promise<ProgrammeSchool[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/schools`),
    msg("Failed to load schools."),
  );
}

export async function attachProgrammeSchool(id: string, schoolId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/schools/${schoolId}`, { method: "PUT" });
  await programmeJson(r, msg("Failed to attach school."));
}

export async function detachProgrammeSchool(id: string, schoolId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/schools/${schoolId}`, {
    method: "DELETE",
  });
  await programmeJson(r, msg("Failed to detach school."));
}

// ── programme batches ───────────────────────────────────────────────────────
//
// Attaching a batch does not grant anyone anything — no resolver reads
// batches.programme_id for authority. It makes the batch a CONSUMER, which can
// revoke another programme's editors' rights on a course they own. Hence the
// impact preview.

export interface ProgrammeBatch {
  id: string;
  name: string;
  status: string | null;
  school_name: string | null;
  course_count: number;
}

export interface BatchImpact {
  id?: string;
  kind?: 'courses' | 'assignments' | 'resources';
  course_id: string;
  title: string;
  owner_programme: string;
}

export async function getProgrammeBatches(id: string): Promise<ProgrammeBatch[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/batches`),
    msg("Failed to load batches."),
  );
}

export async function getAssignableBatches(id: string): Promise<ProgrammeBatch[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/batches/assignable`),
    msg("Failed to load assignable batches."),
  );
}

export async function getBatchImpact(id: string, batchId: string): Promise<BatchImpact[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/batches/${batchId}/impact`),
    msg("Failed to check batch impact."),
  );
}

export async function attachProgrammeBatch(
  id: string,
  batchId: string,
): Promise<{ attached: boolean; revokes_edit_on: number }> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/batches/${batchId}`, { method: "PUT" });
  return programmeJson(r, msg("Failed to attach batch."));
}

export async function detachProgrammeBatch(id: string, batchId: string): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/batches/${batchId}`, { method: "DELETE" });
  await programmeJson(r, msg("Failed to remove batch."));
}

// ── programme content ───────────────────────────────────────────────────────
//
// Only courses and assignments. Migration 089 also put owner_programme_id on
// quizzes and bundles, but nothing reads it there, so offering to assign them
// would report a grant that does not exist.

export type ProgrammeContentKind = "courses" | "assignments" | "resources" | "quizzes";

export interface ProgrammeContentItem {
  kind: ProgrammeContentKind;
  id: string;
  title: string;
  created_by_name: string | null;
  /** False when a foreign programme also consumes it: owned, but not editable. */
  editable: boolean;
}

export async function getProgrammeContent(id: string): Promise<ProgrammeContentItem[]> {
  return programmeJson(
    await apiFetch(`${API_BASE_URL}/programmes/${id}/content`),
    msg("Failed to load programme content."),
  );
}

export async function getAssignableContent(
  id: string,
  kind: ProgrammeContentKind,
  q?: string,
): Promise<Array<{ id: string; title: string; suggested?: boolean; why?: string }>> {
  const url = new URL(`${API_BASE_URL}/programmes/${id}/content/assignable`);
  url.searchParams.set("kind", kind);
  if (q?.trim()) url.searchParams.set("q", q.trim());
  return programmeJson(await apiFetch(url.toString()), msg("Failed to load assignable content."));
}

export async function assignProgrammeContent(
  id: string,
  kind: ProgrammeContentKind,
  resourceId: string,
): Promise<{ assigned: boolean; editable: boolean }> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/content/${kind}/${resourceId}`, {
    method: "PUT",
  });
  return programmeJson(r, msg("Failed to assign content."));
}

export async function releaseProgrammeContent(
  id: string,
  kind: ProgrammeContentKind,
  resourceId: string,
): Promise<void> {
  const r = await apiFetch(`${API_BASE_URL}/programmes/${id}/content/${kind}/${resourceId}`, {
    method: "DELETE",
  });
  await programmeJson(r, msg("Failed to release content."));
}

/**
 * Duplicate a course: fresh draft owned by the caller AND the chosen programme,
 * curriculum copied, nothing student-facing. The release valve for
 * programme-owned courses. Omit `programmeId` for sole-programme inference;
 * explicit null requests a Global copy and requires an allowed Global destination.
 */
export async function duplicateCourse(id: string, programmeId?: string | null): Promise<Course> {
  const response = await apiFetch(`${API_BASE_URL}/courses/${id}/duplicate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ programme_id: programmeId }),
    cache: "no-store",
  });

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as { message?: string } | null;
    throw new ApiError(errorBody?.message ?? msg("Failed to duplicate course."), response);
  }

  return (await response.json()) as Course;
}

/**
 * Layer 4 of caching strategy v2 — query-key factory.
 *
 * Single source of truth for TanStack Query keys. Both useQuery hooks and
 * invalidateQueries calls construct keys here, so an invalidation can never
 * silently miss because of a typo'd key.
 *
 * All keys start with the 'og' prefix so `queryClient.invalidateQueries({
 * queryKey: qk.all })` clears everything app-owned in one call.
 */
export const qk = {
  all: ['og'] as const,

  courses: (params: Record<string, unknown>) => ['og', 'courses', params] as const,
  course: (id: string) => ['og', 'course', id] as const,
  courseOverview: (courseId: string, studentId: string) =>
    ['og', 'course', courseId, 'overview', studentId] as const,

  lesson: (lessonId: string) => ['og', 'lesson', lessonId] as const,

  user: (userId: string) => ['og', 'user', userId] as const,

  announcements: (role: string) => ['og', 'announcements', role] as const,
  announcementUnreadCount: () => ['og', 'announcements', 'unread-count'] as const,

  notifications: () => ['og', 'notifications'] as const,
  unreadCount: () => ['og', 'notifications', 'unread'] as const,

  studentCourses: (studentId: string) =>
    ['og', 'student', studentId, 'courses'] as const,

  managers: (role: string) => ['og', 'managers', role] as const,
  assessmentsOverview: (params: Record<string, unknown>) =>
    ['og', 'assessments', 'overview', params] as const,
  reportHistory: (studentId: string) =>
    ['og', 'report', studentId, 'history'] as const,
  staffDoubts: (filters: Record<string, unknown>) =>
    ['og', 'doubts', 'staff', filters] as const,

  managerAnalytics: (courseId: string) =>
    ['og', 'analytics', 'manager', courseId] as const,
  analyticsSchools: () => ['og', 'analytics', 'schools'] as const,
  analyticsStudents: (filters: Record<string, unknown>) =>
    ['og', 'analytics', 'students', filters] as const,
  studentProfile: (studentId: string) =>
    ['og', 'student', studentId, 'profile'] as const,
  staffProfile: (userId: string) =>
    ['og', 'user', userId, 'profile'] as const,
  studentsDirectory: (params: Record<string, unknown>) =>
    ['og', 'students', 'directory', params] as const,
  studentFacets: () => ['og', 'students', 'facets'] as const,
  topicStrength: (studentId: string) =>
    ['og', 'student', studentId, 'topics'] as const,
  quizAttempts: (quizId: string, studentId?: string) =>
    ['og', 'quiz', quizId, 'attempts', studentId ?? 'self'] as const,
  myQuizAttempts: (studentId?: string) =>
    ['og', 'quiz-attempts', 'mine', studentId ?? 'self'] as const,
  allQuizAttempts: (quizId: string) =>
    ['og', 'quiz', quizId, 'all-attempts'] as const,
  availableQuizzes: () => ['og', 'quizzes', 'available'] as const,
  bundles: (studentId?: string) => ['og', 'bundles', studentId ?? 'all'] as const,
  batches: (status?: string) => ['og', 'batches', status ?? 'ACTIVE'] as const,
  batch: (id: string) => ['og', 'batches', 'detail', id] as const,
  /**
   * `filters` keeps a filtered staff list from colliding with the bare list the
   * School confirmations tab and the class edit page still fetch.
   */
  liveClasses: (filters?: Record<string, unknown>) =>
    ['og', 'live-classes', filters ?? {}] as const,
  nextLiveClass: (studentId: string) =>
    ['og', 'live-classes', 'next', studentId] as const,
  liveClassRoster: (id: string) =>
    ['og', 'live-classes', id, 'roster'] as const,
  liveClassAudiencePreview: (target: Record<string, unknown>) =>
    ['og', 'live-classes', 'audience-preview', target] as const,
  assignments: () => ['og', 'assignments'] as const,
  submissionQueue: (filters: Record<string, unknown>) =>
    ['og', 'assignments', 'submission-queue', filters] as const,
  resources: (programmeType?: string) =>
    ['og', 'resources', programmeType ?? 'all'] as const,
  calendar: (from?: string, to?: string) =>
    ['og', 'calendar', from ?? '', to ?? ''] as const,
  studentEnrolments: (studentId: string) =>
    ['og', 'student', studentId, 'enrolments'] as const,

  attendanceLinks: (classId: string) =>
    ['og', 'attendance', 'links', classId] as const,
  attendanceRegister: (id: string) =>
    ['og', 'attendance', 'register', id] as const,
  /** The canonical report. Under 'attendance' so any write busts it. */
  attendanceRecords: (filters: Record<string, unknown>) =>
    ['og', 'attendance', 'records', filters] as const,
  attendanceStudentRecords: (studentId: string, filters: Record<string, unknown>) =>
    ['og', 'attendance', 'records', 'student', studentId, filters] as const,
  attendanceMe: () => ['og', 'attendance', 'me'] as const,
  attendanceSheet: (schoolId: string, month: string) =>
    ['og', 'attendance', 'sheet', schoolId, month] as const,
  attendanceSchoolRegister: (schoolId: string, month: string) =>
    ['og', 'attendance', 'school-register', schoolId, month] as const,
  // Under the 'attendance' prefix on purpose: committing a register must refresh
  // the dashboard gap widget, and invalidation busts that whole family.
  attendanceGaps: () => ['og', 'attendance', 'gaps'] as const,

  dashboard: (role: string, tab: 'overview' | 'activity') =>
    ['og', 'dashboard', role, tab] as const,
  dashboardWidget: (role: string, tab: 'overview' | 'activity', widgetId: string) =>
    ['og', 'dashboard', role, tab, widgetId] as const,
  /** Open-report count behind the dashboard "Reported Questions" card. */
  openReportedCount: () => ['og', 'dashboard', 'reported-count'] as const,
  /** Per-bank-question open-report counts behind the Test Bank badges + filter. */
  questionReportCounts: () => ['og', 'question-reports', 'counts'] as const,

  trackerTemplates: (status?: string) => ['og', 'tracker', 'templates', 'list', status ?? 'default'] as const,
  trackerTemplate: (id: string) => ['og', 'tracker', 'templates', id] as const,
  trackerGrid: (templateId: string, fellowId = '', optsKey = '') => ['og', 'tracker', 'grid', templateId, fellowId, optsKey] as const,
  trackerSummary: (templateId: string) => ['og', 'tracker', 'summary', templateId] as const,
  trackerBlockersMine: () => ['og', 'tracker', 'blockers', 'mine'] as const,
  trackerBlockersQueue: () => ['og', 'tracker', 'blockers', 'queue'] as const,
  trackerAssignable: (targetType: string) => ['og', 'tracker', 'assignable', targetType] as const,
  trackerMyProgrammes: () => ['og', 'tracker', 'my-programmes'] as const,
  partnerTasks: (q: string) => ['og', 'tracker', 'partner', 'tasks', q] as const,
  partnerFacets: () => ['og', 'tracker', 'partner', 'facets'] as const,
  partnerBreakdown: (id: string, q: string) => ['og', 'tracker', 'partner', 'breakdown', id, q] as const,
  partnerRecords: (id: string, q: string) => ['og', 'tracker', 'partner', 'records', id, q] as const,
  partnerProofs: (id: string) => ['og', 'tracker', 'partner', 'proofs', id] as const,
  trackerMyTasks: () => ['og', 'tracker', 'my-tasks'] as const,
  trackerRecordHistory: (recordId: string) => ['og', 'tracker', 'history', 'record', recordId] as const,
  trackerProofs: (recordId: string) => ['og', 'tracker', 'proofs', recordId] as const,
  /** Shared school-visit verifications for a task's period (not per record). */
  trackerGeo: (templateId: string, periodKey: string) =>
    ['og', 'tracker', 'geo', templateId, periodKey] as const,
  /** The shared verification a single row consumes, for its History drawer. */
  trackerExtensions: (recordId: string) => ['og', 'tracker', 'extensions', recordId] as const,
  trackerRecordGeo: (recordId: string) => ['og', 'tracker', 'geo-record', recordId] as const,
  /** Every tracker row recorded about one student, for their profile page. */
  trackerStudentTasks: (studentId: string) => ['og', 'tracker', 'student-tasks', studentId] as const,
  /** One page of a recurring task's earlier periods; cursor is part of the key.
   *  `scope` separates the tracker route from the student-profile route — same
   *  payload, but different authorisation, so they must not share a cache entry. */
  trackerPeriods: (recordId: string, before: string, scope = 'record') =>
    ['og', 'tracker', 'periods', scope, recordId, before] as const,
  trackerTemplateHistory: (templateId: string) => ['og', 'tracker', 'history', 'template', templateId] as const,
  trackerBlockerThread: (blockerId: string) => ['og', 'tracker', 'blocker-thread', blockerId] as const,
  trackerOverview: () => ['og', 'tracker', 'overview'] as const,
  trackerFellows: () => ['og', 'tracker', 'fellows'] as const,
  trackerFellowTasks: (fellowId: string) => ['og', 'tracker', 'fellow-tasks', fellowId] as const,
  trackerAllTasks: (f: Record<string, unknown>) => ['og', 'tracker', 'all-tasks', f] as const,
  trackerTaskSummary: (f: Record<string, unknown>) => ['og', 'tracker', 'task-summary', f] as const,
  trackerTaskBreakdown: (
    templateId: string, level: string, parentId: string, q: string, status: string, page: number,
  ) => ['og', 'tracker', 'task-breakdown', templateId, level, parentId, q, status, page] as const,
  trackerFacets: () => ['og', 'tracker', 'facets'] as const,
  trackerZms: () => ['og', 'tracker', 'zms'] as const,
  trackerTeam: (managerId: string, optsKey = '') => ['og', 'tracker', 'team', managerId, optsKey] as const,
  trackerZmFellows: (zmId: string) => ['og', 'tracker', 'zm-fellows', zmId] as const,
  trackerFellowSchools: (fellowId: string) => ['og', 'tracker', 'fellow-schools', fellowId] as const,
  trackerSchoolStudents: (schoolId: string) => ['og', 'tracker', 'school-students', schoolId] as const,
  trackerPms: () => ['og', 'tracker', 'pms'] as const,
  trackerPmZms: (pmId: string) => ['og', 'tracker', 'pm-zms', pmId] as const,
  trackerStudentFields: (status?: string) => ['og', 'tracker', 'student-fields', status ?? 'all'] as const,
  trackerStudentDetails: (studentId: string) => ['og', 'tracker', 'student-details', studentId] as const,
  trackerProfilePaths: (target: string) => ['og', 'tracker', 'profile-paths', target] as const,

  programmes: (includeArchived: boolean) => ['og', 'programmes', { includeArchived }] as const,
  programme: (id: string) => ['og', 'programme', id] as const,
  programmeMembers: (id: string) => ['og', 'programme', id, 'members'] as const,
  programmeEligibleMembers: (id: string) => ['og', 'programme', id, 'eligible-members'] as const,
  programmeOverview: (id: string) => ['og', 'programme', id, 'overview'] as const,
  programmeStudents: (id: string) => ['og', 'programme', id, 'students'] as const,
  programmeEligibleStudents: (id: string, q: string) => ['og', 'programme', id, 'eligible-students', q] as const,
  programmeSchools: (id: string) => ['og', 'programme', id, 'schools'] as const,
  programmeContent: (id: string) => ['og', 'programme', id, 'content'] as const,
  programmeBatches: (id: string) => ['og', 'programme', id, 'batches'] as const,
  programmeAssignableBatches: (id: string) => ['og', 'programme', id, 'assignable-batches'] as const,
  programmeAssignable: (id: string, kind: string, q: string) =>
    ['og', 'programme', id, 'assignable', kind, q] as const,
};

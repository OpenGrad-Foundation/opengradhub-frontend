"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { useCurrentUser } from "@/hooks/use-current-user";
import {
  getUsersPage,
  createUser,
  bulkDeleteUsers,
  bulkUploadUsers,
  getUserTemplateUrl,
  getCourses,
  assignCourse,
  getStudentEnrolments,
  getBundles,
  enrolStudentInBundle,
  getStudentsForBulk,
  bulkEnrol,
  fetchSchools,
  getManagers,
  getBatches,
  addBatchMembers,
  type Batch,
  type SafeUser,
  type Course,
  type Bundle,
  type StudentForBulk,
  type SchoolOption,
  type ManagerOption,
} from "@/lib/api";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { usePermissions } from "@/hooks/use-permission";
import { RoleBadge } from "./_components/role-badge";
import { StudentCreationDestination, type StudentDestination } from "@/components/student-creation-destination";
import { PERM } from "@/lib/permissions";
import { UserDetailPanel } from "@/app/dashboard/_components/UserDetailPanel";
import { SchoolSearchPicker } from "@/components/SchoolSearchPicker";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { STATES, districtDisabled, resolveState, resolveDistrict } from "@/lib/geo";
import { StateDistrictPicker } from "@/app/dashboard/_components/StateDistrictPicker";
import { PROGRAMME_KINDS } from "@/lib/programme-kinds";
import { IN_CHARGE, roleLabel, ZONE } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import { msg } from "@/lib/i18n/core";

const ALL_ROLES: { code: string; label: string }[] = [
  { code: "SUPER_ADMIN", label: msg("Super Admin") },
  { code: "PROGRAM_MANAGER", label: msg("Program Manager") },
  { code: "ZONAL_MANAGER", label: msg("Zonal Manager") },
  { code: "FELLOW", label: IN_CHARGE },
  { code: "STUDENT", label: msg("Student") },
  { code: "GOVERNMENT", label: msg("Government") },
  { code: "FUNDING_PARTNER", label: msg("Funding Partner") },
];

const PAGE_SIZE = 50;
/** Rows the bulk-upload editor accepts in one file. */
const CSV_ROW_CAP = 500;

export default function UserManagementPage() {
  const t = useT();
  const { data, isLoading: userLoading } = useCurrentUser();
  const { has } = usePermissions();
  const router = useRouter();
  const canCreate = has(PERM.user_management.create);
  const canDelete = has(PERM.user_management.delete);
  const invalidate = useInvalidate();

  const [users, setUsers] = useState<SafeUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const latestRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAddUser, setShowAddUser] = useState(false);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [assignStudent, setAssignStudent] = useState<SafeUser | null>(null);
  const [assignBundleStudent, setAssignBundleStudent] = useState<SafeUser | null>(null);
  const [assignBatchStudent, setAssignBatchStudent] = useState<SafeUser | null>(null);
  const [selectedUser, setSelectedUser] = useState<SafeUser | null>(null);
  const currentUserId = data?.user?.id ?? "";
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [bulkDeleteLoading, setBulkDeleteLoading] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  // Search waits for a typing pause so each keystroke is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // A new filter starts from page one; an old page number may not exist any more.
  useEffect(() => { setPage(0); }, [debouncedSearch, roleFilter, statusFilter]);

  // Clear selection whenever the visible set changes, so a delete never hits
  // rows the admin can no longer see.
  useEffect(() => { setSelectedIds(new Set()); }, [debouncedSearch, roleFilter, statusFilter, page]);

  const fetchUsers = useCallback(async () => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError(null);
    try {
      const result = await getUsersPage({
        search: debouncedSearch,
        role: roleFilter,
        status: statusFilter,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      // A slower, older response must not overwrite a newer filter's results.
      if (requestId !== latestRequest.current) return;
      // Deleting the last rows of the last page leaves it empty: step back.
      if (result.items.length === 0 && result.total > 0 && page > 0) {
        setPage(Math.ceil(result.total / PAGE_SIZE) - 1);
        return;
      }
      setUsers(result.items);
      setTotal(result.total);
      setLoaded(true);
    } catch (err) {
      if (requestId !== latestRequest.current) return;
      setError(err instanceof Error ? err.message : msg("Failed to load users."));
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [debouncedSearch, roleFilter, statusFilter, page]);

  useEffect(() => {
    if (!userLoading) void fetchUsers();
  }, [userLoading, fetchUsers]);

  const hasFilters = Boolean(debouncedSearch || roleFilter || statusFilter);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (userLoading) return <LoadingState />;

  return (
    <div>
      {/* ── Header ────────────────────────────────────────── */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-7">
        <div>
          <h1 style={{ ...titleStyle, fontSize: "28px", margin: 0 }}>{t("User Management")}</h1>
          <p style={{ ...subtitleStyle, marginTop: "4px" }}>
            {hasFilters
              ? t.n(total, "{count} user match", "{count} users match")
              : t.n(total, "{count} user registered", "{count} users registered")}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 w-full sm:w-auto">
          {canCreate && (
            <>
              <button
                id="add-user-btn"
                className="w-full sm:w-auto"
                style={primaryButton}
                onClick={() => { setShowAddUser(true); setShowBulkUpload(false); setShowBulkAssign(false); }}
                onMouseEnter={hoverIn} onMouseLeave={hoverOut}
              >
                {t("+ Add User")}
              </button>
              <button
                id="bulk-upload-btn"
                className="w-full sm:w-auto"
                style={{ ...primaryButton, background: "linear-gradient(135deg, #006d6c 0%, #034852 100%)" }}
                onClick={() => { setShowBulkUpload(true); setShowAddUser(false); setShowBulkAssign(false); }}
                onMouseEnter={hoverIn} onMouseLeave={hoverOut}
              >
                {t("↑ Bulk Upload")}
              </button>
              <button
                id="bulk-assign-btn"
                className="w-full sm:w-auto"
                style={{ ...primaryButton, background: "linear-gradient(135deg, #209379 0%, #034852 100%)" }}
                onClick={() => { setShowBulkAssign(true); setShowAddUser(false); setShowBulkUpload(false); }}
                onMouseEnter={hoverIn} onMouseLeave={hoverOut}
              >
                {t("⚡ Bulk Assign")}
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── Add User Modal ────────────────────────────────── */}
      {showAddUser && (
        <AddUserForm onClose={() => setShowAddUser(false)} onCreated={() => { setShowAddUser(false); void fetchUsers(); }} />
      )}

      {/* ── Bulk Upload Modal ─────────────────────────────── */}
      {showBulkUpload && (
        <BulkUploadPanel onClose={() => setShowBulkUpload(false)} onDone={() => { void fetchUsers(); }} />
      )}

      {/* ── Bulk Assign Panel ──────────────────────────────── */}
      {showBulkAssign && (
        <BulkAssignPanel
          onClose={() => setShowBulkAssign(false)}
        />
      )}

      {/* ── Assign Course Modal ───────────────────────────── */}
      {assignStudent && (
        <AssignCourseModal
          student={assignStudent}
          assignedBy={currentUserId}
          onClose={() => setAssignStudent(null)}
        />
      )}

      {/* ── Assign Bundle Modal ───────────────────────────── */}
      {assignBundleStudent && (
        <AssignBundleModal
          student={assignBundleStudent}
          onClose={() => setAssignBundleStudent(null)}
        />
      )}

      {/* ── Assign Batch Modal ────────────────────────────── */}
      {assignBatchStudent && (
        <AssignBatchModal
          student={assignBatchStudent}
          onClose={() => setAssignBatchStudent(null)}
        />
      )}

      {/* ── User Detail Panel ─────────────────────────────── */}
      {selectedUser && (
        <UserDetailPanel
          user={selectedUser}
          callerId={currentUserId}
          onClose={() => setSelectedUser(null)}
          onUpdated={(updated) => {
            setSelectedUser(updated);
            setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
          }}
          onDeleted={() => {
            setSelectedUser(null);
            void fetchUsers();
          }}
          onAssignCourse={(u) => setAssignStudent(u)}
          onAssignBundle={(u) => setAssignBundleStudent(u)}
          onAssignBatch={(u) => setAssignBatchStudent(u)}
        />
      )}

      {/* ── Bulk Action Bar ───────────────────────────────── */}
      {canDelete && selectedIds.size > 0 && (
        <div style={{
          display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap",
          padding: "10px 16px", marginBottom: "12px", borderRadius: "12px",
          background: "rgba(229,62,62,0.06)", border: "1px solid rgba(229,62,62,0.18)",
        }}>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "#c53030", flex: 1 }}>
            {t.n(selectedIds.size, "{count} user selected", "{count} users selected")}
          </span>
          <button
            onClick={() => { setBulkDeleteError(null); setShowBulkDeleteConfirm(true); }}
            style={{
              padding: "6px 16px", background: "none", border: "1px solid rgba(229,62,62,0.4)",
              borderRadius: "8px", color: "#c53030", fontWeight: 600, fontSize: "13px", cursor: "pointer",
            }}
          >
            {t("Delete Selected")}
          </button>
          <button
            onClick={() => setSelectedIds(new Set())}
            style={{
              padding: "6px 14px", background: "none", border: "1px solid rgba(3,72,82,0.18)",
              borderRadius: "8px", color: "#034852", fontSize: "12px", cursor: "pointer",
            }}
          >
            {t("Clear")}
          </button>
        </div>
      )}

      {/* ── Bulk Delete Confirmation Modal ────────────────── */}
      {showBulkDeleteConfirm && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 50,
          background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <div style={{
            background: "#fff", borderRadius: "16px", padding: "28px 32px", maxWidth: "440px",
            width: "90%", boxShadow: "0 20px 60px rgba(0,0,0,0.18)",
          }}>
            <h3 style={{ margin: "0 0 8px", fontSize: "17px", fontWeight: 700, color: "#034852" }}>
              {t.n(selectedIds.size, "Delete {count} user permanently?", "Delete {count} users permanently?")}
            </h3>
            <p style={{ margin: "0 0 16px", fontSize: "13px", color: "rgba(3,72,82,0.7)", lineHeight: 1.5 }}>
              {t.rich("This will permanently delete the selected accounts and all associated data (enrolments, submissions, etc.). This action {emphasis}.", { emphasis: <strong>{t("cannot be undone")}</strong> })}
            </p>
            {(() => {
              const names = [...selectedIds]
                .map((id) => users.find((u) => u.id === id)?.name ?? id)
                .slice(0, 5);
              const extra = selectedIds.size - names.length;
              return (
                <ul style={{ margin: "0 0 20px", padding: "0 0 0 18px", fontSize: "12px", color: "#c53030" }}>
                  {names.map((n) => <li key={n}>{n}</li>)}
                  {extra > 0 && <li>{t("+{count} more", { count: extra })}</li>}
                </ul>
              );
            })()}
            {bulkDeleteError && (
              <p style={{ margin: "0 0 14px", fontSize: "12px", color: "#c53030", background: "rgba(229,62,62,0.06)", padding: "8px 12px", borderRadius: "8px" }}>
                {t(bulkDeleteError)}
              </p>
            )}
            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button
                disabled={bulkDeleteLoading}
                onClick={() => { setShowBulkDeleteConfirm(false); setBulkDeleteError(null); }}
                style={{
                  padding: "8px 18px", background: "none", border: "1px solid rgba(3,72,82,0.2)",
                  borderRadius: "8px", color: "#034852", fontSize: "13px", cursor: "pointer",
                }}
              >
                {t("Cancel")}
              </button>
              <button
                disabled={bulkDeleteLoading}
                onClick={async () => {
                  setBulkDeleteLoading(true);
                  setBulkDeleteError(null);
                  try {
                    const result = await bulkDeleteUsers([...selectedIds]);
                    if (result.failed.length > 0) {
                      const reasons = result.failed.map((f) => {
                        const name = users.find((u) => u.id === f.id)?.name ?? f.id;
                        return `${name}: ${f.reason}`;
                      }).join("; ");
                      setBulkDeleteError(t("Some users could not be deleted — {reasons}", { reasons }));
                    } else {
                      setShowBulkDeleteConfirm(false);
                    }
                    // Keep only the failures selected, so the still-open dialog
                    // names them and a retry targets exactly those.
                    setSelectedIds(new Set(result.failed.map((f) => f.id)));
                    void fetchUsers();
                    // fetchUsers() only refreshes this page's list; invalidate so
                    // deleted users also drop from other cached views (managers
                    // list, dashboards, analytics).
                    invalidate('users');
                  } catch (err) {
                    setBulkDeleteError(err instanceof Error ? err.message : msg("Failed to delete users."));
                  } finally {
                    setBulkDeleteLoading(false);
                  }
                }}
                style={{
                  padding: "8px 18px",
                  background: bulkDeleteLoading ? "rgba(229,62,62,0.4)" : "#c53030",
                  border: "none", borderRadius: "8px", color: "#fff",
                  fontWeight: 700, fontSize: "13px", cursor: bulkDeleteLoading ? "not-allowed" : "pointer",
                }}
              >
                {bulkDeleteLoading ? t("Deleting…") : t("Yes, Delete Permanently")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Users Table ───────────────────────────────────── */}
      {/* Only the first load blanks the page; later fetches keep the filters
          mounted and the current rows on screen until the next page arrives. */}
      {!loaded && loading ? (
        <LoadingState />
      ) : !loaded && error ? (
        <div style={glassCard}>
          <p style={{ ...titleStyle, color: "#e53e3e" }}>{t(error)}</p>
          <button type="button" onClick={() => void fetchUsers()} style={{ ...inputStyle, width: "auto", cursor: "pointer" }}>
            {t("Retry")}
          </button>
        </div>
      ) : (
        <div style={{ ...glassCard, padding: 0, overflow: "hidden", opacity: loading ? 0.6 : 1, transition: "opacity 150ms" }}>
          <div style={{ padding: "16px", borderBottom: "1px solid rgba(3,72,82,0.08)", display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <input
              type="text"
              placeholder={t("Search users by name, email, role, or programme...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ ...inputStyle, marginBottom: 0, flex: 1, minWidth: "200px" }}
            />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              style={{ ...inputStyle, marginBottom: 0, width: "auto", minWidth: "160px" }}
            >
              <option value="">{t("All Roles")}</option>
              {ALL_ROLES.map((r) => (
                <option key={r.code} value={r.code}>{t(r.label)}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label={t("Filter by status")}
              style={{ ...inputStyle, marginBottom: 0, width: "auto", minWidth: "140px" }}
            >
              <option value="">{t("All Statuses")}</option>
              <option value="ACTIVE">{t("Active")}</option>
              <option value="INACTIVE">{t("Archived")}</option>
            </select>
          </div>
          {loaded && error && (
            <p role="alert" style={{ margin: 0, padding: "10px 16px", fontSize: "13px", color: "#c53030", background: "rgba(229,62,62,0.06)" }}>
              {t(error)}{" "}
              <button type="button" onClick={() => void fetchUsers()} style={{ background: "none", border: "none", color: "#034852", fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}>
                {t("Retry")}
              </button>
            </p>
          )}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-body)", fontSize: "13px" }}>
              <thead>
                <tr style={{ borderBottom: "2px solid rgba(3,72,82,0.08)" }}>
                  {canDelete && (
                    <th style={{ ...thStyle, width: "40px", paddingRight: 0 }}>
                      <input
                        type="checkbox"
                        aria-label={t("Select all users on this page")}
                        checked={users.length > 0 && users.every((u) => selectedIds.has(u.id))}
                        ref={(el) => {
                          if (el) el.indeterminate = selectedIds.size > 0 && !users.every((u) => selectedIds.has(u.id));
                        }}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIds(new Set(users.map((u) => u.id)));
                          } else {
                            setSelectedIds(new Set());
                          }
                        }}
                        style={{ cursor: "pointer", width: "15px", height: "15px", accentColor: "#034852" }}
                      />
                    </th>
                  )}
                  {["Name", "Email", "Role", "Programme", "Status", "Created", ""].map((h) => (
                    <th key={h} style={thStyle}>{t(h)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={canDelete ? 8 : 7} style={{ padding: "24px", textAlign: "center", color: "rgba(3,72,82,0.6)", fontSize: "13px" }}>
                      {hasFilters ? t("No users match your filters.") : t("No users yet.")}
                    </td>
                  </tr>
                ) : users.map((u) => {
                  const isSelected = selectedUser?.id === u.id;
                  const isChecked = selectedIds.has(u.id);
                  return (
                    <tr
                      key={u.id}
                      // Row = open the person's page; the "Manage →" cell keeps the drawer.
                      onClick={() => router.push(u.role === "STUDENT" ? `/dashboard/students/${u.id}` : `/dashboard/user-management/${u.id}`)}
                      style={{
                        borderBottom: "1px solid rgba(3,72,82,0.05)",
                        cursor: "pointer",
                        background: isChecked
                          ? "rgba(229,62,62,0.04)"
                          : isSelected
                          ? "rgba(10,190,98,0.05)"
                          : "transparent",
                        transition: "background 150ms",
                      }}
                      onMouseEnter={(e) => {
                        if (!isSelected && !isChecked)
                          (e.currentTarget as HTMLTableRowElement).style.background = "rgba(0,0,0,0.02)";
                      }}
                      onMouseLeave={(e) => {
                        (e.currentTarget as HTMLTableRowElement).style.background = isChecked
                          ? "rgba(229,62,62,0.04)"
                          : isSelected
                          ? "rgba(10,190,98,0.05)"
                          : "transparent";
                      }}
                    >
                      {canDelete && (
                        <td style={{ ...tdStyle, paddingRight: 0, width: "40px" }}>
                          <input
                            type="checkbox"
                            aria-label={t("Select {name}", { name: u.name })}
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(u.id);
                                else next.delete(u.id);
                                return next;
                              });
                            }}
                            style={{ cursor: "pointer", width: "15px", height: "15px", accentColor: "#034852" }}
                          />
                        </td>
                      )}
                      <td style={tdStyle}><strong style={{ color: "#034852" }}>{u.name}</strong></td>
                      <td style={tdStyle}>{u.email ?? "—"}</td>
                      <td style={tdStyle}><RoleBadge role={u.role} /></td>
                      <td style={tdStyle}>{u.programme_type ?? "—"}</td>
                      <td style={tdStyle}><StatusBadge status={u.status} /></td>
                      <td style={tdStyle}>{new Date(u.created_at).toLocaleDateString(t.dateLocale(undefined))}</td>
                      <td style={{ ...tdStyle, textAlign: "right" }}>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setSelectedUser(u); }}
                          style={{
                            fontSize: "11px", fontWeight: 600, color: "#209379", background: "none", border: "none",
                            cursor: "pointer", padding: "4px 6px", opacity: isSelected ? 1 : 0.7,
                          }}
                        >
                          {isSelected ? t("Open ›") : t("Manage →")}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {total > 0 && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap",
              padding: "12px 16px", borderTop: "1px solid rgba(3,72,82,0.08)", fontSize: "13px", color: "rgba(3,72,82,0.7)",
            }}>
              <span>
                {t("Showing {from}–{to} of {total}", { from: page * PAGE_SIZE + 1, to: page * PAGE_SIZE + users.length, total })}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button
                  type="button"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  style={{ ...inputStyle, marginBottom: 0, width: "auto", cursor: page === 0 ? "not-allowed" : "pointer" }}
                >
                  {t("‹ Previous")}
                </button>
                <span>{t("Page {page} of {pages}", { page: page + 1, pages: pageCount })}</span>
                <button
                  type="button"
                  disabled={page + 1 >= pageCount || loading}
                  onClick={() => setPage((p) => p + 1)}
                  style={{ ...inputStyle, marginBottom: 0, width: "auto", cursor: page + 1 >= pageCount ? "not-allowed" : "pointer" }}
                >
                  {t("Next ›")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Add User Form ──────────────────────────────────────────────

function AddUserForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const t = useT();
  const invalidate = useInvalidate();
  const isMobile = useIsMobile(640);
  const [destination, setDestination] = useState<StudentDestination>({});
  const [role, setRole] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [programme, setProgramme] = useState("");
  const [schoolId, setSchoolId] = useState("");
  const [state, setState] = useState("");
  const [schoolCode, setSchoolCode] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [district, setDistrict] = useState("");
  const [passwordMode, setPasswordMode] = useState<"auto" | "manual">("auto");
  const [manualPassword, setManualPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdUser, setCreatedUser] = useState<SafeUser | null>(null);
  const [schools, setSchools] = useState<SchoolOption[]>([]);
  const [schoolsError, setSchoolsError] = useState<string | null>(null);
  const [managerOptions, setManagerOptions] = useState<ManagerOption[]>([]);
  const [managerId, setManagerId] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    fetchSchools()
      .then((list) => {
        if (!cancelled) setSchools(list);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSchoolsError(err instanceof Error ? err.message : msg("Failed to load schools."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setManagerId('');
    if (role === 'ZONAL_MANAGER') {
      getManagers('PROGRAM_MANAGER').then((opts) => { if (!cancelled) setManagerOptions(opts); });
    } else if (role === 'FELLOW') {
      getManagers('ZONAL_MANAGER').then((opts) => { if (!cancelled) setManagerOptions(opts); });
    } else {
      setManagerOptions([]);
    }
    return () => { cancelled = true; };
  }, [role]);

  const isStudent = role === "STUDENT";
  const isFellow = role === "FELLOW";
  const isPM = role === "PROGRAM_MANAGER";
  const isZM = role === "ZONAL_MANAGER";
  const roleSelected = role !== "";

  // Mirrors the server rule exactly (users.service.ts `isUgStudent`): email is
  // optional ONLY for a UG student, who signs in by roll number and date of
  // birth instead. Everyone else must have one.
  //
  // The old form of this — `!(isStudent || isFellow) || programme === "PG"` —
  // was written when the domain was two values and read as "not PG means UG".
  // With a third kind that inverts: a CAT student looked email-optional here
  // while the server demanded one, and the bulk-import grid (which checks
  // `programme === "UG"` directly) already disagreed with this form.
  const emailRequired = !(isStudent && programme === "UG");

  // State → District → School cascade, driven by the schools list itself.
  const normState = (s: string | null | undefined) =>
    (s ?? "").trim().toUpperCase().replace(/\s+/g, "_");
  const districtOptions = useMemo(() => {
    if (!state) return [] as string[];
    const set = new Set<string>();
    for (const s of schools) {
      if (normState(s.state) === state && s.district) set.add(s.district);
    }
    return Array.from(set).sort();
  }, [schools, state]);
  function handleStateChange(value: string) {
    setState(value);
    setDistrict("");
    setSchoolId("");
  }
  function handleDistrictChange(value: string) {
    setDistrict(value);
    setSchoolId("");
  }

  const pwRules = {
    length:    manualPassword.trim().length >= 8,
    uppercase: /[A-Z]/.test(manualPassword),
    lowercase: /[a-z]/.test(manualPassword),
    number:    /[0-9]/.test(manualPassword),
  };
  const isManualPasswordValid = passwordMode === "manual"
    ? Object.values(pwRules).every(Boolean)
    : true;
  const showPwRules = passwordMode === "manual" && manualPassword.length > 0;

  function handleRoleChange(newRole: string) {
    setRole(newRole);
    setDestination({});
    setProgramme("");
    setSchoolId("");
    setState("");
    setSchoolCode("");
    setRollNumber("");
    setDistrict("");
    setManagerId("");
    setPasswordMode("auto");
    setManualPassword("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload: Parameters<typeof createUser>[0] = {
        name: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        role,
        password: passwordMode === "manual" && manualPassword.trim() ? manualPassword.trim() : undefined,
        manager_id: (isZM || isFellow) ? (managerId || null) : null,
      };
      if (isStudent) {
        Object.assign(payload, destination);
        if (programme) payload.programme_type = programme;
        if (state) payload.state = state;
        if (district.trim()) payload.district = district.trim();
        if (schoolId.trim()) payload.school_id = schoolId.trim();
        if (schoolCode.trim()) payload.school_code = schoolCode.trim();
        if (rollNumber.trim()) payload.roll_number = rollNumber.trim();
      } else if (isFellow) {
        if (programme) payload.programme_type = programme;
        if (state) payload.state = state;
        if (district.trim()) payload.district = district.trim();
        if (schoolId.trim()) payload.school_id = schoolId.trim();
      } else if (isPM || isZM) {
        if (state) payload.state = state;
      }
      const user = await createUser(payload);
      invalidate('users');
      if (user.tempPassword) {
        setCreatedUser(user);
      } else {
        onCreated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Failed to create user."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ ...glassCard, padding: isMobile ? "20px" : 32, textAlign: "left", marginBottom: "24px", animation: "floatIn 0.4s cubic-bezier(0.16,1,0.3,1) forwards", opacity: 0, transform: "translateY(12px)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <p style={labelStyle}>{t("Add New User")}</p>
        <button onClick={onClose} style={closeBtnStyle}>✕</button>
      </div>

      {createdUser ? (
        <CredentialsDisplay user={createdUser} onDone={onCreated} />
      ) : (
        <form onSubmit={handleSubmit}>
          <div style={{ display: "grid", gap: "14px" }}>

            {/* Step 1 — Role selector (always visible) */}
            <Field label={t("Role *")} id="user-role">
              <select
                id="user-role"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value)}
                required
                style={inputStyle}
              >
                <option value="">{t("Select a role…")}</option>
                {ALL_ROLES.map((r) => <option key={r.code} value={r.code}>{t(r.label)}</option>)}
              </select>
            </Field>

            {/* Step 2 — Fields rendered only after a role is chosen */}
            {roleSelected && (
              <>
                {/* Common fields for every role */}
                <Row>
                  <Field label={t("Full Name *")} id="user-name">
                    <input id="user-name" value={name} onChange={(e) => setName(e.target.value)} required style={inputStyle} placeholder="Suraj Kumar" /* i18n-ignore */ />
                  </Field>
                  <Field label={emailRequired ? t("Email *") : t("Email")} id="user-email">
                    <input id="user-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required={emailRequired} style={inputStyle} placeholder="suraj@opengrad.org" />
                  </Field>
                </Row>
                <Field label={t("Phone")} id="user-phone">
                  <input id="user-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} style={inputStyle} placeholder="+91 9876543210" />
                </Field>

                {/* STUDENT-only fields */}
                {isStudent && (
                  <>
                    <StudentCreationDestination value={destination} onChange={setDestination} />
                    <Row>
                      <Field label={t("Roll Number")} id="user-roll-number">
                        <input id="user-roll-number" value={rollNumber} onChange={(e) => setRollNumber(e.target.value)} style={inputStyle} placeholder={t("Leave blank to auto-generate")} />
                      </Field>
                      <Field label={t("Programme Type")} id="user-programme">
                        <select id="user-programme" value={programme} onChange={(e) => setProgramme(e.target.value)} style={inputStyle}>
                          <option value="">{t("Select…")}</option>
                          {PROGRAMME_KINDS.map((k) => (
                            <option key={k.value} value={k.value}>{k.label}</option>
                          ))}
                        </select>
                      </Field>
                    </Row>
                    <Row>
                      <Field label={t("State")} id="user-state">
                        <select id="user-state" value={state} onChange={(e) => handleStateChange(e.target.value)} style={inputStyle}>
                          <option value="">{t("Select…")}</option>
                          {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      </Field>
                      <Field label={t(ZONE)} id="user-district">
                        <select
                          id="user-district"
                          value={district}
                          onChange={(e) => handleDistrictChange(e.target.value)}
                          style={inputStyle}
                          disabled={districtDisabled(state)}
                        >
                          <option value="">
                            {districtDisabled(state)
                              ? t("Select a state first")
                              : districtOptions.length === 0
                                ? t("No districts available")
                                : t("Select a district")}
                          </option>
                          {districtOptions.map((d) => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </Field>
                    </Row>
                    <Field label={t("School")} id="user-school">
                      {schoolsError
                        ? <p style={{ fontSize: "12px", color: "#c53030", margin: 0 }}>{t("Failed to load schools")}</p>
                        : <SchoolSearchPicker schools={schools} value={schoolId} onChange={setSchoolId} placeholder={t("Search school by name or code (optional)…")} inputStyle={inputStyle} />}
                    </Field>
                  </>
                )}

                {/* FELLOW-only fields */}
                {isFellow && (
                  <>
                    <Row>
                      <Field label={t("Programme Type")} id="user-programme">
                        <select id="user-programme" value={programme} onChange={(e) => setProgramme(e.target.value)} style={inputStyle}>
                          <option value="">{t("Select…")}</option>
                          {PROGRAMME_KINDS.map((k) => (
                            <option key={k.value} value={k.value}>{k.label}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label={t("State")} id="user-state">
                        <select id="user-state" value={state} onChange={(e) => handleStateChange(e.target.value)} style={inputStyle}>
                          <option value="">{t("Select…")}</option>
                          {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                        </select>
                      </Field>
                    </Row>
                    <Row>
                      <Field label={t(ZONE)} id="user-district">
                        <select
                          id="user-district"
                          value={district}
                          onChange={(e) => handleDistrictChange(e.target.value)}
                          style={inputStyle}
                          disabled={districtDisabled(state)}
                        >
                          <option value="">
                            {districtDisabled(state)
                              ? t("Select a state first")
                              : districtOptions.length === 0
                                ? t("No districts available")
                                : t("Select a district")}
                          </option>
                          {districtOptions.map((d) => (
                            <option key={d} value={d}>{d}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label={t("School")} id="user-school">
                        {schoolsError
                          ? <p style={{ fontSize: "12px", color: "#c53030", margin: 0 }}>{t("Failed to load schools")}</p>
                          : <SchoolSearchPicker schools={schools} value={schoolId} onChange={setSchoolId} placeholder={t("Search school by name or code…")} inputStyle={inputStyle} />}
                      </Field>
                    </Row>
                  </>
                )}

                {/* PROGRAM_MANAGER / ZONAL_MANAGER — State only */}
                {(isPM || isZM) && (
                  <Field label={t("State")} id="user-state">
                    <select id="user-state" value={state} onChange={(e) => setState(e.target.value)} style={inputStyle}>
                      <option value="">{t("Select…")}</option>
                      {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  </Field>
                )}

                {/* Reports-to manager — ZONAL_MANAGER reports to Program Manager; FELLOW reports to Zonal Manager */}
                {(isZM || isFellow) && (
                  <Field label={isZM ? t("Reports to (Program Manager, optional)") : t("Reports to (Zonal Manager, optional)")} id="user-manager">
                    <select
                      id="user-manager"
                      value={managerId}
                      onChange={(e) => setManagerId(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="">{t("No manager")}</option>
                      {managerOptions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.full_name}{m.state ? ` (${m.state}${m.zone ? ` · ${m.zone}` : ''})` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                {/* Password section */}
                <div style={{ marginTop: "4px" }}>
                  <p style={formLabelStyle}>{t("Password")}</p>
                  <div style={{ display: "flex", gap: "8px", marginBottom: "12px" }}>
                    {(["auto", "manual"] as const).map((mode) => {
                      const active = passwordMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => { setPasswordMode(mode); setManualPassword(""); }}
                          style={{
                            padding: "8px 18px",
                            border: active ? "1.5px solid #034852" : "1.5px solid rgba(3,72,82,0.18)",
                            borderRadius: "10px",
                            background: active ? "rgba(3,72,82,0.07)" : "transparent",
                            color: active ? "#034852" : "rgba(3,72,82,0.55)",
                            fontFamily: "var(--font-body)",
                            fontSize: "13px",
                            fontWeight: active ? 700 : 500,
                            cursor: "pointer",
                            transition: "all 180ms ease",
                          }}
                        >
                          {mode === "auto" ? t("Auto-generate") : t("Set manually")}
                        </button>
                      );
                    })}
                  </div>
                  {passwordMode === "auto" && (
                    <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
                      {t("A secure password will be generated and shown after creation.")}
                    </p>
                  )}
                  {passwordMode === "manual" && (
                    <>
                      <input
                        id="user-password"
                        type="text"
                        aria-label={t("Password")}
                        value={manualPassword}
                        onChange={(e) => setManualPassword(e.target.value)}
                        placeholder={t("e.g. OpenGrad@2025")}
                        style={{
                          ...inputStyle,
                          fontFamily: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, monospace",
                          letterSpacing: "0.04em",
                          borderColor: showPwRules && !isManualPasswordValid ? "#e53e3e" : undefined,
                        }}
                      />
                      {showPwRules && (
                        <div style={{ marginTop: "8px", display: "flex", flexWrap: "wrap", gap: "6px" }}>
                          {([
                            { key: "length",    label: t("8+ chars") },
                            { key: "uppercase", label: t("Uppercase") },
                            { key: "lowercase", label: t("Lowercase") },
                            { key: "number",    label: t("Number") },
                          ] as const).map(({ key, label }) => (
                            <span key={key} style={{
                              fontSize: "11px", fontWeight: 600, padding: "3px 9px",
                              borderRadius: "100px",
                              background: pwRules[key] ? "rgba(10,190,98,0.12)" : "rgba(229,62,62,0.10)",
                              color: pwRules[key] ? "#0abe62" : "#e53e3e",
                              border: `1px solid ${pwRules[key] ? "rgba(10,190,98,0.25)" : "rgba(229,62,62,0.2)"}`,
                            }}>
                              {pwRules[key] ? "✓" : "✗"} {label}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {error && <p style={{ marginTop: "12px", fontSize: "13px", color: "#e53e3e", fontWeight: 600 }}>{t(error)}</p>}
          <button
            id="user-submit-btn"
            type="submit"
            disabled={!roleSelected || submitting || !name.trim() || (emailRequired && !email.trim()) || (passwordMode === "manual" && !manualPassword.trim()) || !isManualPasswordValid}
            style={{ ...primaryButton, marginTop: "20px", opacity: (!roleSelected || submitting) ? 0.5 : 1 }}
          >
            {submitting ? t("Creating…") : t("Create User")}
          </button>
        </form>
      )}
    </div>
  );
}

// ── Credentials Display ────────────────────────────────────────

function CredentialRow({ label, value, copyId }: { label: string; value: string; copyId: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div style={{ marginBottom: "12px" }}>
      <p style={{ margin: "0 0 4px 0", fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "rgba(3,72,82,0.55)" }}>{label}</p>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <code
          id={copyId}
          style={{
            flex: 1,
            display: "block",
            background: "#ffffff",
            border: "1px solid rgba(3,72,82,0.15)",
            borderRadius: "8px",
            padding: "10px 14px",
            fontFamily: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, monospace",
            fontSize: "14px",
            fontWeight: 600,
            color: "#034852",
            letterSpacing: "0.03em",
            wordBreak: "break-all",
          }}
        >
          {value}
        </code>
        <button
          onClick={handleCopy}
          title={t("Copy to clipboard")}
          style={{
            flexShrink: 0,
            padding: "10px 14px",
            border: "1px solid rgba(3,72,82,0.15)",
            borderRadius: "8px",
            background: copied ? "rgba(10,190,98,0.12)" : "rgba(3,72,82,0.04)",
            color: copied ? "#0abe62" : "#034852",
            fontFamily: "var(--font-body)",
            fontSize: "12px",
            fontWeight: 700,
            cursor: "pointer",
            transition: "all 200ms ease",
            whiteSpace: "nowrap",
          }}
        >
          {copied ? t("Copied!") : t("Copy")}
        </button>
      </div>
    </div>
  );
}

function CredentialsDisplay({ user, onDone }: { user: SafeUser; onDone: () => void }) {
  const t = useT();
  return (
    <div>
      <h3 style={{ ...titleStyle, fontSize: "18px", color: "#034852" }}>{t("User Provisioned Successfully")}</h3>
      <p style={{ marginTop: "10px", fontSize: "14px", color: "rgba(3,72,82,0.75)", lineHeight: 1.6 }}>
        {t.rich("A temporary password was generated for this user. {share} The user will be required to change the password on first login.", { share: <strong style={{ color: "#034852" }}>{t("Share these credentials securely.")}</strong> })}
      </p>
      <div style={{ marginTop: "20px", background: "rgba(3,72,82,0.03)", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px", padding: "20px" }}>
        <CredentialRow label={t("Name")} value={user.name} copyId="cred-name" />
        {user.roll_number && (
          <CredentialRow label={t("Roll Number")} value={user.roll_number} copyId="cred-roll" />
        )}
        {user.email && (
          <CredentialRow label={t("Email")} value={user.email} copyId="cred-email" />
        )}
        <CredentialRow label={t("Temporary Password")} value={user.tempPassword!} copyId="cred-password" />
      </div>
      <button onClick={onDone} style={{ ...primaryButton, width: "100%", marginTop: "24px" }}>{t("Done")}</button>
    </div>
  );
}

// ── Assign Course Modal ────────────────────────────────────────

function AssignCourseModal({
  student,
  assignedBy,
  onClose,
}: {
  student: SafeUser;
  assignedBy: string;
  onClose: () => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [courses, setCourses] = useState<Course[]>([]);
  const [coursesLoading, setCoursesLoading] = useState(true);
  const [enrolledIds, setEnrolledIds] = useState<Set<string>>(new Set());
  const [enrolledCourses, setEnrolledCourses] = useState<Course[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isAlreadyEnrolled, setIsAlreadyEnrolled] = useState(false);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    setCoursesLoading(true);
    Promise.all([
      getCourses(student.programme_type ?? undefined).catch(() => [] as Course[]),
      getStudentEnrolments(student.id).catch(() => [] as Course[]),
    ])
      .then(([all, enrolled]) => {
        setCourses(all);
        setEnrolledCourses(enrolled);
        setEnrolledIds(new Set(enrolled.map((c) => c.id)));
      })
      .finally(() => setCoursesLoading(false));
  }, [student.id, student.programme_type]);

  const filtered = courses.filter((c) =>
    c.title.toLowerCase().includes(search.toLowerCase())
  );

  async function handleAssign() {
    if (!selectedCourseId) return;
    setSubmitting(true);
    setError(null);
    setIsAlreadyEnrolled(false);
    try {
      await assignCourse(student.id, selectedCourseId, assignedBy);
      invalidate('enrolment');
      setEnrolledIds((prev) => new Set(prev).add(selectedCourseId));
      setSuccess(true);
    } catch (err) {
      // 409 Conflict = already enrolled — show a soft warning, not a red error
      const status = err instanceof Error && "status" in err ? (err as { status: number }).status : 0;
      if (status === 409) {
        setIsAlreadyEnrolled(true);
      } else {
        setError(err instanceof Error ? err.message : msg("Failed to assign course."));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "fixed", inset: 0, background: "rgba(3,72,82,0.25)",
          backdropFilter: "blur(4px)", zIndex: 50,
        }}
      />
      {/* Modal Wrapper */}
      <div style={{
        position: "fixed", top: "50%", left: "50%",
        transform: "translate(-50%, -50%)",
        width: "min(480px, 92vw)",
        zIndex: 51,
      }}>
        {/* Modal Inner */}
        <div style={{
          background: "rgba(255,255,255,0.96)",
          border: "1px solid rgba(255,255,255,0.3)",
          borderRadius: "24px",
          padding: "32px",
          boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
          opacity: 0,
          transform: "translateY(12px)",
          animation: "floatIn 0.35s cubic-bezier(0.16,1,0.3,1) forwards",
        }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
          <div>
            <p style={labelStyle}>{t("Assign Course")}</p>
            <h3 style={{ ...titleStyle, fontSize: "18px", margin: "4px 0 2px" }}>
              {student.name}
            </h3>
            <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
              {student.programme_type ?? t("No programme")} · {student.email ?? student.roll_number ?? "—"}
            </p>
          </div>
          <button onClick={onClose} style={closeBtnStyle}>✕</button>
        </div>

        {success ? (
          <div>
            <div style={{
              background: "rgba(10,190,98,0.08)", border: "1px solid rgba(10,190,98,0.25)",
              borderRadius: "12px", padding: "20px", textAlign: "center", marginBottom: "20px",
            }}>
              <p style={{ fontSize: "28px", margin: "0 0 8px" }}>✅</p>
              <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: "#034852", fontSize: "16px", margin: 0 }}>
                {t("Course assigned successfully")}
              </p>
            </div>
            <button onClick={onClose} style={{ ...primaryButton, width: "100%" }}>{t("Done")}</button>
          </div>
        ) : (
          <>
            {/* Already-enrolled summary */}
            {!coursesLoading && (
              <div style={{ marginBottom: "12px" }}>
                <p style={{ ...labelStyle, fontSize: "10px", marginBottom: "6px" }}>
                  {t("Already enrolled ({count})", { count: enrolledCourses.length })}
                </p>
                {enrolledCourses.length === 0 ? (
                  <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
                    {t("Not enrolled in any course yet.")}
                  </p>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {enrolledCourses.map((c) => (
                      <span
                        key={c.id}
                        style={{
                          padding: "3px 10px", borderRadius: "100px", fontSize: "11px", fontWeight: 600,
                          background: "rgba(10,190,98,0.1)", color: "#0a944e",
                          border: "1px solid rgba(10,190,98,0.22)",
                        }}
                      >
                        {c.title}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Search */}
            <input
              type="text"
              aria-label={t("Search courses")}
              placeholder={t("Search courses…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...inputStyle, marginBottom: "12px" }}
            />

            {/* Course list */}
            <div style={{
              maxHeight: "240px", overflowY: "auto",
              border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px",
              marginBottom: "16px",
            }}>
              {coursesLoading ? (
                <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
                  {t("Loading courses…")}
                </p>
              ) : filtered.length === 0 ? (
                <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
                  {search ? t("No courses match your search.") : t("No active courses available.")}
                </p>
              ) : (
                filtered.map((course) => {
                  const enrolled = enrolledIds.has(course.id);
                  const active = selectedCourseId === course.id;
                  return (
                    <div
                      key={course.id}
                      onClick={() => { if (!enrolled) setSelectedCourseId(course.id); }}
                      style={{
                        padding: "12px 16px",
                        cursor: enrolled ? "not-allowed" : "pointer",
                        opacity: enrolled ? 0.6 : 1,
                        background: active ? "rgba(10,190,98,0.08)" : "transparent",
                        borderLeft: active ? "3px solid #0abe62" : "3px solid transparent",
                        transition: "all 150ms ease",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <div>
                        <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>
                          {course.title}
                        </p>
                        <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                          {course.programme_type} · {t.n(course.lesson_count, "{count} lesson", "{count} lessons")}
                        </p>
                      </div>
                      {enrolled ? (
                        <span style={{
                          fontSize: "10px", fontWeight: 700, padding: "3px 8px", borderRadius: "100px",
                          background: "rgba(10,190,98,0.1)", color: "#0a944e", whiteSpace: "nowrap",
                        }}>
                          {t("Enrolled")}
                        </span>
                      ) : active ? (
                        <span style={{ fontSize: "16px", color: "#0abe62" }}>✓</span>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            {isAlreadyEnrolled && (
              <div style={{
                display: "flex", alignItems: "flex-start", gap: "8px",
                padding: "10px 14px", borderRadius: "10px", marginBottom: "12px",
                background: "rgba(255,222,0,0.12)", border: "1px solid rgba(255,222,0,0.4)",
              }}>
                <span style={{ fontSize: "15px", flexShrink: 0 }}>⚠️</span>
                <p style={{ fontSize: "13px", color: "#7a5f00", fontWeight: 600, margin: 0 }}>
                  {t("This student is already enrolled in that course.")}
                </p>
              </div>
            )}

            {error && (
              <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>
            )}

            <div style={{ display: "flex", gap: "10px" }}>
              <button onClick={onClose} style={{ ...primaryButton, flex: 1, background: "rgba(3,72,82,0.07)", color: "#034852", boxShadow: "none" }}>
                {t("Cancel")}
              </button>
              <button
                onClick={() => void handleAssign()}
                disabled={!selectedCourseId || submitting}
                style={{ ...primaryButton, flex: 2, opacity: (!selectedCourseId || submitting) ? 0.5 : 1 }}
              >
                {submitting ? t("Assigning…") : t("Confirm Assignment")}
              </button>
            </div>
          </>
        )}
        </div>
      </div>
    </>
  );
}

// ── Assign Bundle Modal ────────────────────────────────────────

function AssignBundleModal({
  student,
  onClose,
}: {
  student: SafeUser;
  onClose: () => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [enrolledBundles, setEnrolledBundles] = useState<Bundle[]>([]);
  const [bundlesLoading, setBundlesLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedBundleId, setSelectedBundleId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");

  useEffect(() => {
    setBundlesLoading(true);
    Promise.all([getBundles(), getBundles(student.id)])
      .then(([all, enrolled]) => {
        setEnrolledBundles(enrolled);
        const enrolledIds = new Set(enrolled.map((b) => b.id));
        setBundles(all.filter((b) => !enrolledIds.has(b.id)));
      })
      .catch(() => { setBundles([]); setEnrolledBundles([]); })
      .finally(() => setBundlesLoading(false));
  }, [student.id]);

  const filtered = bundles.filter((b) =>
    b.name.toLowerCase().includes(search.toLowerCase())
  );

  async function handleAssign() {
    if (!selectedBundleId) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await enrolStudentInBundle(selectedBundleId, student.id);
      invalidate('bundles', 'enrolment');
      setSuccessMsg(t.n(result.courses_enrolled, "Enrolled in bundle ({count} course assigned).", "Enrolled in bundle ({count} courses assigned)."));
      setSuccess(true);
    } catch (err) {
      const status = err instanceof Error && "status" in err ? (err as { status: number }).status : 0;
      if (status === 409) {
        setError(msg("Student is already enrolled in this bundle."));
      } else {
        setError(err instanceof Error ? err.message : msg("Failed to assign bundle."));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.25)", backdropFilter: "blur(4px)", zIndex: 50 }}
      />
      {/* Modal wrapper */}
      <div style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: "min(500px, 92vw)", zIndex: 51 }}>
        <div style={{
          background: "#ffffff",
          border: "1px solid rgba(255,255,255,0.3)", borderRadius: "24px", padding: "32px",
          boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
          opacity: 0, transform: "translateY(12px)",
          animation: "floatIn 0.35s cubic-bezier(0.16,1,0.3,1) forwards",
        }}>
          {/* Header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
            <div>
              <p style={labelStyle}>{t("Assign Bundle")}</p>
              <h3 style={{ ...titleStyle, fontSize: "18px", margin: "4px 0 2px" }}>{student.name}</h3>
              <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
                {student.programme_type ?? t("No programme")} · {student.email ?? student.roll_number ?? "—"}
              </p>
            </div>
            <button onClick={onClose} style={closeBtnStyle}>✕</button>
          </div>

          {success ? (
            <div>
              <div style={{
                background: "rgba(10,190,98,0.08)", border: "1px solid rgba(10,190,98,0.25)",
                borderRadius: "12px", padding: "20px", textAlign: "center", marginBottom: "20px",
              }}>
                <p style={{ fontSize: "28px", margin: "0 0 8px" }}>✅</p>
                <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: "#034852", fontSize: "16px", margin: 0 }}>
                  {t("Bundle assigned successfully")}
                </p>
                <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.6)", margin: "6px 0 0" }}>{successMsg}</p>
              </div>
              <button onClick={onClose} style={{ ...primaryButton, width: "100%" }}>{t("Done")}</button>
            </div>
          ) : (
            <>
              {/* Currently enrolled bundles */}
              {enrolledBundles.length > 0 && (
                <div style={{ marginBottom: "16px" }}>
                  <p style={{ ...labelStyle, marginBottom: "8px" }}>{t("Currently enrolled bundles")}</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {enrolledBundles.map((b) => (
                      <div key={b.id} style={{
                        display: "flex", justifyContent: "space-between", alignItems: "center",
                        padding: "8px 12px", borderRadius: "10px",
                        background: "rgba(10,190,98,0.06)", border: "1px solid rgba(10,190,98,0.2)",
                      }}>
                        <div>
                          <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{b.name}</p>
                          <p style={{ margin: "1px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                            {t.n(b.course_count, "{count} course", "{count} courses")}
                          </p>
                        </div>
                        <span style={{ fontSize: "13px", color: "#0abe62", fontWeight: 700 }}>{t("✓ Enrolled")}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ height: "1px", background: "rgba(3,72,82,0.08)", margin: "16px 0" }} />
                </div>
              )}

              {/* Bundle search */}
              <input
                type="text"
                autoFocus={enrolledBundles.length === 0}
                aria-label={t("Search bundles")}
                placeholder={t("Search bundles…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ ...inputStyle, marginBottom: "12px" }}
              />

              {/* Bundle list */}
              <div style={{ maxHeight: "240px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px", marginBottom: "16px" }}>
                {bundlesLoading ? (
                  <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading bundles…")}</p>
                ) : filtered.length === 0 ? (
                  <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
                    {search ? t("No bundles match your search.") : t("No bundles available to assign.")}
                  </p>
                ) : (
                  filtered.map((bundle) => {
                    const active = selectedBundleId === bundle.id;
                    return (
                      <div
                        key={bundle.id}
                        onClick={() => { setSelectedBundleId(bundle.id); setError(null); }}
                        style={{
                          padding: "12px 16px", cursor: "pointer",
                          background: active ? "rgba(10,190,98,0.08)" : "transparent",
                          borderLeft: active ? "3px solid #0abe62" : "3px solid transparent",
                          transition: "all 150ms ease",
                          display: "flex", justifyContent: "space-between", alignItems: "center",
                        }}
                      >
                        <div>
                          <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{bundle.name}</p>
                          <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                            {t.n(bundle.course_count, "{count} course", "{count} courses")} · {t.n(bundle.student_count, "{count} student", "{count} students")}
                          </p>
                        </div>
                        {active && <span style={{ fontSize: "16px", color: "#0abe62" }}>✓</span>}
                      </div>
                    );
                  })
                )}
              </div>

              {error && (
                <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>
              )}

              <div style={{ display: "flex", gap: "10px" }}>
                <button onClick={onClose} style={{ ...primaryButton, flex: 1, background: "rgba(3,72,82,0.07)", color: "#034852", boxShadow: "none" }}>
                  {t("Cancel")}
                </button>
                <button
                  onClick={() => void handleAssign()}
                  disabled={!selectedBundleId || submitting}
                  style={{ ...primaryButton, flex: 2, opacity: (!selectedBundleId || submitting) ? 0.5 : 1 }}
                >
                  {submitting ? t("Assigning…") : t("Confirm Assignment")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ── Bulk Assign Panel ──────────────────────────────────────────


function BulkAssignPanel({
  onClose,
}: {
  onClose: () => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const isMobile = useIsMobile(640);
  // Filters
  const [filterState,    setFilterState]    = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [filterSchool,   setFilterSchool]   = useState("");
  const [filterProg,     setFilterProg]     = useState("");
  const [filterSearch,   setFilterSearch]   = useState("");

  // Results + selections
  const [students,    setStudents]    = useState<StudentForBulk[]>([]);
  const [searching,   setSearching]   = useState(false);
  const [searchErr,   setSearchErr]   = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  /** Matches the server did NOT return because the page was capped. */
  const [omitted,     setOmitted]     = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Step 2 — multi-select courses + bundles
  const [courses,           setCourses]           = useState<Course[]>([]);
  const [bundles,           setBundles]           = useState<Bundle[]>([]);
  const [courseSearch,      setCourseSearch]      = useState("");
  const [bundleSearch,      setBundleSearch]      = useState("");
  const [selectedCourseIds, setSelectedCourseIds] = useState<Set<string>>(new Set());
  const [selectedBundleIds, setSelectedBundleIds] = useState<Set<string>>(new Set());

  // Step 3
  const [showConfirm, setShowConfirm] = useState(false);
  const [assigning,   setAssigning]   = useState(false);
  const [toast,       setToast]       = useState<{ msg: string; ok: boolean } | null>(null);

  // Load courses + bundles on mount
  useEffect(() => {
    getCourses(undefined, undefined, undefined, true).then(setCourses).catch(() => {});
    getBundles().then(setBundles).catch(() => {});
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  async function handleSearch() {
    setSearching(true);
    setSearchErr(null);
    setSelectedIds(new Set());
    try {
      const page = await getStudentsForBulk({
        state:          filterState    || undefined,
        district:       filterDistrict || undefined,
        school_id:      filterSchool   || undefined,
        programme_type: filterProg     || undefined,
        search:         filterSearch   || undefined,
      });
      setStudents(page.items);
      // A silent prefix of the matches reads as the whole result set and gets
      // bulk-enrolled as one.
      setOmitted(page.has_more ? page.total - page.items.length : 0);
      setHasSearched(true);
    } catch (e) {
      setSearchErr(e instanceof Error ? e.message : msg("Search failed."));
    } finally {
      setSearching(false);
    }
  }

  function toggleStudent(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(
      selectedIds.size === students.length
        ? new Set()
        : new Set(students.map((s) => s.id))
    );
  }

  function toggleCourse(id: string) {
    setSelectedCourseIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleBundle(id: string) {
    setSelectedBundleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleAssign() {
    setAssigning(true);
    try {
      const result = await bulkEnrol({
        student_ids: Array.from(selectedIds),
        course_ids:  Array.from(selectedCourseIds),
        bundle_ids:  Array.from(selectedBundleIds),
      });
      invalidate('enrolment');
      setShowConfirm(false);
      const nC = selectedCourseIds.size;
      const nB = selectedBundleIds.size;
      const nS = selectedIds.size;
      const coursesText = t.n(nC, "{count} course", "{count} courses");
      const bundlesText = t.n(nB, "{count} bundle", "{count} bundles");
      const items = nC > 0 && nB > 0
        ? t("{courses} and {bundles}", { courses: coursesText, bundles: bundlesText })
        : nC > 0 ? coursesText : bundlesText;
      setToast({
        msg: t("Done. Assigned {items} to {students}. {skipped} already enrolled, skipped.", {
          items,
          students: t.n(nS, "{count} student", "{count} students"),
          skipped: result.skipped,
        }),
        ok: true,
      });
      setSelectedIds(new Set());
      setSelectedCourseIds(new Set());
      setSelectedBundleIds(new Set());
    } catch (e) {
      setShowConfirm(false);
      setToast({ msg: t(e instanceof Error ? e.message : "Assignment failed."), ok: false });
    } finally {
      setAssigning(false);
    }
  }

  const selectedCount    = selectedIds.size;
  const allSelected      = students.length > 0 && selectedIds.size === students.length;
  const someSelected     = selectedIds.size > 0 && selectedIds.size < students.length;
  const filteredCourses  = courses.filter((c) => c.title.toLowerCase().includes(courseSearch.toLowerCase()));
  const filteredBundles  = bundles.filter((b) => b.name.toLowerCase().includes(bundleSearch.toLowerCase()));
  const selectedCourses  = courses.filter((c) => selectedCourseIds.has(c.id));
  const selectedBundles  = bundles.filter((b) => selectedBundleIds.has(b.id));
  const canAssign        = selectedCount > 0 && (selectedCourseIds.size > 0 || selectedBundleIds.size > 0);
  const selectionSummary = (() => {
    const parts: string[] = [];
    if (selectedCourseIds.size > 0) parts.push(t.n(selectedCourseIds.size, "{count} course", "{count} courses"));
    if (selectedBundleIds.size > 0) parts.push(t.n(selectedBundleIds.size, "{count} bundle", "{count} bundles"));
    return parts.length > 0 ? t("{items} selected", { items: parts.join(", ") }) : null;
  })();

  return (
    <div style={{ ...glassCard, padding: isMobile ? "20px" : 32, textAlign: "left", marginBottom: "24px", animation: "floatIn 0.4s cubic-bezier(0.16,1,0.3,1) forwards", opacity: 0, transform: "translateY(12px)", position: "relative" }}>

      {/* Toast */}
      {toast && (
        <div style={{
          position: "absolute", top: "16px", right: "56px",
          padding: "10px 16px", borderRadius: "10px",
          background: toast.ok ? "#034852" : "#c53030",
          color: "#fff", fontSize: "13px", fontWeight: 600,
          boxShadow: "0 4px 16px rgba(0,0,0,0.15)", zIndex: 10,
          maxWidth: "380px", lineHeight: 1.5,
        }}>
          {toast.msg}
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <p style={labelStyle}>{t("Bulk Assign — Filter Students & Assign")}</p>
        <button onClick={onClose} style={closeBtnStyle}>✕</button>
      </div>

      {/* ── Filter bar ─────────────────────────────────────── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: "10px", marginBottom: "14px" }}>
        <div style={{ gridColumn: "span 2" }}>
          <label style={formLabelStyle}>{t("State & {zone}", { zone: t(ZONE) })}</label>
          <StateDistrictPicker
            state={filterState}
            district={filterDistrict}
            onStateChange={setFilterState}
            onDistrictChange={setFilterDistrict}
            blankStateLabel={t("All States")}
            inputStyle={inputStyle}
          />
        </div>
        <div>
          <label htmlFor="filter-school" style={formLabelStyle}>{t("School")}</label>
          <input id="filter-school" type="text" placeholder={t("School name")} value={filterSchool} onChange={(e) => setFilterSchool(e.target.value)} style={inputStyle} onKeyDown={(e) => e.key === "Enter" && void handleSearch()} />
        </div>
        <div>
          <label style={formLabelStyle}>{t("Programme")}</label>
          <select value={filterProg} onChange={(e) => setFilterProg(e.target.value)} style={inputStyle}>
            <option value="">{t("All")}</option>
            {PROGRAMME_KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="filter-search" style={formLabelStyle}>{t("Search")}</label>
          <input id="filter-search" type="text" placeholder={t("Name or roll number")} value={filterSearch} onChange={(e) => setFilterSearch(e.target.value)} style={inputStyle} onKeyDown={(e) => e.key === "Enter" && void handleSearch()} />
        </div>
      </div>

      <button
        onClick={() => void handleSearch()}
        disabled={searching}
        style={{ ...primaryButton, fontSize: "13px", padding: "10px 22px", opacity: searching ? 0.7 : 1, cursor: searching ? "not-allowed" : "pointer" }}
      >
        {searching ? t("Searching…") : t("Search Students")}
      </button>

      {/* ── Search error ────────────────────────────────────── */}
      {searchErr && (
        <p style={{ marginTop: "12px", fontSize: "13px", color: "#e53e3e", fontWeight: 600 }}>{t(searchErr)}</p>
      )}

      {/* ── Results table ────────────────────────────────────── */}
      {hasSearched && !searchErr && (
        <div style={{ marginTop: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "10px" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={allSelected}
                ref={(el) => { if (el) el.indeterminate = someSelected; }}
                onChange={toggleAll}
                style={{ accentColor: "#0abe62", width: "15px", height: "15px" }}
              />
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#034852" }}>
                {students.length === 0 ? t("No students found") : t("{selected} of {total} selected", { selected: selectedCount, total: students.length })}
              </span>
            </label>
            {omitted > 0 && (
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#9b2c2c" }}>
                {t("{count} more match but were not loaded — narrow the filters.", { count: omitted })}
              </span>
            )}
          </div>

          {students.length > 0 && (
            <div style={{ border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px", overflow: "hidden" }}>
              <div style={{ maxHeight: "300px", overflowY: "auto", overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", fontFamily: "var(--font-body)", minWidth: "640px" }}>
                  <thead style={{ position: "sticky", top: 0 }}>
                    <tr style={{ background: "rgba(3,72,82,0.05)", borderBottom: "1px solid rgba(3,72,82,0.08)" }}>
                      <th style={{ ...thStyle, width: "40px" }}></th>
                      {["Name", "Roll Number", "Programme", "State", ZONE, "School"].map((h) => (
                        <th key={h} style={thStyle}>{t(h)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((s, i) => {
                      const checked = selectedIds.has(s.id);
                      return (
                        <tr
                          key={s.id}
                          onClick={() => toggleStudent(s.id)}
                          style={{
                            borderTop: i > 0 ? "1px solid rgba(3,72,82,0.05)" : "none",
                            background: checked ? "rgba(10,190,98,0.05)" : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <td style={{ ...tdStyle, textAlign: "center", width: "40px" }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              aria-label={t("Select {name}", { name: s.name })}
                              onChange={() => toggleStudent(s.id)}
                              onClick={(e) => e.stopPropagation()}
                              style={{ accentColor: "#0abe62", width: "14px", height: "14px" }}
                            />
                          </td>
                          <td style={{ ...tdStyle, fontWeight: 600, color: "#034852" }}>{s.name}</td>
                          <td style={{ ...tdStyle, fontFamily: "monospace", color: "rgba(3,72,82,0.6)" }}>{s.roll_number ?? "—"}</td>
                          <td style={tdStyle}>
                            {s.programme_type ? (
                              <span style={{ padding: "2px 7px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, background: "rgba(32,147,121,0.1)", color: "#209379" }}>
                                {s.programme_type}
                              </span>
                            ) : "—"}
                          </td>
                          <td style={tdStyle}>{s.state ?? "—"}</td>
                          <td style={tdStyle}>{s.district ?? "—"}</td>
                          <td style={{ ...tdStyle, color: "rgba(3,72,82,0.6)" }}>{s.school_name ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Assign section ───────────────────────────────────── */}
      {selectedCount > 0 && (
        <div style={{ marginTop: "24px", paddingTop: "20px", borderTop: "1px solid rgba(3,72,82,0.08)" }}>
          <p style={{ ...labelStyle, marginBottom: "16px" }}>
            {t.n(selectedCount, "Assign to {count} student", "Assign to {count} students")}
          </p>

          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "16px" }}>

            {/* Courses column */}
            <div>
              <p style={{ ...formLabelStyle, marginBottom: "6px" }}>{t("Courses")}</p>
              <input type="text" aria-label={t("Search courses")} placeholder={t("Search courses…")} value={courseSearch}
                onChange={(e) => setCourseSearch(e.target.value)}
                style={{ ...inputStyle, marginBottom: "6px" }} />
              <div style={{ maxHeight: "180px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "10px" }}>
                {filteredCourses.length === 0 ? (
                  <p style={{ padding: "12px", margin: 0, color: "rgba(3,72,82,0.45)", fontSize: "12px" }}>
                    {courseSearch ? t("No matches.") : t("No active courses.")}
                  </p>
                ) : filteredCourses.map((c) => {
                  const checked = selectedCourseIds.has(c.id);
                  return (
                    <label key={c.id} style={{
                      display: "flex", alignItems: "center", gap: "8px",
                      padding: "8px 10px", cursor: "pointer",
                      borderBottom: "1px solid rgba(3,72,82,0.04)",
                      background: checked ? "rgba(10,190,98,0.06)" : "transparent",
                    }}>
                      <input type="checkbox" checked={checked} onChange={() => toggleCourse(c.id)}
                        style={{ accentColor: "#0abe62", width: "13px", height: "13px", flexShrink: 0 }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, color: "#034852", fontSize: "12px", display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.title}</span>
                        <span style={{ fontSize: "10px", color: "rgba(3,72,82,0.5)" }}>{c.programme_type} · {t.n(c.lesson_count, "{count} lesson", "{count} lessons")}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {selectedCourses.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "8px" }}>
                  {selectedCourses.map((c) => (
                    <span key={c.id} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 8px 3px 9px", borderRadius: "100px", background: "rgba(10,190,98,0.1)", border: "1px solid rgba(10,190,98,0.25)", fontSize: "11px", fontWeight: 600, color: "#034852" }}>
                      {c.title}
                      <button onClick={() => toggleCourse(c.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(3,72,82,0.4)", fontSize: "13px", lineHeight: 1, padding: "0 1px", fontWeight: 700 }}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Bundles column */}
            <div>
              <p style={{ ...formLabelStyle, marginBottom: "6px" }}>{t("Bundles")}</p>
              <input type="text" aria-label={t("Search bundles")} placeholder={t("Search bundles…")} value={bundleSearch}
                onChange={(e) => setBundleSearch(e.target.value)}
                style={{ ...inputStyle, marginBottom: "6px" }} />
              <div style={{ maxHeight: "180px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "10px" }}>
                {filteredBundles.length === 0 ? (
                  <p style={{ padding: "12px", margin: 0, color: "rgba(3,72,82,0.45)", fontSize: "12px" }}>
                    {bundleSearch ? t("No matches.") : t("No bundles available.")}
                  </p>
                ) : filteredBundles.map((b) => {
                  const checked = selectedBundleIds.has(b.id);
                  return (
                    <label key={b.id} style={{
                      display: "flex", alignItems: "center", gap: "8px",
                      padding: "8px 10px", cursor: "pointer",
                      borderBottom: "1px solid rgba(3,72,82,0.04)",
                      background: checked ? "rgba(10,190,98,0.06)" : "transparent",
                    }}>
                      <input type="checkbox" checked={checked} onChange={() => toggleBundle(b.id)}
                        style={{ accentColor: "#0abe62", width: "13px", height: "13px", flexShrink: 0 }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, color: "#034852", fontSize: "12px", display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.name}</span>
                        <span style={{ fontSize: "10px", color: "rgba(3,72,82,0.5)" }}>{t.n(b.course_count, "{count} course", "{count} courses")}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {selectedBundles.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "5px", marginTop: "8px" }}>
                  {selectedBundles.map((b) => (
                    <span key={b.id} style={{ display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 8px 3px 9px", borderRadius: "100px", background: "rgba(3,72,82,0.07)", border: "1px solid rgba(3,72,82,0.15)", fontSize: "11px", fontWeight: 600, color: "#034852" }}>
                      {b.name}
                      <button onClick={() => toggleBundle(b.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "rgba(3,72,82,0.4)", fontSize: "13px", lineHeight: 1, padding: "0 1px", fontWeight: 700 }}>×</button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ marginTop: "16px", display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
            {selectionSummary && (
              <span style={{ fontSize: "12px", fontWeight: 600, color: "#209379" }}>{selectionSummary}</span>
            )}
            <button onClick={() => setShowConfirm(true)} disabled={!canAssign}
              style={{ ...primaryButton, opacity: canAssign ? 1 : 0.45, cursor: canAssign ? "pointer" : "not-allowed" }}>
              {t("Assign →")}
            </button>
          </div>
        </div>
      )}

      {/* ── Confirmation modal ───────────────────────────────── */}
      {showConfirm && (
        <>
          <div onClick={() => !assigning && setShowConfirm(false)}
            style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.3)", backdropFilter: "blur(4px)", zIndex: 50 }} />
          <div style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: "min(480px,92vw)", zIndex: 51 }}>
            <div style={{ background: "#fff", borderRadius: "20px", padding: "32px", boxShadow: "0 8px 24px rgba(0,0,0,0.14)" }}>
              <p style={labelStyle}>{t("Confirm Assignment")}</p>
              <p style={{ fontFamily: "var(--font-body)", fontSize: "13px", color: "rgba(3,72,82,0.7)", margin: "12px 0 6px" }}>
                {t("You are about to assign:")}
              </p>
              {selectedCourses.length > 0 && (
                <ul style={{ margin: "0 0 6px", paddingLeft: "18px", fontFamily: "var(--font-body)", fontSize: "13px", color: "#034852" }}>
                  {selectedCourses.map((c) => <li key={c.id} style={{ fontWeight: 600 }}>{c.title}</li>)}
                </ul>
              )}
              {selectedBundles.length > 0 && (
                <ul style={{ margin: "0 0 10px", paddingLeft: "18px", fontFamily: "var(--font-body)", fontSize: "13px", color: "#034852" }}>
                  {selectedBundles.map((b) => <li key={b.id}><span style={{ fontWeight: 600 }}>{b.name}</span> <span style={{ color: "rgba(3,72,82,0.45)", fontWeight: 400 }}>{t("(bundle)")}</span></li>)}
                </ul>
              )}
              <p style={{ fontFamily: "var(--font-body)", fontSize: "13px", color: "rgba(3,72,82,0.7)", margin: "0 0 20px" }}>
                {t.rich("to {students}. Already enrolled will be skipped. Continue?", { students: <strong style={{ color: "#034852" }}>{t.n(selectedCount, "{count} student", "{count} students")}</strong> })}
              </p>
              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button onClick={() => !assigning && setShowConfirm(false)} disabled={assigning}
                  style={{ padding: "10px 18px", borderRadius: "10px", border: "1.5px solid rgba(3,72,82,0.2)", background: "transparent", color: "#034852", fontFamily: "var(--font-body)", fontWeight: 600, fontSize: "13px", cursor: assigning ? "not-allowed" : "pointer", opacity: assigning ? 0.5 : 1 }}>
                  {t("Cancel")}
                </button>
                <button onClick={() => void handleAssign()} disabled={assigning}
                  style={{ ...primaryButton, opacity: assigning ? 0.7 : 1, cursor: assigning ? "not-allowed" : "pointer" }}>
                  {assigning ? t("Assigning…") : t("Confirm")}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── Bulk Upload Panel ──────────────────────────────────────────

// Incoming CSV headers that are spelled the way the UI reads, mapped back to the
// column names the backend importer knows.
const CSV_HEADER_ALIASES: Record<string, string> = { zone: "district" };
const canonicalCsvHeader = (h: string): string =>
  CSV_HEADER_ALIASES[h.trim().toLowerCase()] ?? h;

// Human-readable labels for CSV column names
const CSV_FIELD_LABELS: Record<string, string> = {
  name:           msg("Full Name"),
  email:          msg("Email"),
  role:           msg("Role"),
  programme_type: msg("Programme Type"),
  programme_id: msg("Programme ID"),
  batch_id: msg("Initial Batch ID"),
  fellow_id: msg("Batch Responsible Staff ID"),
  state:          msg("State"),
  district:       ZONE,
  school_name:    msg("School"),
  school_code:    msg("School Code"),
  roll_number:    msg("Roll Number"),
  phone:          msg("Phone"),
  password:       msg("Password"),
};

const ROLE_OPTIONS = [
  "STUDENT", "FELLOW", "PROGRAM_MANAGER", "ZONAL_MANAGER",
  "SUPER_ADMIN", "GOVERNMENT", "FUNDING_PARTNER",
];

const BULK_EDIT_EXCLUDED = new Set(["email", "roll_number", "phone", "name"]);

// Returns the display names of required fields that are missing for a row.
function getMissingFields(row: Record<string, string>): string[] {
  const role    = (row.role           ?? "").trim().toUpperCase();
  const prog    = (row.programme_type ?? "").trim().toUpperCase();
  const isUgStu = role === "STUDENT" && prog === "UG";
  const missing: string[] = [];

  // Base — required for every role
  if (!row.name?.trim())             missing.push(msg("Full Name"));
  if (!isUgStu && !row.email?.trim()) missing.push(msg("Email"));
  if (!row.role?.trim())             missing.push(msg("Role"));

  // Role-specific extras
  if (role === "STUDENT") {
    if (!row.programme_type?.trim()) missing.push(msg("Programme Type"));
    if (!row.state?.trim())          missing.push(msg("State"));
    if (!row.school_name?.trim())    missing.push(msg("School"));
  } else if (role === "FELLOW") {
    if (!row.programme_type?.trim()) missing.push(msg("Programme Type"));
    if (!row.state?.trim())          missing.push(msg("State"));
    if (!row.district?.trim())       missing.push(ZONE);
    if (!row.school_name?.trim())    missing.push(msg("School"));
  } else if (role === "PROGRAM_MANAGER" || role === "ZONAL_MANAGER") {
    if (!row.state?.trim())          missing.push(msg("State"));
  }

  return missing;
}

// Returns true if this specific CSV column is required for the row's role.
function isCellRequired(row: Record<string, string>, col: string): boolean {
  const role = (row.role           ?? "").trim().toUpperCase();
  const prog = (row.programme_type ?? "").trim().toUpperCase();
  const isUgStu = role === "STUDENT" && prog === "UG";

  if (col === "name")           return true;
  if (col === "email")          return !isUgStu;
  if (col === "role")           return true;
  if (col === "programme_type") return role === "STUDENT" || role === "FELLOW";
  if (col === "state")          return role === "STUDENT" || role === "FELLOW" || role === "PROGRAM_MANAGER" || role === "ZONAL_MANAGER";
  if (col === "school_name")    return role === "STUDENT" || role === "FELLOW";
  if (col === "district")       return role === "FELLOW";
  return false;
}

function downloadErroredUsersCsv(
  result: { skippedRows: Array<Record<string, string>>; errors: string[] },
  headers: string[],
) {
  const cols = [...headers, "error"];
  const lines = [cols.join(",")];
  for (const row of result.skippedRows) {
    const reason = result.errors.find((e) => row.name && e.includes(`"${row.name}"`)) ?? "see report";
    lines.push([...headers.map((h) => csvEscape(row[h] ?? "")), csvEscape(reason)].join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "users_errored_rows.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Minimal CSV value escaper
function csvEscape(val: string): string {
  if (val.includes(",") || val.includes('"') || val.includes("\n")) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function BulkUploadPanel({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useT();
  const invalidate = useInvalidate();
  const isMobile = useIsMobile(640);
  const [destination, setDestination] = useState<StudentDestination>({});
  const [file,         setFile]         = useState<File | null>(null);
  const [uploading,    setUploading]    = useState(false);
  const [result,       setResult]       = useState<{ created: number; skipped: number; errors: string[]; corrections: string[]; skippedRows: Array<Record<string, string>>; credentials?: Array<{ name: string; rollNumber: string; tempPassword?: string }> } | null>(null);
  const [templateRole, setTemplateRole] = useState<string>("COMMON");
  const [parseError,   setParseError]   = useState<string | null>(null);
  const [csvHeaders,   setCsvHeaders]   = useState<string[]>([]);
  const [editableRows, setEditableRows] = useState<Array<Record<string, string>>>([]);
  const [bulkInputs,   setBulkInputs]   = useState<Record<string, string>>({});
  const [schools,      setSchools]      = useState<SchoolOption[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetchSchools().then((s) => {
      if (!cancelled) setSchools(s);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Parse CSV when file changes
  useEffect(() => {
    if (!file) {
      setCsvHeaders([]);
      setEditableRows([]);
      setParseError(null);
      return;
    }
    let cancelled = false;
    setCsvHeaders([]);
    setEditableRows([]);
    setParseError(null);

    const reader = new FileReader();
    reader.onload = () => {
      if (cancelled) return;
      const text = typeof reader.result === "string" ? reader.result : "";
      try {
        const parsed = Papa.parse<Record<string, string>>(text, {
          header: true,
          // One past the cap, so an oversized file is refused instead of cut off.
          preview: CSV_ROW_CAP + 1,
          skipEmptyLines: true,
          transform: (v) => (typeof v === "string" ? v.trim() : String(v ?? "")),
        });
        if (parsed.errors?.length) {
          setParseError(parsed.errors[0].message || msg("Invalid CSV format."));
          return;
        }
        // The geo column reads "Zone" on screen but the backend importer still
        // expects "district", so fold either spelling onto the wire name before
        // the rows are staged — doUpload re-emits these headers verbatim.
        const hdrs = (parsed.meta.fields ?? []).filter(Boolean).map(canonicalCsvHeader);
        const rows = (parsed.data ?? [])
          .filter((r) => r && Object.keys(r).length > 0)
          .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [canonicalCsvHeader(k), v])));
        if (!hdrs.length) {
          setParseError(msg("Could not detect CSV headers. Please use the downloaded template."));
          return;
        }
        if (rows.length > CSV_ROW_CAP) {
          setParseError(msg("This file has more than {max} rows. Split it into files of {max} rows or fewer and upload each one."));
          return;
        }
        setCsvHeaders(hdrs);
        setEditableRows(rows);
      } catch {
        setParseError(msg("Failed to parse CSV. Please use the downloaded template."));
      }
    };
    reader.onerror = () => { if (!cancelled) setParseError(msg("Could not read the file.")); };
    reader.readAsText(file);
    return () => { cancelled = true; };
  }, [file]);

  // Update a single cell
  function updateCell(rowIdx: number, col: string, value: string) {
    setEditableRows((prev) => {
      const next = [...prev];
      next[rowIdx] = { ...next[rowIdx], [col]: value };
      return next;
    });
  }

  // Set the same value for all rows in a column
  function updateColumn(col: string, value: string) {
    setEditableRows((prev) => prev.map((row) => ({ ...row, [col]: value })));
  }

  // Reconstruct CSV from edited rows and upload
  async function doUpload(rowsToUpload: Array<Record<string, string>>) {
    if (!rowsToUpload.length) return;
    setUploading(true);
    try {
      const headers = [...new Set([...csvHeaders, "programme_id", "batch_id"])];
      // A row's explicit destination wins; defaults apply only to unassigned rows.
      // Students take programme + batch; every other role takes the programme
      // only (seated as a programme member on the server).
      const withDestinations = rowsToUpload.map(row => {
        if (row.programme_id?.trim() || row.batch_id?.trim()) return row;
        const isStudent = row.role?.trim().toUpperCase() === "STUDENT";
        return isStudent
          ? { ...row, ...destination }
          : (destination.programme_id ? { ...row, programme_id: destination.programme_id } : row);
      });
      const csvContent = [
        headers.join(","),
        ...withDestinations.map((row) => headers.map((h) => csvEscape(row[h] ?? "")).join(",")),
      ].join("\n");
      const blob    = new Blob([csvContent], { type: "text/csv" });
      const newFile = new File([blob], file?.name ?? "upload.csv", { type: "text/csv" });
      const res     = await bulkUploadUsers(newFile);
      invalidate('users');
      setResult(res);
      onDone();
    } catch (err) {
      setResult({ created: 0, skipped: 0, errors: [err instanceof Error ? err.message : "Upload failed."], corrections: [], skippedRows: [] });
    } finally {
      setUploading(false);
    }
  }

  function downloadCredentials() {
    if (!result?.credentials?.length) return;
    const csvContent = "Name,Roll Number,Temporary Password\n" +
      result.credentials.map((c) => `"${c.name}","${c.rollNumber}","${c.tempPassword ?? ""}"`).join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = "opengrad_ug_credentials.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Per-row validation (recomputed on every render — instant, no state needed)
  const rowErrors  = editableRows.map((row) => getMissingFields(row));
  const readyCount = rowErrors.filter((e) => e.length === 0).length;
  const errorCount = rowErrors.filter((e) => e.length  > 0).length;
  const readyRows  = editableRows.filter((_, i) => rowErrors[i].length === 0);
  const hasData    = csvHeaders.length > 0 && editableRows.length > 0;

  // Geo resolution (runs only when state/district columns exist in CSV)
  const resolved = editableRows.map((r) => {
    const rs = resolveState(r.state ?? "");
    const state = rs.status === "exact" || rs.status === "corrected" ? rs.value : (r.state ?? "");
    const rd = resolveDistrict(state, r.district ?? "");
    const district = rd.status === "exact" || rd.status === "corrected" ? rd.value : (r.district ?? "");
    return { state, district, stateStatus: rs, districtStatus: rd };
  });
  const resolvedRows = editableRows.map((r, i) => ({ ...r, state: resolved[i].state, district: resolved[i].district }));
  const readyResolved = resolvedRows.filter((_, i) => rowErrors[i].length === 0);

  return (
    <div style={{ ...glassCard, padding: isMobile ? "20px" : 32, textAlign: "left", marginBottom: "24px", animation: "floatIn 0.4s cubic-bezier(0.16,1,0.3,1) forwards", opacity: 0, transform: "translateY(12px)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <p style={labelStyle}>{t("Bulk Upload Users")}</p>
        <button onClick={onClose} style={closeBtnStyle}>✕</button>
      </div>

      {/* Template download */}
      <a
        href={getUserTemplateUrl(templateRole === "COMMON" ? undefined : templateRole)}
        download={templateRole === "COMMON" ? "opengrad_users_template_common.csv" : `opengrad_users_template_${templateRole.toLowerCase()}.csv`}
        id="download-template-btn"
        style={{ ...primaryButton, display: "inline-flex", alignItems: "center", gap: "6px", textDecoration: "none", fontSize: "12px", padding: "10px 20px", background: "linear-gradient(135deg, #006d6c 0%, #034852 100%)" }}
      >
        {t("↓ Download Template CSV")}
      </a>

      <div style={{ marginTop: "14px" }}>
        <label style={formLabelStyle}>{t("Template Type")}</label>
        <select id="bulk-template-role" value={templateRole} onChange={(e) => setTemplateRole(e.target.value)} style={inputStyle}>
          <option value="COMMON">{t("Common (all roles)")}</option>
          {ALL_ROLES.map((r) => <option key={r.code} value={r.code}>{t(r.label)}</option>)}
        </select>
        <p style={{ margin: "8px 0 0", fontSize: "12px", color: "rgba(3,72,82,0.55)", lineHeight: 1.5 }}>
          {t.rich("Role templates hide irrelevant columns, but uploads can still mix roles as long as each row includes a valid {column}.", { column: <strong>role</strong> })}
        </p>
      </div>

      <div style={{ marginTop: 16 }}>
        <p style={formLabelStyle}>{t("Default programme")}</p>
        <StudentCreationDestination value={destination} onChange={setDestination} optional />
        <p style={{ fontSize: 12, color: "rgba(3,72,82,0.6)" }}>{t("Applies to every row with no programme_id. Students join the programme (and the initial batch, if chosen); staff are added as programme members. Each row may supply its own programme_id. With one available programme, the server can select it automatically for students.")}</p>
      </div>

      {/* File input */}
      <div style={{ marginTop: "20px" }}>
        <label htmlFor="bulk-csv-input" style={formLabelStyle}>{t("Upload CSV File")}</label>
        <input
          id="bulk-csv-input"
          type="file"
          accept=".csv"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); }}
          style={{ ...inputStyle, padding: "10px" }}
        />
      </div>

      {/* Parse error */}
      {parseError && (
        <div style={{ marginTop: "12px", padding: "10px 14px", borderRadius: "10px", background: "rgba(229,62,62,0.06)", border: "1px solid rgba(229,62,62,0.2)", fontSize: "12px", fontWeight: 600, color: "#c53030" }}>
          {t(parseError, { max: CSV_ROW_CAP })}
        </div>
      )}

      {/* ── Editable preview ─────────────────────────────── */}
      {hasData && (
        <div style={{ marginTop: "20px" }}>
          <p style={formLabelStyle}>{t("Preview & Edit")}</p>

          {/* Summary bar */}
          <div style={{
            display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap",
            padding: "12px 16px", borderRadius: "12px", marginBottom: "12px",
            background: errorCount > 0 ? "rgba(229,62,62,0.05)" : "rgba(10,190,98,0.06)",
            border: `1px solid ${errorCount > 0 ? "rgba(229,62,62,0.2)" : "rgba(10,190,98,0.2)"}`,
          }}>
            <span style={{ fontSize: "13px", fontWeight: 700, color: "#0abe62" }}>
              {t.n(readyCount, "✓ {count} row ready", "✓ {count} rows ready")}
            </span>
            {errorCount > 0 && (
              <span style={{ fontSize: "13px", fontWeight: 700, color: "#e53e3e" }}>
                {t.n(errorCount, "✗ {count} row have errors", "✗ {count} rows have errors")}
              </span>
            )}
            <div style={{ marginLeft: "auto", display: "flex", gap: "8px", alignItems: "center" }}>
              {errorCount > 0 ? (
                <>
                  <button
                    id="bulk-submit-btn"
                    onClick={() => void doUpload(readyResolved)}
                    disabled={uploading || readyCount === 0}
                    style={{ ...primaryButton, padding: "8px 16px", fontSize: "12px", opacity: uploading || readyCount === 0 ? 0.5 : 1, cursor: uploading || readyCount === 0 ? "not-allowed" : "pointer" }}
                  >
                    {uploading ? t("Uploading…") : t("Import Ready Rows ({count})", { count: readyCount })}
                  </button>
                  <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.5)", whiteSpace: "nowrap" }}>
                    {t("Fix all errors to import all")}
                  </span>
                </>
              ) : (
                <button
                  id="bulk-submit-btn"
                  onClick={() => void doUpload(resolvedRows)}
                  disabled={uploading}
                  style={{ ...primaryButton, padding: "8px 16px", fontSize: "12px", opacity: uploading ? 0.5 : 1, cursor: uploading ? "not-allowed" : "pointer" }}
                >
                  {uploading ? t("Uploading…") : t("Import All ({count})", { count: editableRows.length })}
                </button>
              )}
            </div>
          </div>

          {/* Editable table */}
          <div style={{ overflowX: "auto", borderRadius: "12px", border: "1px solid rgba(3,72,82,0.10)", background: "rgba(255,255,255,0.55)", maxHeight: "400px", overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-body)", fontSize: "12px", minWidth: "900px" }}>
              <thead style={{ position: "sticky", top: 0, zIndex: 1 }}>
                <tr style={{ background: "rgba(3,72,82,0.07)", textAlign: "left" }}>
                  {/* Status */}
                  <th style={{ padding: "9px 10px", width: "32px", borderBottom: "1px solid rgba(3,72,82,0.08)" }} />
                  {csvHeaders.map((h) => (
                    <th key={h} style={{ padding: "9px 10px", borderBottom: "1px solid rgba(3,72,82,0.08)", color: "rgba(3,72,82,0.7)", textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "10px", whiteSpace: "nowrap", fontWeight: 700 }}>
                      {CSV_FIELD_LABELS[h] ? t(CSV_FIELD_LABELS[h]) : h}
                    </th>
                  ))}
                  {/* Errors */}
                  <th style={{ padding: "9px 10px", borderBottom: "1px solid rgba(3,72,82,0.08)", color: "rgba(3,72,82,0.5)", fontSize: "10px", whiteSpace: "nowrap", minWidth: "120px" }}>
                    {t("ERRORS")}
                  </th>
                </tr>
                {/* Bulk-set row */}
                <tr style={{ background: "rgba(0,109,108,0.04)", borderBottom: "1px solid rgba(3,72,82,0.08)" }}>
                  <td />
                  {csvHeaders.map((col) => {
                    if (BULK_EDIT_EXCLUDED.has(col)) {
                      return <td key={col} style={{ padding: "4px 6px" }} />;
                    }
                    const isDropRole = col === "role";
                    const isDropProg = col === "programme_type";
                    const isDropState = col === "state";
                    const isDropSchool = col === "school_name";
                    if (isDropRole) {
                      return (
                        <td key={col} style={{ padding: "4px 6px" }}>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value === "__CLEAR__") {
                                updateColumn(col, "");
                              } else if (e.target.value) {
                                updateColumn(col, e.target.value);
                              }
                              e.target.value = "";
                            }}
                            style={bulkInputStyle}
                          >
                            <option value="">{t("Set all…")}</option>
                            <option value="__CLEAR__">{t("— Clear all —")}</option>
                            {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{t(roleLabel(r))}</option>)}
                          </select>
                        </td>
                      );
                    }
                    if (isDropProg) {
                      return (
                        <td key={col} style={{ padding: "4px 6px" }}>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value === "__CLEAR__") {
                                updateColumn(col, "");
                              } else if (e.target.value) {
                                updateColumn(col, e.target.value);
                              }
                              e.target.value = "";
                            }}
                            style={bulkInputStyle}
                          >
                            <option value="">{t("Set all…")}</option>
                            <option value="__CLEAR__">{t("— Clear all —")}</option>
                            {PROGRAMME_KINDS.map((k) => (
                              <option key={k.value} value={k.value}>{k.label}</option>
                            ))}
                          </select>
                        </td>
                      );
                    }
                    if (isDropState) {
                      return (
                        <td key={col} style={{ padding: "4px 6px" }}>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value === "__CLEAR__") {
                                updateColumn(col, "");
                              } else if (e.target.value) {
                                updateColumn(col, e.target.value);
                              }
                              e.target.value = "";
                            }}
                            style={bulkInputStyle}
                          >
                            <option value="">{t("Set all…")}</option>
                            <option value="__CLEAR__">{t("— Clear all —")}</option>
                            {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                          </select>
                        </td>
                      );
                    }
                    if (isDropSchool) {
                      return (
                        <td key={col} style={{ padding: "4px 6px" }}>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              if (e.target.value === "__CLEAR__") {
                                updateColumn(col, "");
                              } else if (e.target.value) {
                                updateColumn(col, e.target.value);
                              }
                              e.target.value = "";
                            }}
                            style={bulkInputStyle}
                          >
                            <option value="">{t("Set all…")}</option>
                            <option value="__CLEAR__">{t("— Clear all —")}</option>
                            {schools.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
                          </select>
                        </td>
                      );
                    }
                    return (
                      <td key={col} style={{ padding: "4px 6px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
                          <input
                            type="text"
                            placeholder={t("Set all…")}
                            value={bulkInputs[col] ?? ""}
                            onChange={(e) => setBulkInputs((prev) => ({ ...prev, [col]: e.target.value }))}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                const val = (bulkInputs[col] ?? "").trim();
                                if (val) {
                                  updateColumn(col, val);
                                  setBulkInputs((prev) => ({ ...prev, [col]: "" }));
                                }
                              }
                            }}
                            style={{ ...bulkInputStyle, flex: 1 }}
                          />
                          <button
                            type="button"
                            title={t("Clear column")}
                            onClick={() => {
                              updateColumn(col, "");
                              setBulkInputs((prev) => ({ ...prev, [col]: "" }));
                            }}
                            style={{ flexShrink: 0, background: "none", border: "none", cursor: "pointer", color: "rgba(3,72,82,0.4)", fontSize: "13px", lineHeight: 1, padding: "0 2px", fontWeight: 700 }}
                          >×</button>
                        </div>
                      </td>
                    );
                  })}
                  <td />
                </tr>
              </thead>
              <tbody>
                {editableRows.map((row, rowIdx) => {
                  const missing  = rowErrors[rowIdx];
                  const hasError = missing.length > 0;
                  return (
                    <tr key={rowIdx} style={{ borderBottom: "1px solid rgba(3,72,82,0.06)", background: hasError ? "rgba(229,62,62,0.02)" : "transparent" }}>
                      {/* Row status icon */}
                      <td style={{ padding: "6px 8px", textAlign: "center", verticalAlign: "middle" }}>
                        <span title={hasError ? t("Missing: {fields}", { fields: missing.map((m) => t(m)).join(", ") }) : t("Row is valid")} style={{ fontSize: "13px", cursor: "default" }}>
                          {hasError ? "⚠️" : "✅"}
                        </span>
                      </td>

                      {/* Data cells */}
                      {csvHeaders.map((col) => {
                        const val        = row[col] ?? "";
                        const required   = isCellRequired(row, col);
                        const cellErr    = required && !val.trim();
                        const isDropRole = col === "role";
                        const isDropProg = col === "programme_type";
                        const isDropState = col === "state";
                        const isDropSchool = col === "school_name";
                        const tooltipMsg = cellErr ? t("Required for {role}", { role: (row.role ?? t("this role")).toUpperCase() || t("all roles") }) : undefined;

                        const cellBase: React.CSSProperties = {
                          padding: "4px 6px",
                          verticalAlign: "middle",
                          borderBottom: "none",
                        };

                        const controlBase: React.CSSProperties = {
                          width: "100%",
                          padding: "5px 7px",
                          borderRadius: "6px",
                          fontFamily: "var(--font-body)",
                          fontSize: "12px",
                          color: "#034852",
                          background: cellErr ? "rgba(229,62,62,0.04)" : "transparent",
                          border: cellErr ? "1.5px solid #e53e3e" : "1px solid transparent",
                          outline: "none",
                          boxSizing: "border-box" as const,
                          minWidth: isDropRole ? "160px" : isDropProg ? "100px" : "90px",
                          cursor: "text",
                        };

                        const geoRes = col === "state" ? resolved[rowIdx].stateStatus
                                     : col === "district" ? resolved[rowIdx].districtStatus : null;

                        return (
                          <td key={col} style={cellBase} title={tooltipMsg}>
                            {isDropRole ? (
                              <select
                                value={val}
                                onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                style={{ ...controlBase, cursor: "pointer" }}
                              >
                                <option value="">—</option>
                                {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{t(roleLabel(r))}</option>)}
                              </select>
                            ) : isDropProg ? (
                              <select
                                value={val}
                                onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                style={{ ...controlBase, cursor: "pointer", minWidth: "80px" }}
                              >
                                <option value="">—</option>
                                {PROGRAMME_KINDS.map((k) => (
                                  <option key={k.value} value={k.value}>{k.label}</option>
                                ))}
                              </select>
                            ) : isDropState ? (
                              geoRes && geoRes.status === "ambiguous" && geoRes.candidates ? (
                                <select
                                  value={val}
                                  onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                  style={{ ...controlBase, cursor: "pointer", border: cellErr ? "1.5px solid #e53e3e" : "1.5px solid #b7791f" }}
                                >
                                  <option value={val}>{t("{value} (keep)", { value: val })}</option>
                                  {geoRes.candidates.map((c) => <option key={c} value={c}>{c}</option>)}
                                </select>
                              ) : (
                                <>
                                  <select
                                    value={geoRes && geoRes.status === "corrected" ? geoRes.value : val}
                                    onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                    style={{ ...controlBase, cursor: "pointer", border: cellErr ? "1.5px solid #e53e3e" : (geoRes && geoRes.status === "corrected" ? "1.5px solid #0abe62" : "1px solid transparent") }}
                                  >
                                    <option value="">—</option>
                                    {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                                    {val && !STATES.some(s => s.value === val) && geoRes?.status !== "corrected" && <option value={val}>{t("{value} (invalid)", { value: val })}</option>}
                                  </select>
                                  {geoRes && geoRes.status === "corrected" && (
                                    <span style={{ display: "block", fontSize: "10px", color: "#0abe62", fontWeight: 600 }}>{val} → {geoRes.value}</span>
                                  )}
                                </>
                              )
                            ) : geoRes && geoRes.status === "ambiguous" && geoRes.candidates ? (
                              <select
                                value={val}
                                onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                style={{ ...controlBase, cursor: "pointer", border: cellErr ? "1.5px solid #e53e3e" : "1.5px solid #b7791f" }}
                              >
                                <option value={val}>{t("{value} (keep)", { value: val })}</option>
                                {geoRes.candidates.map((c) => <option key={c} value={c}>{c}</option>)}
                              </select>
                            ) : geoRes && geoRes.status === "corrected" ? (
                              <>
                                <input
                                  type="text"
                                  aria-label={col}
                                  value={val}
                                  onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                  style={{ ...controlBase, border: cellErr ? "1.5px solid #e53e3e" : "1.5px solid #0abe62" }}
                                  placeholder={cellErr ? t("Required") : ""}
                                />
                                <span style={{ display: "block", fontSize: "10px", color: "#0abe62", fontWeight: 600 }}>{val} → {geoRes.value}</span>
                              </>
                            ) : isDropSchool ? (
                              <select
                                value={val}
                                onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                style={{ ...controlBase, cursor: "pointer", maxWidth: "200px" }}
                              >
                                <option value="">—</option>
                                {schools.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
                                {val && !schools.some(s => s.name === val) && <option value={val}>{t("{value} (invalid)", { value: val })}</option>}
                              </select>
                            ) : (
                              <input
                                type="text"
                                aria-label={col}
                                value={val}
                                onChange={(e) => updateCell(rowIdx, col, e.target.value)}
                                style={controlBase}
                                placeholder={cellErr ? t("Required") : ""}
                              />
                            )}
                          </td>
                        );
                      })}

                      {/* Error summary cell */}
                      <td style={{ padding: "6px 10px", verticalAlign: "middle", minWidth: "120px" }}>
                        {missing.length > 0 && (
                          <span style={{ fontSize: "11px", color: "#e53e3e", fontWeight: 600, lineHeight: 1.4, display: "block" }}>
                            {t("Missing: {fields}", { fields: missing.map((m) => t(m)).join(", ") })}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p style={{ margin: "8px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.45)" }}>
            {t.n(editableRows.length, "{count} row loaded. Click any cell to edit. Use the header row to bulk-set a column — press Enter to apply text fields.", "{count} rows loaded. Click any cell to edit. Use the header row to bulk-set a column — press Enter to apply text fields.")}
          </p>
        </div>
      )}

      {/* Results */}
      {result && (
        <div style={{ marginTop: "20px", padding: "16px", borderRadius: "12px", background: "rgba(3,72,82,0.04)" }}>
          <p style={{ fontWeight: 700, color: "#034852", fontSize: "15px" }}>
            {t("✅ {created} created", { created: t.n(result.created, "{count} user", "{count} users") })}
            {result.skipped > 0 && <>, ⚠️ {t("{count} skipped", { count: result.skipped })}</>}
          </p>
          {result.errors.length > 0 && (
            <ul style={{ marginTop: "10px", paddingLeft: "20px", fontSize: "12px", color: "#e53e3e", lineHeight: 1.8 }}>
              {result.errors.map((err, i) => <li key={i}>{t(err)}</li>)}
            </ul>
          )}
          {result.corrections.length > 0 && (
            <details style={{ marginTop: "8px" }}>
              <summary style={{ fontSize: "12px", color: "#0abe62", fontWeight: 700, cursor: "pointer" }}>
                {t.n(result.corrections.length, "{count} auto-correction", "{count} auto-corrections")}
              </summary>
              <ul style={{ margin: "6px 0 0", paddingLeft: "20px", fontSize: "11px", color: "#0a7d4a", lineHeight: 1.7 }}>
                {result.corrections.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            </details>
          )}
          {result.skippedRows.length > 0 && (
            <button onClick={() => downloadErroredUsersCsv(result, csvHeaders)} style={{ ...primaryButton, marginTop: "10px", padding: "8px 16px", fontSize: "12px", background: "linear-gradient(135deg, #e53e3e 0%, #c53030 100%)" }}>
              {t.n(result.skippedRows.length, "↓ Download {count} errored row", "↓ Download {count} errored rows")}
            </button>
          )}
          {result.credentials?.some((c) => c.tempPassword) && (
            <div style={{ marginTop: "16px", padding: "12px", background: "rgba(10,190,98,0.08)", borderRadius: "8px" }}>
              <p style={{ fontSize: "13px", color: "#034852", marginBottom: "8px", fontWeight: 600 }}>
                {t("Some UG students were created with temporary passwords.")}
              </p>
              <button
                onClick={downloadCredentials}
                style={{ ...primaryButton, padding: "8px 16px", fontSize: "12px", background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)" }}
              >
                {t("↓ Download Credentials CSV")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────


function StatusBadge({ status }: { status: string }) {
  const t = useT();
  const isActive = status === "ACTIVE";
  return (
    <span style={{ display: "inline-block", padding: "3px 10px", borderRadius: "100px", fontSize: "10px", fontWeight: 700, letterSpacing: "0.06em", background: isActive ? "rgba(10,190,98,0.12)" : "rgba(220,38,38,0.10)", color: isActive ? "#0abe62" : "#dc2626" }}>
      {t(status)}
    </span>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  const isMobile = useIsMobile(640);
  return (
    <div style={{
      display: "grid",
      gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
      gap: "12px",
    }}>
      {children}
    </div>
  );
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} style={formLabelStyle}>{label}</label>
      {children}
    </div>
  );
}

function LoadingState() {
  const t = useT();
  return (
    <div style={{ minHeight: "40vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={glassCard}>
        <p style={labelStyle}>{t("Loading")}</p>
        <p style={{ marginTop: "12px", fontSize: "22px", fontWeight: 700, color: "#034852" }}>{t("Fetching users")}</p>
        <p style={{ ...subtitleStyle, marginTop: "8px" }}>{t("Loading user records…")}</p>
      </div>
    </div>
  );
}

// ── Styles ─────────────────────────────────────────────────────

function hoverIn(e: React.MouseEvent<HTMLButtonElement>) {
  e.currentTarget.style.transform = "translateY(-2px)";
  e.currentTarget.style.boxShadow = "0 12px 20px rgba(10,190,98,0.3)";
}

function hoverOut(e: React.MouseEvent<HTMLButtonElement>) {
  e.currentTarget.style.transform = "translateY(0)";
  e.currentTarget.style.boxShadow = "0 8px 16px rgba(10,190,98,0.2)";
}

const glassCard: React.CSSProperties = {
  background: "#ffffff",
  border: "1px solid rgba(3,72,82,0.08)",
  borderRadius: "24px",
  padding: "32px",
  textAlign: "center",
  boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
};

const labelStyle: React.CSSProperties = { fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.28em", color: "#209379" };
const titleStyle: React.CSSProperties = { fontFamily: "var(--font-heading)", fontSize: "22px", fontWeight: 700, color: "#034852" };
const subtitleStyle: React.CSSProperties = { fontSize: "14px", color: "rgba(3,72,82,0.6)" };

const primaryButton: React.CSSProperties = {
  padding: "12px 24px", border: "none", borderRadius: "12px",
  background: "linear-gradient(135deg, #0abe62 0%, #006d6c 100%)",
  color: "#ffffff", fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: "14px",
  cursor: "pointer", boxShadow: "0 8px 16px rgba(10,190,98,0.2)",
  transition: "all 280ms cubic-bezier(0.16,1,0.3,1)", whiteSpace: "nowrap",
};

const closeBtnStyle: React.CSSProperties = {
  background: "none", border: "none", fontSize: "18px", color: "rgba(3,72,82,0.5)",
  cursor: "pointer", padding: "4px 8px", borderRadius: "8px",
};

const formLabelStyle: React.CSSProperties = {
  display: "block", fontSize: "11px", fontWeight: 600, textTransform: "uppercase",
  letterSpacing: "0.05em", color: "rgba(3,72,82,0.7)", marginBottom: "6px",
};

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "12px 16px", background: "rgba(0,0,0,0.04)",
  border: "1px solid rgba(0,0,0,0.12)", borderRadius: "12px", color: "#034852",
  fontFamily: "var(--font-body)", fontSize: "14px", outline: "none",
};

const bulkInputStyle: React.CSSProperties = {
  width: "100%", padding: "4px 7px", borderRadius: "6px",
  fontFamily: "var(--font-body)", fontSize: "11px", color: "#034852",
  background: "rgba(0,109,108,0.06)", border: "1px solid rgba(3,72,82,0.2)",
  outline: "none", boxSizing: "border-box" as const,
};

const thStyle: React.CSSProperties = {
  padding: "14px 20px", textAlign: "left", fontSize: "11px", fontWeight: 700,
  textTransform: "uppercase", letterSpacing: "0.08em", color: "#209379",
  background: "rgba(32,147,121,0.04)",
};

const tdStyle: React.CSSProperties = {
  padding: "12px 20px", textAlign: "left", color: "rgba(3,72,82,0.75)", fontSize: "13px",
};

// ── Assign Batch Modal ─────────────────────────────────────────

function AssignBatchModal({
  student,
  onClose,
}: {
  student: SafeUser;
  onClose: () => void;
}) {
  const t = useT();
  const invalidate = useInvalidate();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    getBatches("ACTIVE")
      .then(setBatches)
      .catch(() => setBatches([]))
      .finally(() => setBatchesLoading(false));
  }, []);

  const filtered = batches.filter((b) =>
    [b.name, b.school_name].some((v) => (v ?? "").toLowerCase().includes(search.toLowerCase()))
  );

  async function handleAssign() {
    if (!selectedBatchId) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await addBatchMembers(selectedBatchId, [student.id]);
      invalidate('batches', 'enrolment');
      if (result.enrolled === 0) {
        setError(msg("Student is already in this batch."));
      } else {
        setSuccess(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Failed to add to batch."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div
        onClick={onClose}
        style={{ position: "fixed", inset: 0, background: "rgba(3,72,82,0.25)", backdropFilter: "blur(4px)", zIndex: 50 }}
      />
      <div style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: "min(500px, 92vw)", zIndex: 51 }}>
        <div style={{
          background: "#ffffff",
          border: "1px solid rgba(255,255,255,0.3)", borderRadius: "24px", padding: "32px",
          boxShadow: "0 8px 24px rgba(0,0,0,0.14)",
          opacity: 0, transform: "translateY(12px)",
          animation: "floatIn 0.35s cubic-bezier(0.16,1,0.3,1) forwards",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "20px" }}>
            <div>
              <p style={labelStyle}>{t("Add to Batch")}</p>
              <h3 style={{ ...titleStyle, fontSize: "18px", margin: "4px 0 2px" }}>{student.name}</h3>
              <p style={{ fontSize: "12px", color: "rgba(3,72,82,0.5)", margin: 0 }}>
                {student.programme_type ?? t("No programme")} · {student.email ?? student.roll_number ?? "—"}
              </p>
            </div>
            <button onClick={onClose} style={closeBtnStyle}>✕</button>
          </div>

          {success ? (
            <div>
              <div style={{
                background: "rgba(10,190,98,0.08)", border: "1px solid rgba(10,190,98,0.25)",
                borderRadius: "12px", padding: "20px", textAlign: "center", marginBottom: "20px",
              }}>
                <p style={{ fontSize: "28px", margin: "0 0 8px" }}>✅</p>
                <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, color: "#034852", fontSize: "16px", margin: 0 }}>
                  {t("Added to batch")}
                </p>
                <p style={{ fontSize: "13px", color: "rgba(3,72,82,0.6)", margin: "6px 0 0" }}>
                  {t("All batch content (courses, bundles, tests) is now assigned to this student.")}
                </p>
              </div>
              <button onClick={onClose} style={{ ...primaryButton, width: "100%" }}>{t("Done")}</button>
            </div>
          ) : (
            <>
              <input
                type="text"
                autoFocus
                aria-label={t("Search batches")}
                placeholder={t("Search batches…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ ...inputStyle, marginBottom: "12px" }}
              />

              <div style={{ maxHeight: "240px", overflowY: "auto", border: "1px solid rgba(3,72,82,0.1)", borderRadius: "14px", marginBottom: "16px" }}>
                {batchesLoading ? (
                  <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>{t("Loading batches…")}</p>
                ) : filtered.length === 0 ? (
                  <p style={{ padding: "20px", textAlign: "center", color: "rgba(3,72,82,0.5)", fontSize: "13px" }}>
                    {search ? t("No batches match your search.") : t("No active batches available.")}
                  </p>
                ) : (
                  filtered.map((batch) => {
                    const active = selectedBatchId === batch.id;
                    return (
                      <div
                        key={batch.id}
                        onClick={() => { setSelectedBatchId(batch.id); setError(null); }}
                        style={{
                          padding: "12px 16px", cursor: "pointer",
                          background: active ? "rgba(10,190,98,0.08)" : "transparent",
                          borderLeft: active ? "3px solid #0abe62" : "3px solid transparent",
                          transition: "all 150ms ease",
                          display: "flex", justifyContent: "space-between", alignItems: "center",
                        }}
                      >
                        <div>
                          <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852" }}>{batch.name}</p>
                          <p style={{ margin: "2px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>
                            {batch.school_name ?? t("Independent")} · {t.n(batch.member_count, "{count} student", "{count} students")} · {t.n(batch.course_count + batch.bundle_count + batch.test_count, "{count} item", "{count} items")}
                          </p>
                        </div>
                        {active && <span style={{ fontSize: "16px", color: "#0abe62" }}>✓</span>}
                      </div>
                    );
                  })
                )}
              </div>

              {error && (
                <p style={{ fontSize: "13px", color: "#e53e3e", fontWeight: 600, marginBottom: "12px" }}>{t(error)}</p>
              )}

              <div style={{ display: "flex", gap: "10px" }}>
                <button onClick={onClose} style={{ ...primaryButton, flex: 1, background: "rgba(3,72,82,0.07)", color: "#034852", boxShadow: "none" }}>
                  {t("Cancel")}
                </button>
                <button
                  onClick={() => void handleAssign()}
                  disabled={!selectedBatchId || submitting}
                  style={{ ...primaryButton, flex: 2, opacity: (!selectedBatchId || submitting) ? 0.5 : 1 }}
                >
                  {submitting ? t("Adding…") : t("Add to Batch")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

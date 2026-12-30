"use client";

import { useEffect, useState } from "react";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useT } from "@/lib/i18n";
import { msg, type Message } from "@/lib/i18n/core";
import { usePermissions } from "@/hooks/use-permission";
import { EntityLink } from "../programmes/_components/entity-link";
import { PERM, STUDENT_PROFILE_PERMISSIONS } from "@/lib/permissions";
import {
  getPasswordResetRequests,
  approvePasswordResetRequest,
  rejectPasswordResetRequest,
  type PasswordResetRequest,
} from "@/lib/api";

export default function PasswordResetsPage() {
  const t = useT();
  const { isLoading: userLoading } = useCurrentUser();
  const { has, isLoading: permissionsLoading } = usePermissions();
  const [requests, setRequests] = useState<PasswordResetRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Message | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");

  const isAuthLoading = userLoading || permissionsLoading;
  const canView = has(PERM.password_resets.view) && has(PERM.students.view);
  const canManage = canView && has(PERM.password_resets.manage);

  useEffect(() => {
    setRequests([]);
    setNotice(null);
    setError(null);
    setApprovingId(null);
    setNewPassword("");
    if (isAuthLoading || !canView) return;
    let cancelled = false;
    setLoading(true);
    getPasswordResetRequests()
      .then((rows) => { if (!cancelled) setRequests(rows); })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : msg("Failed to load.")); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [isAuthLoading, canView]);

  async function handle(action: "approve" | "reject", req: PasswordResetRequest) {
    if (!canManage) return;
    setActionId(req.id);
    setError(null);
    setNotice(null);
    try {
      if (action === "approve") {
        await approvePasswordResetRequest(req.id, newPassword);
        setNotice(
          [msg("Approved. Share the new password with {name} offline — they sign in with their roll number and this password."), { name: req.student_name }],
        );
        setApprovingId(null);
        setNewPassword("");
      } else {
        await rejectPasswordResetRequest(req.id);
        setNotice([msg("Rejected request from {name}."), { name: req.student_name }]);
      }
      setRequests((prev) => prev.filter((r) => r.id !== req.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("Action failed."));
    } finally {
      setActionId(null);
    }
  }

  if (isAuthLoading) return null;
  if (!canView) {
    return (
      <div className="p-8 text-sm text-black/70">
        {t("You do not have access to password reset requests.")}
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8 max-w-3xl">
      <h1 className="text-xl font-bold mb-1">{t("Password Reset Requests")}</h1>

      {notice && (
        <p role="status" className="mb-4 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {t(...notice)}
        </p>
      )}
      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-red-400/50 bg-red-50 px-4 py-3 text-sm text-red-700">
          {t(error)}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-black/60">{t("Loading…")}</p>
      ) : requests.length === 0 ? (
        <p className="text-sm text-black/60">{t("No pending requests.")}</p>
      ) : (
        <ul className="space-y-3">
          {requests.map((req) => (
            <li
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-3"
            >
              <div>
                <p className="text-sm font-semibold text-zinc-900">
                  <EntityLink href={`/dashboard/students/${req.user_id}`} permissions={STUDENT_PROFILE_PERMISSIONS} requiredPermissions={[PERM.students.view]}>{req.student_name}</EntityLink>{" "}
                  <span className="font-normal text-zinc-500">({req.roll_number})</span>
                </p>
                <p className="text-xs text-zinc-500">
                  {req.school_name ?? t("No school")} ·{" "}
                  {new Date(req.created_at).toLocaleString(t.dateLocale())}
                </p>
              </div>
              {canManage && (
                <div className="flex flex-wrap gap-2 items-center">
                  {approvingId === req.id ? (
                    <>
                      <input
                        type="text"
                        placeholder={t("New password (min 8 characters)")}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
                      />
                      <button
                        type="button"
                        disabled={actionId === req.id || newPassword.length < 8}
                        onClick={() => handle("approve", req)}
                        className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                      >
                        {t("Set password")}
                      </button>
                      <button
                        type="button"
                        onClick={() => { setApprovingId(null); setNewPassword(""); }}
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                      >
                        {t("Cancel")}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={actionId === req.id}
                        onClick={() => { setApprovingId(req.id); setNewPassword(""); }}
                        className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                      >
                        {t("Approve")}
                      </button>
                      <button
                        type="button"
                        disabled={actionId === req.id}
                        onClick={() => handle("reject", req)}
                        className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 cursor-pointer"
                      >
                        {t("Reject")}
                      </button>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

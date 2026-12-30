"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useClerk } from "@clerk/nextjs";
import { LogOut, Menu, UserRound } from "lucide-react";
import { clearUserCache, useCurrentUser } from "@/hooks/use-current-user";
import { clearStoredAuthToken, isClerkMode } from "@/lib/auth-session";
import { roleLabel } from "@/lib/labels";
import { useT } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime/use-realtime";
import { registerServiceWorker } from "@/lib/push/register-sw";
import LanguageSwitcher from "@/components/language-switcher";
import NotificationBell from "@/components/NotificationBell";
import ReportBugButton from "./ReportBugButton";

function initials(name: string): string {
  return name
    .split(" ")
    .map((w) => w[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

// ── Component ────────────────────────────────────────────────────────────────

export default function DashboardTopbar({
  onMenuClick,
}: {
  onMenuClick?: () => void;
}) {
  const { data } = useCurrentUser();
  const router = useRouter();
  const clerk = useClerk();
  const t = useT();

  const userId   = data?.user?.id      ?? "";
  const userName = data?.user?.fullName ?? "";
  const roleName = roleLabel(data?.role?.name);
  // Students have their own profile surface; the staff page 404s them.
  const canOpenStaffProfile = !!data?.role?.name && roleLabel(data.role.name) !== "Student";

  // One SSE stream per authenticated user: pushes notification/announcement
  // change signals → invalidates the relevant React Query caches (replaces 30s
  // polling). Gated on having a user so it never opens pre-auth.
  useRealtime(Boolean(userId));

  // Register the push service worker once authenticated. Idempotent — rolls out
  // an updated /sw.js to existing subscribers. Subscription itself is opt-in,
  // gated behind an explicit click in the bell menu.
  useEffect(() => {
    if (userId) void registerServiceWorker();
  }, [userId]);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  async function handleSignOut() {
    // Sign out first so any in-flight refetch loses its token and can't
    // re-populate the cache with the previous user's data. Then AWAIT the
    // cache wipe so IDB is empty before the next user's useCurrentUser
    // mounts and the persister tries to restore.
    if (isClerkMode()) {
      await clerk.signOut();
    } else {
      clearStoredAuthToken();
    }
    await clearUserCache();
    router.replace("/");
  }

  return (
    <header className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-6 sm:px-8 sticky top-0 z-20 shadow-sm">
      {/* Left — hamburger on mobile */}
      <button
        type="button"
        onClick={onMenuClick}
        className="lg:hidden -ml-1 rounded-md p-2 text-gray-500 hover:bg-gray-100"
        aria-label={t("Open sidebar")}
      >
        <Menu size={20} />
      </button>
      <div className="hidden lg:block" />

      {/* Right — bug report + notification bell + avatar */}
      <div className="flex items-center gap-3">
        <ReportBugButton />

        {userId && <NotificationBell />}

        {userName && (
          <div ref={menuRef} className="relative">
            <button
              id="topbar-profile-btn"
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              title={userName}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--teal)] text-xs font-bold text-white select-none hover:bg-[var(--dark-teal)] transition-colors cursor-pointer"
            >
              {initials(userName)}
            </button>

            {menuOpen && (
              <div
                className="absolute right-0 top-full mt-2 w-52 rounded-lg border border-gray-200 bg-white py-1 shadow-lg z-30"
              >
                <div className="border-b border-gray-100 px-4 py-2.5">
                  <p className="truncate text-sm font-semibold text-gray-800">
                    {userName}
                  </p>
                  {roleName && (
                    <p className="truncate text-xs text-gray-500">{t(roleName)}</p>
                  )}
                </div>
                <LanguageSwitcher className="px-4 py-2" />
                <div role="menu">
                {canOpenStaffProfile && (
                  <Link
                    href="/dashboard/user-management/me"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900"
                  >
                    <UserRound size={16} aria-hidden="true" />
                    {t("My profile")}
                  </Link>
                )}
                <button
                  id="topbar-sign-out-btn"
                  type="button"
                  role="menuitem"
                  onClick={handleSignOut}
                  className="flex w-full items-center gap-2 px-4 py-2.5 text-sm font-medium text-gray-600 transition-colors hover:bg-red-50 hover:text-red-600"
                >
                  <LogOut size={16} aria-hidden="true" />
                  {t("Sign Out")}
                </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

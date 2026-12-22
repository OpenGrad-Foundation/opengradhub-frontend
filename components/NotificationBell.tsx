"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import {
  markAllNotificationsRead,
  markAllAnnouncementsRead,
} from "@/lib/api";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInboxFeed, useInboxUnreadCount, type InboxItem } from "@/lib/queries/inbox";
import { useMarkAnnouncementRead } from "@/lib/queries/announcements";
import { useClearAll, useMarkNotificationRead } from "@/lib/queries/notifications";
import { useInvalidate } from "@/lib/mutations/invalidation";
import { computeInboxToasts, latestTimestamp, DROPDOWN_CAP } from "@/lib/inbox-toast";
import { notificationRoute } from "@/lib/notification-routes";
import { usePush } from "@/lib/push/use-push";
import WidgetError from "@/components/dashboard/primitives/WidgetError";
import { useT } from "@/lib/i18n";
import { english, type Translate } from "@/lib/i18n/core";

// ── Type icon map ──────────────────────────────────────────────

function itemIcon(item: InboxItem): string {
  if (item.source === "announcement") return "📢";
  const type = item.type;
  if (type.includes("assignment") || type.includes("ASSIGNMENT")) return "📝";
  if (type.includes("live")       || type.includes("LIVE"))       return "🎥";
  if (type.includes("grade")      || type.includes("GRADE"))      return "✅";
  if (type.includes("announce")   || type.includes("ANNOUNCE"))   return "📢";
  if (type.includes("warning")    || type.includes("WARNING"))    return "⚠️";
  return "🔔";
}

function relativeTime(iso: string, t: Translate = english): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min  = Math.floor(diff / 60_000);
  const hrs  = Math.floor(min  / 60);
  const days = Math.floor(hrs  / 24);
  if (min  < 1)  return t("Just now");
  if (min  < 60) return t("{min}m ago", { min });
  if (hrs  < 24) return t("{hrs}h ago", { hrs });
  return t("{days}d ago", { days });
}

// ── Toast baseline persistence ─────────────────────────────────

/**
 * The baseline lives in sessionStorage, keyed by user, so it survives the topbar
 * unmounting and remounting across routes. Without that, every remount started
 * from a blank baseline and re-toasted whatever was already sitting unread —
 * which is how a weeks-old "Welcome to OpenGrad LMS" reappeared at random.
 *
 * sessionStorage and not localStorage: a fresh browser session SHOULD re-baseline
 * (the user is starting over), and the per-user key means a second person
 * signing in on the same tab does not inherit the first one's baseline.
 */
function baselineKey(userId: string | undefined): string | null {
  return userId ? `og:inbox-toast-baseline:${userId}` : null;
}

function readBaseline(key: string | null): string | null {
  if (!key) return null;
  try { return window.sessionStorage.getItem(key); } catch { return null; }
}

function writeBaseline(key: string | null, value: string): void {
  if (!key) return;
  try { window.sessionStorage.setItem(key, value); } catch { /* private mode — in-memory ref still works */ }
}

// ── Component ──────────────────────────────────────────────────

export default function NotificationBell() {
  const t = useT();
  const unread = useInboxUnreadCount();
  const count = unread.data?.count ?? 0;
  const invalidate = useInvalidate();
  const router = useRouter();

  // Unified feed: announcements + notifications, same source as the badge count
  // and the /dashboard/inbox page. Counting one set but listing another is what
  // produced "ghost" badges — a non-zero count with nothing unread to click.
  const { data: currentUser } = useCurrentUser();
  const roleCode = currentUser?.role?.code ?? "";
  const feed = useInboxFeed({ role: roleCode });
  const { items, isLoading, isSettled } = feed;
  const markAnnRead   = useMarkAnnouncementRead();
  const markNotifRead = useMarkNotificationRead();
  const clearAll      = useClearAll();

  const push = usePush();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // ── Toasts for genuinely new items ───────────────────────────
  //
  // Baseline = the newest created_at already accounted for. Anything at or older
  // than it is backlog and never toasts, however it arrives: a late-resolving
  // second query, a cache rehydration, a remount on another route. See
  // lib/inbox-toast.ts for why the old id-based baseline could not do this.
  const userId = currentUser?.user?.id;
  const storeKey = baselineKey(userId);
  const baselineRef = useRef<string | undefined>(undefined);

  // A different user in the same tab must not inherit the previous baseline.
  const baselineOwnerRef = useRef<string | undefined>(undefined);
  if (baselineOwnerRef.current !== userId) {
    baselineOwnerRef.current = userId;
    baselineRef.current = undefined;
  }

  // The toast effect must not re-run when the language changes, so it reads the
  // translator through a ref instead of depending on it.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  useEffect(() => {
    // Never baseline off a half-loaded feed — that is the whole bug.
    if (!isSettled) return;

    if (baselineRef.current === undefined) {
      const stored = readBaseline(storeKey);
      // First settle of this session: whatever is already here is backlog, not
      // news. Record it and toast nothing.
      baselineRef.current = stored ?? latestTimestamp(items) ?? new Date(0).toISOString();
      if (!stored) {
        writeBaseline(storeKey, baselineRef.current);
        return;
      }
    }

    const { toasts, overflow } = computeInboxToasts(items, baselineRef.current);
    const total = toasts.length + overflow;

    toasts.forEach(item => {
      toast(item.title, {
        description: item.body,
        icon: itemIcon(item),
      });
    });

    // One control that clears the whole stack. A burst of four toasts is four
    // dismiss clicks otherwise, and sonner has no built-in "close all".
    if (total > 1) {
      toast(
        overflow > 0
          ? tRef.current.n(overflow, "{count} more new notification", "{count} more new notifications")
          : tRef.current("{total} new notifications", { total }),
        {
          description: tRef.current("Open your inbox to see all of them."),
          icon: "🔔",
          duration: 10_000,
          action: { label: tRef.current("Dismiss all"), onClick: () => toast.dismiss() },
        },
      );
    }

    const newest = latestTimestamp(items);
    if (newest && newest > baselineRef.current) {
      baselineRef.current = newest;
      writeBaseline(storeKey, newest);
    }
  }, [isSettled, items, storeKey]);

  function handleOpen() {
    setOpen(prev => {
      const next = !prev;
      if (next && !unread.isError && count > 0) {
        void handleMarkAll();
      }
      return next;
    });
  }

  async function handleMarkAll() {
    // Badge = notification unread + announcement unread, so clearing it means
    // marking BOTH read. Invalidate both domains so the list + badge refetch
    // immediately instead of waiting for the poll cycle.
    try {
      await Promise.all([
        markAllNotificationsRead(),
        markAllAnnouncementsRead(),
      ]);
      invalidate("notifications", "announcements");
    } catch { /* ignore — next poll reconciles */ }
  }

  async function handleClearAll() {
    // Announcements are role-scoped broadcasts with no per-user archive — the
    // strongest "dismiss" they have is a read receipt, so clearing the inbox
    // means: archive every notification, mark every announcement read.
    try {
      await Promise.all([
        clearAll.mutateAsync(),
        markAllAnnouncementsRead(),
      ]);
      invalidate("notifications", "announcements");
      setOpen(false);
    } catch { /* ignore — the list reconciles on the next fetch */ }
  }

  function handleItemClick(item: InboxItem) {
    // Mark as read via the right domain — announcements clear through
    // announcement_reads, notifications through notifications.is_read.
    if (!item.is_read) {
      if (item.source === "announcement") markAnnRead.mutate(item.id);
      else markNotifRead.mutate({ id: item.id, read: true });
    }
    // Only notifications have deep-link routes. Prefer the row's persisted link
    // (set by the backend) over the static type→route fallback.
    if (item.source === "notification") {
      const route = notificationRoute(item.type, item.link);
      if (route) {
        setOpen(false);
        router.push(route);
      }
    }
  }

  return (
    <div ref={containerRef} style={{ position: "relative" }}>
      {/* Bell button */}
      <button
        type="button"
        onClick={handleOpen}
        className="relative flex items-center rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition-colors cursor-pointer select-none"
        title={unread.isError ? t("Couldn't load the unread count") : t("Notifications")}
        aria-label={t("Notifications")}
      >
        <Bell size={18} aria-hidden="true" />
        {(unread.isError || count > 0) && (
          <span style={{
            position: "absolute", top: "2px", right: "2px",
            minWidth: "16px", height: "16px", borderRadius: "8px",
            background: "#e53e3e", color: "#fff",
            fontSize: "9px", fontWeight: 700, lineHeight: "16px",
            textAlign: "center", padding: "0 3px",
            boxShadow: "0 0 0 2px #fff",
          }}>
            {unread.isError ? "!" : count > 99 ? "99+" : count}
          </span>
        )}
      </button>

      {/* Dropdown */}
      {open && (
        <div style={{
          position: "absolute", top: "calc(100% + 8px)", right: 0,
          width: "340px",
          background: "rgba(255,255,255,0.97)",
          border: "1px solid rgba(3,72,82,0.1)", borderRadius: "18px",
          boxShadow: "0 16px 48px rgba(3,72,82,0.15)",
          zIndex: 100, overflow: "hidden",
        }}>
          {/* Dropdown header */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 18px 10px" }}>
            <p style={{ margin: 0, fontSize: "13px", fontWeight: 700, color: "#034852" }}>
              {t("Notifications")} {!unread.isError && count > 0 && <span style={{ fontSize: "11px", color: "#e53e3e", marginLeft: "4px" }}>{t("({count} unread)", { count })}</span>}
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              {!unread.isError && count > 0 && (
                <button
                  onClick={() => void handleMarkAll()}
                  style={{ background: "none", border: "none", fontSize: "11px", color: "#209379", fontWeight: 700, cursor: "pointer", padding: 0 }}
                >
                  {t("Mark all read")}
                </button>
              )}
              {items.length > 0 && (
                <button
                  onClick={() => void handleClearAll()}
                  disabled={clearAll.isPending}
                  title={t("Dismiss every notification, read or unread")}
                  style={{
                    background: "none", border: "none", fontSize: "11px",
                    color: clearAll.isPending ? "rgba(3,72,82,0.35)" : "#e53e3e",
                    fontWeight: 700, cursor: clearAll.isPending ? "default" : "pointer", padding: 0,
                  }}
                >
                  {clearAll.isPending ? t("Clearing…") : t("Clear all")}
                </button>
              )}
            </div>
          </div>

          {/* List */}
          <div style={{ maxHeight: "360px", overflowY: "auto" }}>
            {unread.isError && (
              <WidgetError message={t("Couldn't load the unread count.")} onRetry={unread.refetch} retryAt={unread.retryAt} isFetching={unread.isFetching} />
            )}
            {feed.isError ? (
              <WidgetError message={t("Couldn't load notifications.")} onRetry={feed.refetch} retryAt={feed.retryAt} isFetching={feed.isFetching} />
            ) : isLoading ? (
              <p style={{ textAlign: "center", padding: "20px", fontSize: "13px", color: "rgba(3,72,82,0.5)" }}>{t("Loading…")}</p>
            ) : items.length === 0 ? (
              <p style={{ textAlign: "center", padding: "24px", fontSize: "13px", color: "rgba(3,72,82,0.4)" }}>{t("No notifications yet")}</p>
            ) : (
              items.slice(0, DROPDOWN_CAP).map(item => {
                const route = item.source === "notification"
                  ? notificationRoute(item.type, item.link)
                  : undefined;
                const isClickable = !item.is_read || !!route;
                const Tag = route ? "button" : "div";
                return (
                  <Tag
                    key={`${item.source}:${item.id}`}
                    {...(route ? { type: "button" as const } : {})}
                    onClick={() => handleItemClick(item)}
                    style={{
                      display: "flex", gap: "10px", padding: "12px 18px",
                      borderBottom: "1px solid rgba(3,72,82,0.05)",
                      background: item.is_read ? "transparent" : "rgba(10,190,98,0.04)",
                      cursor: isClickable ? "pointer" : "default",
                      // reset button defaults when rendered as button
                      ...(route ? {
                        width: "100%", textAlign: "left" as const,
                        border: "none", outline: "none",
                        font: "inherit",
                      } : {}),
                    }}
                  >
                    <span style={{ fontSize: "18px", flexShrink: 0, marginTop: "1px" }}>{itemIcon(item)}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#034852", lineHeight: 1.3 }}>{item.title}</p>
                      <p style={{ margin: "2px 0 0", fontSize: "12px", color: "rgba(3,72,82,0.6)", lineHeight: 1.4 }}>{item.body}</p>
                      <p style={{ margin: "4px 0 0", fontSize: "11px", color: "rgba(3,72,82,0.4)" }}>{relativeTime(item.created_at, t)}</p>
                    </div>
                    {!item.is_read && (
                      <div style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#0abe62", flexShrink: 0, marginTop: "6px" }} />
                    )}
                  </Tag>
                );
              })
            )}
          </div>

          {/* Push toggle */}
          {push.supported && (
            <div style={{ padding: "10px 18px", borderTop: "1px solid rgba(3,72,82,0.06)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "12px", color: "#034852", fontWeight: 600 }}>{t("Push notifications")}</span>
              {push.permission === "denied" ? (
                <span style={{ fontSize: "11px", color: "rgba(3,72,82,0.5)" }}>{t("Blocked in browser settings")}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void (push.subscribed ? push.disable() : push.enable()).catch((error: unknown) => {
                    toast.error(t(error instanceof Error ? error.message : "Could not update push notifications."));
                  })}
                  style={{ fontSize: "11px", fontWeight: 700, color: "#209379", background: "none", border: "1px solid #209379", borderRadius: "999px", padding: "3px 10px", cursor: "pointer" }}
                >
                  {push.subscribed ? t("On") : t("Enable")}
                </button>
              )}
            </div>
          )}
          {push.isIosNeedsInstall && (
            <div style={{ padding: "10px 18px", borderTop: "1px solid rgba(3,72,82,0.06)", fontSize: "11px", color: "rgba(3,72,82,0.6)" }}>
              {t("Install to Home Screen (Share → Add to Home Screen) to get push notifications.")}
            </div>
          )}

          {/* Footer */}
          <div style={{ padding: "10px 18px", borderTop: "1px solid rgba(3,72,82,0.06)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Link href="/dashboard/inbox" onClick={() => setOpen(false)} style={{ fontSize: "12px", color: "#209379", fontWeight: 700, textDecoration: "none" }}>
              {t("View all →")}
            </Link>
            <a href="/dashboard/inbox" target="_blank" rel="noopener noreferrer" style={{ fontSize: "12px", color: "#209379", fontWeight: 700, textDecoration: "none" }}>
              {t("Open in new tab ↗")}
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

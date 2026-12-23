"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useNotifications } from "./NotificationsProvider";
import { relativeTime } from "@/lib/notifications/diff";
import { useT } from "@/lib/i18n/I18nProvider";
import { useT, useLocale } from "@/lib/i18n/I18nProvider";

/**
 * Header bell button with a notification popover.
 *
 * - Badge shows the unread count (aria-label reflects it).
 * - Popover lists events with relative time and a link to the invoice.
 * - "Mark all read", empty state, and an opt-in browser-notifications toggle.
 * - Keyboard: Enter/Space opens, Escape closes and returns focus, Tab cycles
 *   through the popover controls in a logical order.
 */
export default function NotificationBell() {
  const t = useT();
  const { unreadCount, events, markAllRead, permission, requestPermission, supported, browserEnabled, setBrowserEnabled } = useNotifications();
  const enabled = browserEnabled ?? permission === "granted";
  const t = useT();
  const locale = useLocale();

  const bellRef = useRef(null);
  const panelRef = useRef(null);
  const [open, setOpen] = useState(false);

  const toggle = useCallback(() => setOpen((o) => !o), []);
  const close = useCallback(() => {
    setOpen(false);
    bellRef.current?.focus();
  }, []);

  // Escape closes the popover and returns focus to the bell.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Clicking outside the bell and popover closes it.
  useEffect(() => {
    if (!open) return;
    const onClick = (e) => {
      if (
        bellRef.current &&
        !bellRef.current.contains(e.target) &&
        panelRef.current &&
        !panelRef.current.contains(e.target)
      ) {
        close();
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open, close]);

  const handleEnableClick = useCallback(() => {
    // Permission is only ever requested as a direct result of a user click.
    if (setBrowserEnabled) {
      void setBrowserEnabled(!enabled);
    } else if (permission !== "granted") {
      requestPermission();
    }
  }, [permission, requestPermission, setBrowserEnabled, enabled]);

  return (
    <div className="notification-wrapper" style={{ display: "inline-flex", position: "relative" }}>
      <button
        ref={bellRef}
        className="bell-btn"
        aria-label={t("bell.aria", { count: unreadCount })}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="notifications-popover"
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <span className="bell-icon" aria-hidden="true">
          {unreadCount > 0 ? "🔔" : "🔕"}
        </span>
        {unreadCount > 0 && (
          <span className="unread-badge" aria-hidden="true">
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          id="notifications-popover"
          className="notifications-popover"
          role="region"
          aria-labelledby="notifications-heading"
          tabIndex={-1}
        >
          <div className="notifications-header">
            <h3 id="notifications-heading" className="popover-heading">
              {t("notifications.heading")}
            </h3>
            <div className="popover-actions">
              {unreadCount > 0 && (
                <button
                  className="mark-all-read"
                  onClick={(e) => {
                    e.preventDefault();
                    markAllRead();
                    close();
                  }}
                >
                  {t("notifications.markAllRead")}
                </button>
              )}
              <button className="close-popover" onClick={close} aria-label={t("notifications.close")}>
                ✕
              </button>
            </div>
          </div>

          <div className="notifications-list">
            {events.length === 0 ? (
              <div className="empty-state">
                <p className="empty-title">{t("notifications.empty")}</p>
                <p className="empty-hint">
                  {t("notifications.empty.hint")}
                </p>
              </div>
            ) : (
              events.map((event) => (
                <div key={`${event.id || event.searchId}-${event.at}`} className="notification-event">
                  <Link
                    href={event.href || `/marketplace/${event.id}`}
                    onClick={close}
                    className="event-link"
                  >
                    <div className="event-body">
                      <div className="event-title">{eventTitle(t, event)}</div>
                      <div className="event-title">{eventTitle(event, t)}</div>
                      <div className="event-meta">
                        {eventMeta(t, event)} &middot; {relativeTime(event.at, locale)}
                        {eventMeta(event, t)} &middot; {relativeTime(event.at)}
                      </div>
                    </div>
                  </Link>
                </div>
              ))
            )}
          </div>

          {supported && (
            <div className="notifications-footer">
              <span id="bn-label" className="toggle-label">
                {t("notifications.browserLabel")}
              </span>
              <button
                id="bn-toggle"
                role="switch"
                aria-labelledby="bn-label"
                aria-checked={enabled}
                className={`toggle-btn ${enabled ? "on" : ""}`}
                onClick={handleEnableClick}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleEnableClick();
                  }
                }}
              >
                {enabled ? t("notifications.browserOn") : permission === "denied" ? t("notifications.browserBlocked") : t("notifications.browserOff")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function eventTitle(t, event) {
  // For backward compatibility: render old-style events that have no kind
  if (!event.kind) {
    if (event.to === "removed") return `${event.id} removed`;
    return `${event.id} is now ${event.to}`;
  }

  // Use i18n for new-style events
  if (event.kind === "removed") {
    return t("notifications.kind.removed", { id: event.id });
  }
  if (event.kind === "status") {
    return t("notifications.kind.status", { id: event.id, to: event.to });
  }
  if (event.kind === "progress") {
    return t("notifications.kind.progress", { id: event.id });
  }
  return `${event.id}`;
function eventTitle(event, t) {
  if (event.type === "search_match") return t("notifications.searchMatchTitle", { name: event.searchName });
}

function eventMeta(t, event) {
  // For backward compatibility: render old-style events that have no kind
  if (!event.kind) {
    return event.type === "progress" ? "Funding update" : `Status: ${event.from} → ${event.to}`;
  }

  if (event.type === "progress") {
    return t("notifications.progress");
  }
  return t("notifications.status", { from: event.from, to: event.to });
function eventMeta(event, t) {
  if (event.type === "search_match") return t("notifications.searchMatchBody", {
    count: event.invoiceIds?.length ?? 0,
    ids: (event.invoiceIds || []).join(", "),
  });
}

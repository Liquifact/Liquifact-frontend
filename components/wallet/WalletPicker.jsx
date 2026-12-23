"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n/I18nProvider";
import { isSignatureCancelled } from "@/lib/stellar/wallet/adapter.js";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal dialog for selecting a Stellar wallet adapter.
 *
 * Keyboard behavior:
 * - Focuses the last-used (or active / first) wallet option on open and restores
 *   focus to the previously focused element on close.
 * - ArrowUp / ArrowDown / Home / End navigate between wallet options.
 * - Tab / Shift+Tab trap focus within the dialog.
 * - Escape closes the dialog (unless a connection is in progress).
 * @param {object} props
 * @param {boolean} [props.open]
 * @param {Array<import("@/lib/types").WalletAdapter>} [props.adapters]
 * @param {Record<string, boolean>} [props.availability]
 * @param {string | null} [props.activeWalletId]
 * @param {string | null} [props.lastWalletId]
 * @param {boolean} [props.connecting]
 * @param {string | null} [props.error]
 * @param {(walletId: string) => void} [props.onSelect]
 * @param {() => void} [props.onClose]
 */
export default function WalletPicker({
  open = false,
  adapters = [],
  availability = {},
  activeWalletId = null,
  lastWalletId = null,
  connecting = false,
  error = null,
  onSelect,
  onClose,
}) {
  const t = useT();
  const dialogRef = useRef(null);
  const optionRefs = useRef([]);
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const preferredId = lastWalletId || activeWalletId;
    const preferredIndex = preferredId
      ? adapters.findIndex((a) => a.id === preferredId)
      : -1;
    const targetButton =
      (preferredIndex >= 0 ? optionRefs.current[preferredIndex] : null) ||
      optionRefs.current[0] ||
      closeBtnRef.current;

    targetButton?.focus();

    return () => {
      previousFocusRef.current?.focus?.();
    };
  }, [open, adapters, activeWalletId, lastWalletId]);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        if (!connecting) {
          event.preventDefault();
          onClose?.();
        }
        return;
      }

      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(dialogRef.current.querySelectorAll(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, connecting, onClose]);

  if (!open) return null;

  function handleOptionKeyDown(event, index) {
    const count = adapters.length;
    if (count === 0) return;

    let nextIndex = null;
    if (event.key === "ArrowDown") {
      nextIndex = (index + 1) % count;
    } else if (event.key === "ArrowUp") {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      optionRefs.current[nextIndex]?.focus();
    }
  }

  function handleBackdropClick(event) {
    if (event.target === event.currentTarget && !connecting) {
      onClose?.();
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={handleBackdropClick}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.6)",
        backdropFilter: "blur(3px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "16px",
      }}
    >
      <div
        ref={dialogRef}
        className="card wallet-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-picker-title"
        aria-describedby="wallet-picker-desc"
        style={{
          maxWidth: "420px",
          width: "100%",
          padding: "24px",
          background: "var(--surface, #1e2230)",
          border: "1px solid var(--border, #333a50)",
          borderRadius: "var(--radius, 12px)",
          boxShadow: "0 8px 32px rgba(0, 0, 0, 0.4)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
          <h3 id="wallet-picker-title" style={{ margin: 0 }}>
            {t("wallet.picker.title")}
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-ghost focus-ring"
            aria-label={t("wallet.picker.close")}
            onClick={onClose}
            disabled={connecting}
          >
            {t("wallet.picker.closeBtn")}
          </button>
        </div>

        <p id="wallet-picker-desc" className="muted" style={{ marginTop: "8px", marginBottom: "16px", fontSize: "0.9rem" }}>
          {t("wallet.picker.description")}
        </p>

        {error && (
          <div
            role="alert"
            className="notice notice-err"
            style={{ marginBottom: "14px" }}
          >
            {(() => {
              if (isSignatureCancelled(error)) {
                return t("wallet.picker.cancelled");
              }
              const lower = String(error).toLowerCase();
              if (lower.includes("not installed") || lower.includes("not found")) {
                return t("wallet.picker.notInstalled");
              }
              if (lower.includes("network mismatch") || lower.includes("wrong network")) {
                return t("wallet.picker.networkMismatch");
              }
              return error;
            })()}
          </div>
        )}

        <div
          role="group"
          aria-label={t("wallet.picker.availableWallets")}
          style={{ display: "flex", flexDirection: "column", gap: "10px" }}
        >
          {adapters.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              {t("wallet.picker.noAdapters")}
            </p>
          ) : (
            adapters.map((adapter, index) => {
              const isActive = adapter.id === activeWalletId;
              const isLastUsed = adapter.id === lastWalletId;
              const detected = availability[adapter.id];
              const statusLabel = isActive
                ? "Connected"
                : isLastUsed
                  ? t("wallet.picker.lastUsed")
                  : detected === false
                    ? t("wallet.picker.notDetected")
                    : "Available";

              return (
                <button
                  key={adapter.id}
                  ref={(el) => {
                    optionRefs.current[index] = el;
                  }}
                  type="button"
                  className="btn btn-ghost focus-ring wallet-picker-option"
                  data-wallet-id={adapter.id}
                  aria-pressed={isActive}
                  disabled={connecting}
                  onClick={() => onSelect?.(adapter.id)}
                  onKeyDown={(e) => handleOptionKeyDown(e, index)}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    width: "100%",
                    padding: "12px 14px",
                    textAlign: "left",
                    border: isLastUsed || isActive
                      ? "1px solid var(--brand, #4f46e5)"
                      : "1px solid var(--border, #333a50)",
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{adapter.name}</span>
                  <span className="muted" style={{ fontSize: "0.85rem" }}>
                    {connecting && isActive ? t("wallet.picker.connecting") : statusLabel}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

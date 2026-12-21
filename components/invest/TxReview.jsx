"use client";

import { useEffect, useRef } from "react";
import { formatStroops } from "@/lib/stellar/amount";
import { shortAddress } from "@/lib/format";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";

function formatAmountForDisplay(amount, currency, locale) {
  const raw = String(amount);
  if (!currency || raw.includes(currency)) return raw;
  const numeric = raw.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(numeric)) return `${raw} ${currency}`;
  const negative = numeric.startsWith("-");
  const [whole, fraction] = (negative ? numeric.slice(1) : numeric).split(".");
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(BigInt(whole));
  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === "decimal")?.value || ".";
  return `${negative ? "-" : ""}${grouped}${fraction ? `${decimal}${fraction}` : ""} ${currency}`;
}

/**
 * Dialog displaying simulation results (amount, escrow contract short id,
 * estimated fee in XLM, and network) before the user opens the wallet to sign.
 */
export default function TxReview({
  open = true,
  amount,
  currency = "USDC",
  escrow,
  fee,
  network = "testnet",
  onConfirm,
  onCancel,
  busy = false,
}) {
  const t = useT();
  const locale = useLocale();
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    cancelBtnRef.current?.focus();

    function handleKeyDown(e) {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onCancel?.();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const displayAmount = formatAmountForDisplay(amount, currency, locale);

  const displayEscrow = shortAddress(escrow, 8);
  const displayFee = typeof fee === "string" && fee.includes("XLM")
    ? fee
    : formatStroops(fee ?? "100", "XLM", locale);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-review-title"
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
        className="card tx-review-dialog"
        style={{
          maxWidth: "440px",
          width: "100%",
          padding: "24px",
          background: "var(--surface, #1e2230)",
          border: "1px solid var(--border, #333a50)",
          borderRadius: "var(--radius, 12px)",
          boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
        }}
      >
        <h3 id="tx-review-title" style={{ marginTop: 0, marginBottom: "8px" }}>
          {t("review.title")}
        </h3>
        <p className="muted" style={{ marginBottom: "20px", fontSize: "0.9rem" }}>
          {t("review.lead")}
        </p>

        <dl
          className="tx-review-details"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto",
            rowGap: "12px",
            marginBottom: "24px",
            fontSize: "0.95rem",
          }}
        >
          <dt className="muted">{t("review.amount")}</dt>
          <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-amount">
            {displayAmount}
          </dd>

          <dt className="muted">{t("review.escrow")}</dt>
          <dd style={{ margin: 0, fontFamily: "monospace", textAlign: "right" }} data-testid="review-escrow" title={escrow}>
            {displayEscrow}
          </dd>

          <dt className="muted">{t("review.fee")}</dt>
          <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-fee">
            {displayFee}
          </dd>

          <dt className="muted">{t("review.network")}</dt>
          <dd style={{ margin: 0, textAlign: "right", textTransform: "capitalize" }} data-testid="review-network">
            {network}
          </dd>
        </dl>

        <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-ghost"
            onClick={onCancel}
            disabled={busy}
          >
            {t("review.cancel")}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? t("review.signing") : t("review.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

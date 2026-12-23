"use client";

import { useEffect, useRef, useState } from "react";
import { formatStroops } from "@/lib/stellar/amount";
import { bpsToPercent, shortAddress } from "@/lib/format";
import { useT } from "@/lib/i18n/I18nProvider";
import * as money from "@/lib/money";
import { expectedPayout } from "@/lib/yield";

function formatRemaining(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Dialog displaying simulation results (amount, escrow contract short id,
 * @param {object} props
 * @param {boolean} [props.open]
 * @param {string | number} props.amount
 * @param {string} [props.currency]
 * @param {string} props.escrow
 * @param {string | number | bigint} [props.fee]
 * @param {string} [props.network]
 * @param {() => void} [props.onConfirm]
 * @param {() => void} [props.onCancel]
 * @param {boolean} [props.busy]
 * estimated fee in XLM, network, and fee-adjusted payout breakdown when available)
 * before the user opens the wallet to sign.
 */
export default function TxReview({
  open = true,
  amount,
  currency = "USDC",
  escrow,
  fee,
  network = "testnet",
  yieldBps = null,
  fees = null,
  feeError = null,
  commitmentLockSecs,
  commitmentLockSecs,
  expiresAt,
  onConfirm,
  onRefresh,
  onCancel,
  busy = false,
}) {
  const t = useT();
  const cancelBtnRef = useRef(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!open || !expiresAt) return undefined;
    setNow(Date.now());
    const id = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(id);
  }, [open, expiresAt]);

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

  const displayAmount = currency && !String(amount).includes(currency)
    ? `${amount} ${currency}`
    : String(amount);

  const displayEscrow = shortAddress(escrow, 8);
  const displayFee = typeof fee === "string" && fee.includes("XLM")
    ? fee
    : formatStroops(fee ?? "100", "XLM");
  const remainingMs = expiresAt ? Math.max(0, expiresAt - now) : null;
  const expired = Boolean(expiresAt && remainingMs <= 0);

  const performanceFeeBps = fees?.performanceFeeBps ?? null;
  let payoutBreakdown = null;
  if (yieldBps !== null && yieldBps !== undefined && amount !== undefined && amount !== null) {
    const rawAmount = String(amount).replace(new RegExp(`\\s*${currency}$`), "").trim();
    try {
      if (performanceFeeBps !== null) {
        payoutBreakdown = expectedPayout({ amount: rawAmount, yieldBps, performanceFeeBps, currency });
      } else if (feeError) {
        payoutBreakdown = { gross: expectedPayout({ amount: rawAmount, yieldBps, currency }), fee: null, net: null };
      }
    } catch {
      payoutBreakdown = null;
    }
  }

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
          Review Transaction
        </h3>
        <p className="muted" style={{ marginBottom: "20px", fontSize: "0.9rem" }}>
          Review the transaction parameters before opening Freighter to sign.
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
          <dt className="muted">Amount</dt>
          <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-amount">
            {displayAmount}
          </dd>

          <dt className="muted">Destination Escrow</dt>
          <dd style={{ margin: 0, fontFamily: "monospace", textAlign: "right" }} data-testid="review-escrow" title={escrow}>
            {displayEscrow}
          </dd>

          <dt className="muted">Estimated Fee</dt>
          <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-fee">
            {displayFee}
          </dd>

          <dt className="muted">Network</dt>
          <dd style={{ margin: 0, textAlign: "right", textTransform: "capitalize" }} data-testid="review-network">
            {network}
          </dd>

          {payoutBreakdown && (
            <>
              <dt className="muted">{t("fees.grossPayout")}</dt>
              <dd style={{ margin: 0, textAlign: "right" }} data-testid="review-gross-payout">
                {money.format(payoutBreakdown.gross, currency, { maxFractionDigits: 7 })}
              </dd>

              {payoutBreakdown.net !== null && (
                <>
                  <dt className="muted">{t("fees.performanceFee")} ({bpsToPercent(performanceFeeBps)})</dt>
                  <dd style={{ margin: 0, textAlign: "right" }} data-testid="review-performance-fee">
                    -{money.format(payoutBreakdown.fee, currency, { maxFractionDigits: 7 })}
                  </dd>

                  <dt className="muted">{t("fees.netPayout")}</dt>
                  <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-net-payout">
                    {money.format(payoutBreakdown.net, currency, { maxFractionDigits: 7 })}
                  </dd>
                </>
              )}
            </>
          )}

          {commitmentLockSecs > 0 && (
            <>
              <dt className="muted">Lock period</dt>
              <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-lock">
                {Math.round(commitmentLockSecs / 86400)} days
              </dd>
            </>
          )}

          {commitmentLockSecs > 0 && (
            <>
              <dt className="muted">Lock period</dt>
              <dd style={{ margin: 0, fontWeight: 600, textAlign: "right" }} data-testid="review-lock">
                {Math.round(commitmentLockSecs / 86400)} days
              </dd>
            </>
          )}

          {expiresAt ? (
            <>
              <dt className="muted">Quote Expires</dt>
              <dd
                style={{
                  margin: 0,
                  fontWeight: 600,
                  textAlign: "right",
                  color: expired ? "var(--danger, #f87171)" : undefined,
                }}
                data-testid="review-expiry"
              >
                {expired ? "Expired" : `in ${formatRemaining(remainingMs)}`}
              </dd>
            </>
          ) : null}
        </dl>

        {feeError && payoutBreakdown?.net === null && (
          <p className="muted" role="status" data-testid="review-fee-error" style={{ marginTop: "-12px", marginBottom: "18px", fontSize: "0.85rem" }}>
            {t("fees.loadError")}
          </p>
        )}

        <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-ghost"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          {expired ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onRefresh}
              disabled={busy}
            >
              {busy ? "Refreshing…" : "Refresh quote"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onConfirm}
              disabled={busy}
            >
              {busy ? "Signing…" : "Confirm & Sign"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

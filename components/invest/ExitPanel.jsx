/**
 * ExitPanel — renders the investor exit actions for on-chain invoices.
 *
 * Mount it inside the right-hand card in InvoiceDetail.jsx, below the fund form,
 * when inv.onChain is true and a wallet is connected.
 *
 * Props:
 *   investorAddress  string   - Connected wallet's full G-address
 *   invoiceStatus    string   - Escrow status from the API record ("open"|"cancelled"|…)
 *   onContribRefresh function - Called after a successful action so the parent
 *                               can re-fetch the invoice
 */
"use client";

import { useCallback, useEffect, useId, useReducer, useRef } from "react";
import {
  fetchContribution,
  fetchIsRefunded,
  fetchLegalHold,
  fetchIsPaused,
  buildSignSubmit,
  buildRefundArgs,
  buildUnfundArgs,
  extractSimError,
} from "../../lib/stellar/rpc.js";
import {
  deriveExitUi,
  parseStroops,
  formatStroops,
} from "../../lib/invest/deriveExitUi.js";
import { useT } from "../../lib/i18n/I18nProvider.jsx";
import { rich, translateKnown } from "../../lib/i18n/rich.js";
import { isSignatureCancelled } from "../../lib/stellar/wallet/adapter.js";
import {
  createAdapterSigner,
  selectWalletAdapter,
} from "../../lib/stellar/wallet/signer.js";
import { useOptionalWallet } from "../wallet/WalletProvider.jsx";

// Display-only translation of the fixed English messages produced by
// deriveExitUi / parseStroops and buildSignSubmit's status callback.
const KNOWN_MESSAGES = {
  "You have already been refunded.": "exit.reason.refunded",
  "No contribution to refund.": "exit.reason.noContribution",
  "A legal hold is active — withdrawals are blocked.": "exit.reason.legalHold",
  "The escrow is paused — withdrawals are temporarily unavailable.": "exit.reason.paused",
  "The funding window has expired — you can withdraw your contribution.": "exit.reason.expired",
  "Enter an amount.": "exit.error.enterAmount",
  "Enter a valid positive number.": "exit.error.invalid",
  "Maximum 7 decimal places (stroop precision).": "exit.error.precision",
  "Amount must be greater than zero.": "exit.error.nonPositive",
  "Amount exceeds your contribution.": "exit.error.exceeds",
  "Building transaction…": "exit.status.building",
  "Simulating…": "exit.status.simulating",
  "Waiting for signature…": "exit.status.waitingSignature",
  "Submitting…": "exit.status.submitting",
  "Confirming on-chain…": "exit.status.confirming",
  "Signature cancelled": "invoice.chain.cancelled",
};

// ── Status-string → escrow integer (API record uses strings; contract uses ints)
const STATUS_MAP = { open: 0, funded: 1, settled: 2, withdrawn: 3, cancelled: 4 };

function toStatusInt(s) {
  return STATUS_MAP[s] ?? -1;
}

// ── Reducer ──────────────────────────────────────────────────────────────────
const INITIAL = {
  loading: true,
  contribution: 0n,
  refunded: false,
  legalHold: false,
  paused: false,
  expired: false,
  // unfund form
  amountInput: "",
  amountError: null,
  confirming: false,
  // async op
  busy: false,
  busyMsg: "",
  successMsg: null,
  errorMsg: null,
  errorKind: "err",
};

function reducer(state, action) {
  switch (action.type) {
    case "LOADED":
      return {
        ...state,
        loading: false,
        busy: false,
        busyMsg: "",
        contribution: action.contribution,
        refunded: action.refunded,
        legalHold: action.legalHold,
        paused: action.paused,
        expired: action.expired ?? state.expired,
        successMsg: null,
        errorMsg: null,
        errorKind: "err",
      };
    case "REFRESH_CONTRIBUTION":
      return { ...state, contribution: action.contribution, refunded: action.refunded };
    case "INPUT":
      return { ...state, amountInput: action.value, amountError: null, errorMsg: null, errorKind: "err" };
    case "INPUT_ERR":
      return { ...state, amountError: action.error };
    case "SHOW_CONFIRM":
      return { ...state, confirming: true, errorMsg: null, errorKind: "err" };
    case "HIDE_CONFIRM":
      return { ...state, confirming: false };
    case "BUSY":
      return { ...state, busy: true, busyMsg: action.msg, errorMsg: null, errorKind: "err", successMsg: null };
    case "STATUS_MSG":
      return { ...state, busyMsg: action.msg };
    case "SUCCESS":
      return {
        ...state,
        busy: false,
        busyMsg: "",
        confirming: false,
        successMsg: action.msg,
        errorMsg: null,
        errorKind: "err",
        amountInput: "",
        amountError: null,
      };
    case "ERROR":
      return {
        ...state,
        busy: false,
        busyMsg: "",
        confirming: false,
        errorMsg: action.msg,
        errorKind: action.kind || "err",
        successMsg: null,
      };
    default:
      return state;
  }
}

/**
 * @param {object} props
 * @param {string} props.investorAddress - Connected wallet's full G-address
 * @param {string} props.invoiceStatus - Escrow status from the API record ("open"|"cancelled"|…)
 * @param {() => void} [props.onContribRefresh] - Called after a successful action so the parent can re-fetch the invoice
 */
export default function ExitPanel({ investorAddress, invoiceStatus, expired = false, onContribRefresh }) {
  const [s, dispatch] = useReducer(reducer, INITIAL);
  const uid = useId();
  const dialogRef = useRef(null);
  const firstFocusRef = useRef(null);
  const amountInputRef = useRef(null);
  const walletContext = useOptionalWallet();
  const activeAdapter = selectWalletAdapter(walletContext);
  const t = useT();
  // Read through a ref so a locale switch never re-runs the on-chain load.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const tr = (text) => translateKnown(t, KNOWN_MESSAGES, text);

  const signingOptions = () => {
    if (!activeAdapter) return {};
    return {
      sign: createAdapterSigner(activeAdapter, { address: investorAddress }),
      getNetwork: () => activeAdapter.getNetwork(),
    };
  };

  // Derive UI mode from on-chain state
  const statusInt = toStatusInt(invoiceStatus);
  const ui = deriveExitUi({
    status: statusInt,
    contribution: s.contribution,
    refunded: s.refunded,
    legalHold: s.legalHold,
    paused: s.paused,
    expired: Boolean(expired),
  });

  // ── Load on-chain state ─────────────────────────────────────────────────
  const load = useCallback(async () => {
    dispatch({ type: "BUSY", msg: tRef.current("exit.reading") });
    try {
      const [contribution, refunded, legalHold, paused] = await Promise.all([
        fetchContribution(investorAddress),
        fetchIsRefunded(investorAddress),
        fetchLegalHold(),
        fetchIsPaused(),
      ]);
      dispatch({ type: "LOADED", contribution, refunded, legalHold, paused });
    } catch (e) {
      dispatch({
        type: "ERROR",
        msg: tRef.current("exit.readError", { error: e?.message || tRef.current("exit.unknownError") }),
      });
      dispatch({ type: "LOADED", contribution: 0n, refunded: false, legalHold: false, paused: false });
    }
  }, [investorAddress]);

  useEffect(() => {
    if (investorAddress) load();
  }, [investorAddress, invoiceStatus, load]);

  // ── Dialog open/close with focus trap & Escape ──────────────────────────
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (s.confirming) {
      dialog.showModal?.();
      firstFocusRef.current?.focus();
    } else {
      dialog.close?.();
    }
  }, [s.confirming]);

  // Close on Escape (dialog element handles it natively; also cover non-dialog fallback)
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape" && s.confirming) {
        dispatch({ type: "HIDE_CONFIRM" });
        amountInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.confirming]);

  // ── Refund handler ──────────────────────────────────────────────────────
  async function onRefund() {
    dispatch({ type: "BUSY", msg: t("exit.preparingRefund") });
    try {
      await buildSignSubmit(
        "refund",
        buildRefundArgs(investorAddress),
        investorAddress,
        (msg) => dispatch({ type: "STATUS_MSG", msg }),
        signingOptions()
      );
      const newContrib = await fetchContribution(investorAddress);
      const newRefunded = await fetchIsRefunded(investorAddress);
      dispatch({ type: "REFRESH_CONTRIBUTION", contribution: newContrib, refunded: newRefunded });
      dispatch({ type: "SUCCESS", msg: t("exit.refundSuccess") });
      onContribRefresh?.();
    } catch (e) {
      if (isSignatureCancelled(e) || e?.userCancelled) {
        dispatch({ type: "ERROR", msg: "Signature cancelled", kind: "neutral" });
        return;
      }
      dispatch({
        type: "ERROR",
        msg: extractSimError(e?.simulationError) || e?.message || t("exit.refundFailed"),
      });
    }
  }

  // ── Unfund validation & confirm ─────────────────────────────────────────
  function onAmountChange(e) {
    dispatch({ type: "INPUT", value: e.target.value });
  }

  function onUnfundSubmit(e) {
    e.preventDefault();
    const result = parseStroops(s.amountInput, s.contribution);
    if ("error" in result) {
      dispatch({ type: "INPUT_ERR", error: result.error });
      return;
    }
    dispatch({ type: "SHOW_CONFIRM" });
  }

  function onSetMax() {
    dispatch({ type: "INPUT", value: formatStroops(s.contribution) });
    amountInputRef.current?.focus();
  }

  // ── Unfund execution (called from confirmation dialog) ──────────────────
  async function onUnfundConfirm() {
    const result = parseStroops(s.amountInput, s.contribution);
    if ("error" in result) {
      dispatch({ type: "ERROR", msg: result.error });
      return;
    }
    dispatch({ type: "BUSY", msg: t("exit.preparingWithdrawal") });
    try {
      await buildSignSubmit(
        "unfund",
        buildUnfundArgs(investorAddress, result.stroops),
        investorAddress,
        (msg) => dispatch({ type: "STATUS_MSG", msg }),
        signingOptions()
      );
      const newContrib = await fetchContribution(investorAddress);
      dispatch({ type: "REFRESH_CONTRIBUTION", contribution: newContrib, refunded: false });
      dispatch({
        type: "SUCCESS",
        msg: t("exit.withdrawSuccess", { amount: formatStroops(result.stroops) }),
      });
      onContribRefresh?.();
    } catch (e) {
      if (isSignatureCancelled(e) || e?.userCancelled) {
        dispatch({ type: "ERROR", msg: "Signature cancelled", kind: "neutral" });
        return;
      }
      dispatch({
        type: "ERROR",
        msg: extractSimError(e?.simulationError) || e?.message || t("exit.withdrawFailed"),
      });
    }
  }

  // ── Render guards ────────────────────────────────────────────────────────
  if (s.loading && s.busy) {
    return (
      <div className="exit-panel" aria-busy="true">
        <p className="muted" style={{ fontSize: "0.88rem" }}>{tr(s.busyMsg)}</p>
      </div>
    );
  }

  if (ui.mode === "none" && !ui.reason) return null;

  const titleId = `${uid}-title`;
  const statusId = `${uid}-status`;
  const amountDescId = `${uid}-amount-desc`;
  const amountErrId = `${uid}-amount-err`;
  const dialogTitleId = `${uid}-dialog-title`;

  return (
    <section className="exit-panel" aria-labelledby={titleId}>
      <h3 id={titleId} className="exit-panel-heading">
        {ui.mode === "refund" ? t("exit.heading.refund") : ui.mode === "unfund" ? t("exit.heading.unfund") : t("exit.heading.none")}
      </h3>

      {/* Blocked / none with reason */}
      {ui.mode === "none" && ui.reason && (
        <p className="muted exit-panel-reason">{tr(ui.reason)}</p>
      )}

      {/* Refund mode */}
      {ui.mode === "refund" && (
        <>
          <p className="exit-panel-summary">
            {rich(t("exit.refundSummary"), {
              amount: <strong>{t("exit.xlmAmount", { amount: formatStroops(ui.maxStroops) })}</strong>,
            })}
          </p>
          <button
            id={`${uid}-refund-btn`}
            className="btn btn-primary"
            onClick={onRefund}
            disabled={s.busy}
            aria-describedby={statusId}
          >
            {s.busy ? tr(s.busyMsg) || t("exit.working") : t("exit.requestRefund")}
          </button>
        </>
      )}

      {/* Unfund mode */}
      {ui.mode === "unfund" && (
        <>
          {ui.reason && (
            <p className="muted exit-panel-reason">{tr(ui.reason)}</p>
          )}
          <p className="exit-panel-summary">
            {rich(t("exit.yourContribution"), {
              amount: <strong>{t("exit.xlmAmount", { amount: formatStroops(s.contribution) })}</strong>,
            })}
          </p>
          <form className="form exit-panel-form" onSubmit={onUnfundSubmit} noValidate>
            <div className="field">
              <label htmlFor={`${uid}-amount`}>{t("exit.amountLabel")}</label>
              <div className="exit-amount-row">
                <input
                  ref={amountInputRef}
                  id={`${uid}-amount`}
                  type="text"
                  inputMode="decimal"
                  value={s.amountInput}
                  onChange={onAmountChange}
                  placeholder={t("exit.amountPlaceholder", { amount: formatStroops(s.contribution) })}
                  aria-describedby={`${amountDescId}${s.amountError ? ` ${amountErrId}` : ""}`}
                  aria-invalid={!!s.amountError}
                  disabled={s.busy}
                />
                <button
                  type="button"
                  className="btn btn-ghost exit-max-btn"
                  onClick={onSetMax}
                  disabled={s.busy}
                  aria-label={t("exit.maxAria")}
                >
                  {t("exit.max")}
                </button>
              </div>
              <span id={amountDescId} className="hint">
                {t("exit.irreversible")}
              </span>
              {s.amountError && (
                <span id={amountErrId} className="err" role="alert">
                  {tr(s.amountError)}
                </span>
              )}
            </div>
            <button
              id={`${uid}-withdraw-btn`}
              className="btn btn-primary"
              type="submit"
              disabled={s.busy}
              aria-describedby={statusId}
            >
              {s.busy ? tr(s.busyMsg) || t("exit.working") : t("exit.withdraw")}
            </button>
          </form>
        </>
      )}

      {/* Async status / success / error */}
      <div
        id={statusId}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="exit-panel-live"
      >
        {s.successMsg && (
          <div className="notice notice-ok" style={{ marginTop: 12 }}>
            {s.successMsg}
          </div>
        )}
        {s.errorMsg && (
          <div
            className={`notice notice-${s.errorKind}`}
            role={s.errorKind === "err" ? "alert" : "status"}
            style={{ marginTop: 12 }}
          >
            {tr(s.errorMsg)}
          </div>
        )}
        {s.busy && !s.successMsg && !s.errorMsg && (
          <p className="muted" style={{ fontSize: "0.88rem", marginTop: 8 }}>
            {tr(s.busyMsg)}
          </p>
        )}
      </div>

      {/* Confirmation dialog */}
      {ui.mode === "unfund" && (
        <dialog
          ref={dialogRef}
          className="exit-confirm-dialog"
          aria-labelledby={dialogTitleId}
          onCancel={(e) => { e.preventDefault(); dispatch({ type: "HIDE_CONFIRM" }); amountInputRef.current?.focus(); }}
        >
          <h4 id={dialogTitleId}>{t("exit.confirmTitle")}</h4>
          <p>
            {rich(t("exit.confirmBody"), {
              amount: (
                <strong>
                  {t("exit.xlmAmount", {
                    amount: (() => {
                      const parsed = parseStroops(s.amountInput, s.contribution);
                      return "stroops" in parsed && parsed.stroops != null
                        ? formatStroops(parsed.stroops)
                        : s.amountInput;
                    })(),
                  })}
                </strong>
              ),
            })}
          </p>
          <div className="exit-confirm-actions">
            <button
              ref={firstFocusRef}
              id={`${uid}-confirm-yes`}
              className="btn btn-primary"
              onClick={onUnfundConfirm}
              disabled={s.busy}
            >
              {s.busy ? t("exit.working") : t("exit.confirmYes")}
            </button>
            <button
              id={`${uid}-confirm-cancel`}
              className="btn btn-ghost"
              onClick={() => { dispatch({ type: "HIDE_CONFIRM" }); amountInputRef.current?.focus(); }}
              disabled={s.busy}
            >
              {t("exit.cancel")}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}

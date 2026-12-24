"use client";

/**
 * ClaimPanel — renders the investor payout-claim action for settled on-chain invoices.
 *
 * Mount it inside the right-hand card in InvoiceDetail.jsx, below the exit panel,
 * when inv.onChain is true, the escrow is settled, and a wallet is connected.
 *
 * Props:
 *   contractId     string   - escrow contract id (C...) resolved via escrowFor
 *   investorAddress string  - Connected wallet's full G-address
 *   onClaimRefresh  function - Called after a successful claim so the parent
 *                               can re-fetch the invoice
 */
import { useCallback, useEffect, useId, useReducer, useRef } from "react";
import { loadClaimState, deriveClaimUi } from "../../lib/escrow/claim.js";
import {
  buildSignSubmit,
  buildClaimArgs,
  extractSimError,
} from "../../lib/stellar/rpc.js";
import { useT } from "../../lib/i18n/I18nProvider.jsx";
import { rich, translateKnown } from "../../lib/i18n/rich.js";
import { isSignatureCancelled } from "../../lib/stellar/wallet/adapter.js";
import {
  createAdapterSigner,
  selectWalletAdapter,
} from "../../lib/stellar/wallet/signer.js";
import { useOptionalWallet } from "../wallet/WalletProvider.jsx";
import { useTxTracker } from "../TxTrackerProvider.jsx";
import { stroopsToDisplay } from "../../lib/stellar/amount.js";

// Display-only translation of the fixed English messages produced by
// deriveClaimUi / buildSignSubmit's status callback.
const KNOWN_MESSAGES = {
  "You have already been claimed.": "claim.reason.claimed",
  "No claimable payout.": "claim.reason.noPayout",
  "Building transaction…": "claim.status.building",
  "Simulating…": "claim.status.simulating",
  "Waiting for signature…": "claim.status.waitingSignature",
  "Submitting…": "claim.status.submitting",
  "Confirming on-chain…": "claim.status.confirming",
  "Signature cancelled": "invoice.chain.cancelled",
};

// ── Reducer ──────────────────────────────────────────────────────────────────
const INITIAL = {
  loading: true,
  claimablePayout: 0n,
  principal: 0n,
  yield: 0n,
  claimed: false,
  claimableAt: 0,
  errors: [],
  // confirm flow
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
        claimablePayout: action.claimablePayout,
        principal: action.principal,
        yield: action.yield,
        claimed: action.claimed,
        claimableAt: action.claimableAt,
        errors: action.errors,
        successMsg: null,
        errorMsg: null,
        errorKind: "err",
      };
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
 * @param {string} props.contractId - escrow contract id (C...)
 * @param {string} props.investorAddress - Connected wallet's full G-address
 * @param {() => void} [props.onClaimRefresh] - Called after a successful claim so the parent can re-fetch the invoice
 */
export default function ClaimPanel({ contractId, investorAddress, onClaimRefresh }) {
  const [s, dispatch] = useReducer(reducer, INITIAL);
  const uid = useId();
  const dialogRef = useRef(null);
  const firstFocusRef = useRef(null);
  const walletContext = useOptionalWallet();
  const activeAdapter = selectWalletAdapter(walletContext);
  const t = useT();
  // Read through a ref so a locale switch never re-runs the on-chain load.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const tr = (text) => translateKnown(t, KNOWN_MESSAGES, text);
  const { track } = useTxTracker();

  if (!investorAddress || !contractId) return null;

  const signingOptions = () => {
    if (!activeAdapter) return {};
    return {
      sign: createAdapterSigner(activeAdapter, { address: investorAddress }),
      getNetwork: () => activeAdapter.getNetwork(),
    };
  };

  // Derive UI mode from on-chain claim state
  const ui = deriveClaimUi(
    {
      claimablePayout: s.claimablePayout,
      principal: s.principal,
      yield: s.yield,
      claimed: s.claimed,
      claimableAt: s.claimableAt,
    },
    Math.floor(Date.now() / 1000),
  );

  // ── Load on-chain claim state ─────────────────────────────────────────────
  const load = useCallback(async () => {
    dispatch({ type: "BUSY", msg: tRef.current("claim.reading") });
    try {
      const state = await loadClaimState({ contractId, investor: investorAddress });
      dispatch({
        type: "LOADED",
        claimablePayout: state.claimablePayout,
        principal: state.principal,
        yield: state.yield,
        claimed: state.claimed,
        claimableAt: state.claimableAt,
        errors: state.errors,
      });
    } catch (e) {
      dispatch({
        type: "ERROR",
        msg: tRef.current("claim.readError", { error: e?.message || tRef.current("claim.unknownError") }),
      });
    }
  }, [contractId, investorAddress]);

  useEffect(() => {
    if (investorAddress && contractId) load();
  }, [investorAddress, contractId, load]);

  // ── Dialog open/close with focus trap & Escape ────────────────────────────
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

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape" && s.confirming) {
        dispatch({ type: "HIDE_CONFIRM" });
        firstFocusRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s.confirming]);

  // ── Claim execution (called from confirmation dialog) ─────────────────────
  async function onClaim() {
    dispatch({ type: "BUSY", msg: t("claim.preparing") });
    try {
      const hash = await buildSignSubmit(
        "claim_investor_payout",
        buildClaimArgs(investorAddress),
        investorAddress,
        (msg) => dispatch({ type: "STATUS_MSG", msg }),
        { ...signingOptions(), contractId },
      );
      if (hash) {
        try {
          track(hash, { label: t("claim.txLabel") });
        } catch {
          // Non-fatal: tracking never blocks the claim flow.
        }
      }
      dispatch({ type: "SUCCESS", msg: t("claim.success") });
      onClaimRefresh?.();
    } catch (e) {
      if (isSignatureCancelled(e) || e?.userCancelled) {
        dispatch({ type: "ERROR", msg: "Signature cancelled", kind: "neutral" });
        return;
      }
      dispatch({
        type: "ERROR",
        msg: extractSimError(e?.simulationError) || e?.message || t("claim.failed"),
      });
    }
  }

  // ── Render guards ─────────────────────────────────────────────────────────
  if (s.loading && s.busy) {
    return (
      <div className="claim-panel" aria-busy="true">
        <p className="muted" style={{ fontSize: "0.88rem" }}>{tr(s.busyMsg)}</p>
      </div>
    );
  }

  if (ui.mode === "none") return null;

  const titleId = `${uid}-title`;
  const statusId = `${uid}-status`;
  const dialogTitleId = `${uid}-dialog-title`;

  return (
    <section className="claim-panel" aria-labelledby={titleId}>
      <h3 id={titleId} className="claim-panel-heading">{t("claim.heading")}</h3>

      {/* Claimed / blocked states */}

      {ui.mode === "claimed" && (
        <p className="muted claim-panel-reason">{tr("You have already been claimed.")}</p>
      )}

      {ui.mode === "locked" && (
        <>
          <p className="muted claim-panel-reason">
            {t("claim.reason.locked", { seconds: ui.secondsRemaining })}
          </p>
          <p className="claim-panel-summary">
            {rich(t("claim.payoutSummary"), {
              principal: <strong>{stroopsToDisplay(ui.principal)}</strong>,
              yield: <strong>{stroopsToDisplay(ui.yield)}</strong>,
            })}
          </p>
        </>
      )}

      {/* Claim mode */}

      {ui.mode === "claim" && (
        <>
          <p className="claim-panel-summary">
            {rich(t("claim.payoutSummary"), {
              principal: <strong>{stroopsToDisplay(ui.principal)}</strong>,
              yield: <strong>{stroopsToDisplay(ui.yield)}</strong>,
            })}
          </p>
          <button
            id={`${uid}-claim-btn`}
            className="btn btn-primary"
            onClick={() => dispatch({ type: "SHOW_CONFIRM" })}
            disabled={s.busy}
            aria-describedby={statusId}
          >
            {s.busy ? tr(s.busyMsg) || t("claim.working") : t("claim.requestClaim")}
          </button>
        </>
      )}

      {/* Async status / success / error */}

      <div
        id={statusId}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="claim-panel-live"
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
      {(ui.mode === "claim" || ui.mode === "locked") && (
        <dialog
          ref={dialogRef}
          className="claim-confirm-dialog"
          aria-labelledby={dialogTitleId}
          onCancel={(e) => { e.preventDefault(); dispatch({ type: "HIDE_CONFIRM" }); }}
        >
          <h4 id={dialogTitleId}>{t("claim.confirmTitle")}</h4>
          <p>
            {rich(t("claim.confirmBody"), {
              amount: <strong>{stroopsToDisplay(ui.claimablePayout)}</strong>,
            })}
          </p>
          <div className="claim-confirm-actions">
            <button
              ref={firstFocusRef}
              id={`${uid}-confirm-yes`}
              className="btn btn-primary"
              onClick={onClaim}
              disabled={s.busy}
            >
              {s.busy ? t("claim.working") : t("claim.confirmYes")}
            </button>
            <button
              id={`${uid}-confirm-cancel`}
              className="btn btn-ghost"
              onClick={() => { dispatch({ type: "HIDE_CONFIRM" }); }}
              disabled={s.busy}
            >
              {t("claim.cancel")}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}

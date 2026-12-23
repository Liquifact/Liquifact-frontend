"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toStroops, remainingStroops } from "../stellar/amount.js";
import { prepareFund, signAndSubmit } from "../stellar/fund.js";
import { isSignatureCancelled } from "../stellar/wallet/adapter.js";
import { assertWalletNetwork, NetworkMismatchError } from "../stellar/networkGuard.js";
import { CONFIGURED_NETWORK } from "../stellar/networks.js";
import { useTxTracker } from "../../components/TxTrackerProvider.jsx";
import { useOptionalWallet } from "../../components/wallet/WalletProvider.jsx";
import { freighterAdapter } from "../stellar/wallet/freighter-adapter.js";
import { escrowFor } from "../escrow/registry.js";
import { parseContractError } from "../escrow/errors.js";
import { extractSimError } from "../stellar/rpc.js";

const DEFAULT_QUOTE_TTL_MS = 180_000;

function getQuoteExpiresAt(prepared) {
  const maxTimeSec = Number(prepared?.timeBounds?.maxTime);
  if (Number.isFinite(maxTimeSec) && maxTimeSec > 0) {
    return maxTimeSec * 1000;
  }
  return Date.now() + DEFAULT_QUOTE_TTL_MS;
}

function isReviewExpired(rev) {
  return Boolean(rev?.expiresAt && Date.now() >= rev.expiresAt);
}

function getMappedSimError(error) {
  if (!error) return "Simulation failed.";
  const raw = error?.message || String(error);
  const parsed = parseContractError(raw);
  if (parsed?.message) return parsed.message;
  return extractSimError(raw) || raw;
}

export function useOnChainFund(invoiceId, refreshInvoice, contractIdInput) {
  const suppliedContractId = typeof contractIdInput === "object" && contractIdInput !== null
    ? contractIdInput.contractId
    : contractIdInput;
  const resolveContractId = (invoice) => {
    if (suppliedContractId !== undefined) return suppliedContractId || null;
    return escrowFor(invoice)?.contractId ?? null;
  };
  const walletContext = useOptionalWallet();
  const [fallbackAddress, setFallbackAddress] = useState("");
  // Without a WalletProvider (isolated renders, embeds) fall back to Freighter directly.
  const wallet = walletContext ?? {
    address: fallbackAddress,
    adapter: freighterAdapter,
    connecting: false,
    openPicker: undefined,
    connect: async () => {
      const connected = await freighterAdapter.connect();
      setFallbackAddress(connected || "");
      return connected;
    },
    getNetwork: () => freighterAdapter.getNetwork(),
    signTransaction: (xdr, options) => freighterAdapter.signTransaction(xdr, options),
  };
  const address = wallet.address || "";
  const [connecting, setConnecting] = useState(false);
  const [state, setState] = useState({ phase: "", message: "", hash: "", kind: "neutral" });
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(null);
  const lock = useRef(false);
  const trackedHash = useRef("");
  const resolvedHashes = useRef(new Set());
  const tracker = useTxTracker();
  const invoiceTransactions = useMemo(
    () => tracker.transactions.filter((tx) => tx.invoiceId === invoiceId),
    [invoiceId, tracker.transactions],
  );
  const pendingTransaction = invoiceTransactions.find((tx) => tx.status === "PENDING");

  useEffect(() => {
    const pending = invoiceTransactions.find((tx) => tx.status === "PENDING");
    if (pending) {
      trackedHash.current = pending.hash;
      return;
    }

    const resolved = invoiceTransactions.find(
      (tx) => tx.hash === trackedHash.current && (tx.status === "SUCCESS" || tx.status === "FAILED"),
    );
    if (!resolved || resolvedHashes.current.has(resolved.hash)) return;
    resolvedHashes.current.add(resolved.hash);
    const resolvedState = {
      phase: resolved.status === "SUCCESS" ? "Confirmed" : "Failed",
      message: resolved.status === "SUCCESS" ? "Funding confirmed." : "The transaction failed on-chain.",
      hash: resolved.hash,
      kind: resolved.status === "SUCCESS" ? "ok" : "err",
    };
    async function refreshResolvedInvoice() {
      try {
        await refreshInvoice?.();
      } catch (error) {
        console.error("Invoice refresh failed after transaction resolution.", error);
        if (resolved.status === "SUCCESS") {
          resolvedState.message = "Funding confirmed. Invoice refresh failed; reload to update its balance.";
        }
      }
      setState(resolvedState);
    }
    void refreshResolvedInvoice();
  }, [invoiceId, invoiceTransactions, refreshInvoice]);

  async function connect(adapterId) {
    if (lock.current) return;
    lock.current = true;
    setConnecting(true);
    try {
      await wallet.connect(adapterId);
      setState({ phase: "", message: "Wallet connected.", hash: "", kind: "neutral" });
    } catch (error) {
      const cancelled = isSignatureCancelled(error);
      setState({
        phase: "",
        message: cancelled ? "Signature cancelled" : (error?.message || "Wallet connection failed."),
        hash: "",
        kind: cancelled ? "neutral" : "err",
      });
    } finally {
      lock.current = false;
      setConnecting(false);
    }
  }

  /**
   * Prepares and simulates the funding transaction, opening the review dialog on success.
   * Pass commitmentLockSecs to invoke fund_with_commitment instead of the base fund call.
   * On simulation failure, skips the review dialog and surfaces the mapped error.
   */
  async function prepare(invoice, amount, refresh, { commitmentLockSecs } = {}) {
    if (lock.current || tracker.hasPendingFor(invoiceId)) return null;
    if (!address) {
      setState({ phase: "", message: "Connect a wallet before funding.", hash: "", kind: "neutral" });
      return null;
    }
    lock.current = true;
    setBusy(true);
    setState({ phase: "Preparing", message: "", hash: "", kind: "neutral" });
    try {
      await assertWalletNetwork({ getNetwork: wallet.getNetwork, expected: CONFIGURED_NETWORK });
      const amountStroops = toStroops(amount);
      if (amountStroops <= 0n) throw new Error("Enter a positive amount.");
      if (amountStroops > remainingStroops(invoice)) throw new Error("Amount exceeds this invoice's remaining capacity.");
      const contractId = resolveContractId(invoice);
      if (!contractId) throw new Error("Escrow contract not registered for this invoice.");
      const preparedData = await prepareFund({
        contractId,
        investor: address,
        amountStroops,
        commitmentLockSecs: commitmentLockSecs || undefined,
        onStatus: (phase) => setState({ phase, message: "", hash: "", kind: "neutral" }),
      });
      const reviewData = {
        ...preparedData,
        expiresAt: getQuoteExpiresAt(preparedData.prepared),
        amount,
        currency: invoice.currency || "USDC",
        escrow: contractId,
        network: CONFIGURED_NETWORK,
        invoice,
        refresh,
      };
      setReview(reviewData);
      setBusy(false);
      return reviewData;
    } catch (error) {
      const walletLabel = wallet.adapter?.name || "your wallet";
      const mapped = error instanceof NetworkMismatchError
        ? `Network mismatch: expected ${error.expected}, actual ${error.actual ?? "unknown"}. Switch ${walletLabel} and retry.`
        : getMappedSimError(error);
      setState({
        phase: "Failed",
        message: mapped,
        hash: "",
        kind: "err",
      });
      setReview(null);
      setBusy(false);
      lock.current = false;
      return null;
    }
  }

  /**
   * Refreshes an expired (or open) review quote by re-running prepareFund and updating the fee and expiry.
   */
  async function refreshQuote() {
    if (!review || busy) return null;
    if (!address) {
      setState({ phase: "", message: "Connect a wallet before funding.", hash: "", kind: "neutral" });
      return null;
    }
    const { invoice, amount, refresh, escrow } = review;
    setBusy(true);
    setState({ phase: "Preparing", message: "", hash: "", kind: "neutral" });
    try {
      await assertWalletNetwork({ getNetwork: wallet.getNetwork, expected: CONFIGURED_NETWORK });
      const amountStroops = toStroops(amount);
      if (amountStroops <= 0n) throw new Error("Enter a positive amount.");
      if (amountStroops > remainingStroops(invoice)) throw new Error("Amount exceeds this invoice's remaining capacity.");
      const contractId = escrow || invoice.contractId || CONTRACT_ID;
      const preparedData = await prepareFund({
        contractId,
        investor: address,
        amountStroops,
        onStatus: (phase) => setState({ phase, message: "", hash: "", kind: "neutral" }),
      });
      const reviewData = {
        ...preparedData,
        expiresAt: getQuoteExpiresAt(preparedData.prepared),
        amount,
        currency: invoice.currency || "USDC",
        escrow: contractId,
        network: CONFIGURED_NETWORK,
        commitmentLockSecs: commitmentLockSecs || undefined,
        invoice,
        refresh,
      };
      setReview(reviewData);
      setBusy(false);
      return reviewData;
    } catch (error) {
      const walletLabel = wallet.adapter?.name || "your wallet";
      const mapped = error instanceof NetworkMismatchError
        ? `Network mismatch: expected ${error.expected}, actual ${error.actual ?? "unknown"}. Switch ${walletLabel} and retry.`
        : getMappedSimError(error);
      setState({
        phase: "Failed",
        message: mapped,
        hash: "",
        kind: "err",
      });
      setReview(null);
      setBusy(false);
      lock.current = false;
      return null;
    }
  }

  /**
   * Called when user confirms review. Opens the wallet to sign and submits the transaction.
   */
  async function confirm(onSuccess, explicitReview) {
    const currentReview = explicitReview || review;
    if (!currentReview) return null;
    if (isReviewExpired(currentReview)) {
      setState({
        phase: "",
        message: "Quote expired. Refresh the quote to continue.",
        hash: "",
        kind: "neutral",
      });
      return null;
    }
    setReview(null);
    setBusy(true);
    try {
      const result = await signAndSubmit({
        prepared: currentReview.prepared,
        investor: address,
        sign: wallet.signTransaction,
        onStatus: (phase) => setState({ phase, message: "", hash: "", kind: "neutral" }),
      });
      if (result.status === "SUCCESS") {
        setState({ phase: "Confirmed", message: "Funding confirmed.", hash: result.hash, kind: "ok" });
        const refreshFn = onSuccess || currentReview.refresh;
        if (refreshFn) {
          try {
            await refreshFn(result);
          } catch {
            setState({ phase: "Confirmed", message: "Funding confirmed. Invoice refresh failed; reload to update its balance.", hash: result.hash, kind: "ok" });
          }
        }
      } else if (result.status === "TIMEOUT") {
        trackedHash.current = result.hash;
        setState({ phase: "Pending confirmation", message: "Confirmation timed out. Check this transaction in the explorer before making another contribution.", hash: result.hash, kind: "neutral" });
        void tracker.track(result.hash, { label: `Funding ${invoiceId}`, invoiceId });
      } else {
        setState({ phase: "Failed", message: "The transaction failed on-chain.", hash: result.hash, kind: "err" });
      }
      return result;
    } catch (error) {
      const cancelled = isSignatureCancelled(error);
      const walletLabel = wallet.adapter?.name || "your wallet";
      setState({
        phase: cancelled ? "" : "Failed",
        message: error instanceof NetworkMismatchError
          ? `Network mismatch: expected ${error.expected}, actual ${error.actual ?? "unknown"}. Switch ${walletLabel} and retry.`
          : cancelled
            ? "Signature cancelled"
            : error?.message || "Funding failed.",
        hash: "",
        kind: cancelled ? "neutral" : "err",
      });
      return null;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  /**
   * Cancels transaction review without opening the wallet or calling signer.
   */
  function cancel() {
    setReview(null);
    setBusy(false);
    lock.current = false;
    setState({ phase: "", message: "", hash: "", kind: "neutral" });
  }

  /**
   * Backward-compatible direct fund execution (prepares and confirms).
   */
  async function fund(invoice, amount, refresh, opts) {
    const preparedData = await prepare(invoice, amount, refresh, opts);
    if (!preparedData) return null;
    return confirm(refresh, preparedData);
  }

  const pending = tracker.hasPendingFor(invoiceId);
  const displayedState = pendingTransaction
    ? {
        phase: "Pending confirmation",
        message: "Confirmation timed out. Check this transaction in the explorer before making another contribution.",
        hash: pendingTransaction.hash,
        kind: "neutral",
      }
    : state;

  return {
    address,
    connecting: connecting || wallet.connecting,
    connect,
    openPicker: wallet.openPicker,
    walletName: wallet.adapter?.name ?? null,
    prepare,
    refreshQuote,
    confirm,
    cancel,
    fund,
    review,
    busy,
    state: displayedState,
    pending,
  };
}

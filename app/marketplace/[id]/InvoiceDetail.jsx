"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import OfflineNotice from "@/components/pwa/OfflineNotice";
import FundingProgress from "@/components/FundingProgress";
import StatusBadge from "@/components/StatusBadge";
import RiskBadge from "@/components/RiskBadge";
import RiskFactorsCard from "@/components/RiskFactorsCard";
import ContractCard, { getContractCardLabels } from "@/components/ContractCard";
import EscrowRules from "@/components/escrow/EscrowRules";
import { useNotifications } from "@/components/NotificationsProvider";
import { useOptionalToast } from "@/components/toast/ToastProvider";
import ContributionsTable from "@/components/invoice/ContributionsTable";
import DocumentVerifier from "@/components/escrow/DocumentVerifier";
import TokenCheck, { useFundingTokenCheck } from "@/components/escrow/TokenCheck";
// ActivityFeed and FundersTable are only rendered for on-chain invoices;
// load them lazily so their modules never land in off-chain page bundles.
const ActivityFeed = dynamic(
  () => import("./ActivityFeed").catch(() => ({ default: () => null })),
  { ssr: false }
);
const FundersTable = dynamic(
  () => import("@/components/escrow/FundersTable").catch(() => ({ default: () => null })),
  { ssr: false }
);
import { fundInvoice, getEscrowLive, getInvoice, listInvoices } from "@/lib/api";
import BalanceHint from "@/components/wallet/BalanceHint";
import { validateContribution as checkApiContribution, creditedAmount } from "@/lib/contribution";
import { useOptionalWallet } from "@/components/wallet/WalletProvider";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter";
import SmeActionsCard from "@/components/sme/SmeActionsCard";
import LifecycleTimeline from "@/components/invoice/LifecycleTimeline";
import DueStatusBadge from "@/components/invoice/DueStatusBadge";
import YieldCalculator from "@/components/invest/YieldCalculator";
import TxReview from "@/components/invest/TxReview";
import { escrowFor } from "@/lib/escrow/registry";
import { loadCollateral } from "@/lib/escrow/collateral";
import { bpsToPercent, formatAmount, formatDate, fundedPercent, shortAddress } from "@/lib/format";
import * as money from "@/lib/money";
import { computeListMedians, scoreInvoice } from "@/lib/risk";
import { loadYieldTiers } from "@/lib/escrow/tiers";
// Pure helpers from validate.js — zero SDK dependency.  Off-chain pages import
// these without ever evaluating @stellar/stellar-sdk.
import { validateContribution, maxFillAmount, CODES } from "@/lib/escrow/validate";
import { loadFees } from "@/lib/escrow/fees";
import { parseToStroops, remainingStroops, stroopsToDisplay } from "@/lib/stellar/amount";
import { getDefaultStore } from "@/lib/stellar/txStore";
import { useOnChainFund } from "@/lib/hooks/useOnChainFund";
import { NETWORK } from "@/lib/config";
import { CONTRACT_ID, NETWORK, explorerTxUrl } from "@/lib/config";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { rich, translateKnown } from "@/lib/i18n/rich";
import { loadGovernance, governanceAlerts } from "@/lib/escrow/governance";
import { simulateContractCall } from "@/lib/stellar/soroban";

// loadConstraints depends on lib/stellar/rpc.js (which imports @stellar/stellar-sdk).
// Import it lazily so the SDK never loads for off-chain invoice pages.
let _constraintsModulePromise = null;
function lazyLoadConstraints() {
  if (!_constraintsModulePromise) {
    _constraintsModulePromise = import("@/lib/escrow/constraints");
  }
  return _constraintsModulePromise;
}

const ESCROW_STATUSES = ["open", "funded", "settled", "withdrawn", "cancelled"];

function onChainRemaining(inv) {
  try {
    return stroopsToDisplay(remainingStroops(inv));
  } catch {
    return Math.max(0, Number(inv.amount) - Number(inv.fundedAmount));
  }
}

function contributionErrorText(t, error, remaining, currency, locale) {
  switch (error) {
    case "REQUIRED":
      return t("invoice.error.required");
    case "NOT_A_NUMBER":
      return t("invoice.error.notANumber");
    case "NON_POSITIVE":
      return t("invoice.error.nonPositive");
    case "TOO_MANY_DECIMALS":
      return t("invoice.error.tooManyDecimals");
    case "EXCEEDS_REMAINING":
      return t("invoice.error.exceedsRemaining", { amount: formatAmount(remaining, currency, locale) });
    case "NOT_OPEN":
      return t("invoice.error.notOpen");
    default:
      return t("invoice.error.invalid");
  }
}

// Constraint codes with a dictionary entry (invoice.constraint.<CODE>).
const CONSTRAINT_KEYS = new Set([
  "PAUSED",
  "LEGAL_HOLD",
  "DEADLINE_PASSED",
  "NOT_OPEN",
  "FROZEN",
  "NOT_ALLOWLISTED",
  "ALLOWLIST_EXPIRED",
  "BELOW_FLOOR",
  "ABOVE_INVESTOR_CAP",
  "ABOVE_CAPACITY",
]);
const CONSTRAINT_KEYS = new Set(["PAUSED", "LEGAL_HOLD", "EXPIRED", "DEADLINE_PASSED", "NOT_OPEN", "BELOW_FLOOR", "ABOVE_INVESTOR_CAP", "ABOVE_CAPACITY"]);

// Display-only translation of the fixed English phases/messages emitted by
// useOnChainFund; dynamic messages (wallet/RPC errors) pass through unchanged.
const CHAIN_MESSAGES = {
  Preparing: "invoice.phase.preparing",
  "Waiting for signature": "invoice.phase.waitingSignature",
  Submitting: "invoice.phase.submitting",
  Confirmed: "invoice.phase.confirmed",
  "Pending confirmation": "invoice.phase.pending",
  Failed: "invoice.phase.failed",
  "Wallet connected.": "invoice.chain.walletConnected",
  "Connect Freighter before funding.": "invoice.chain.connectFirst",
  "Connect a wallet before funding.": "invoice.chain.connectFirst",
  "Funding confirmed.": "invoice.chain.confirmed",
  "Funding confirmed. Invoice refresh failed; reload to update its balance.": "invoice.chain.confirmedRefreshFailed",
  "Confirmation timed out. Check this transaction in the explorer before making another contribution.": "invoice.chain.timeout",
  "The transaction failed on-chain.": "invoice.chain.txFailed",
  "Retrying with updated account…": "invoice.phase.retryingWithUpdatedAccount",
  "Signature cancelled": "invoice.chain.cancelled",
  "Funding failed.": "invoice.fundingFailed",
};

// Exact decimal remaining capacity for API-only invoices (BigInt minor units, #1395).
function offChainRemaining(inv) {
  try {
    const currency = inv.currency || "USDC";
    return stroopsToDisplay(money.sub(money.parse(inv.amount, currency), money.parse(inv.fundedAmount ?? 0, currency), { clamp: true }));
  } catch {
    return Math.max(0, inv.amount - inv.fundedAmount);
  }
}

// ExitPanel uses @stellar/stellar-sdk and the Freighter browser API — SSR-unsafe.
// Lazy-load so the Soroban SDK never runs on the server.
const ExitPanel = dynamic(() => import("@/components/invest/ExitPanel"), { ssr: false });
// ClaimPanel uses @stellar/stellar-sdk and the Freighter browser API — SSR-unsafe.
// Lazy-load so the Soroban SDK never runs on the server.
const ClaimPanel = dynamic(() => import("@/components/invest/ClaimPanel"), { ssr: false });
// PositionCard reads the Soroban contract via lib/escrow/position.js — SSR-unsafe,
// so it is lazy-loaded like ExitPanel.
const PositionCard = dynamic(() => import("@/components/invest/PositionCard"), { ssr: false });

// Codes that disable the Fund button outright (amount edits cannot fix them).
const BLOCKING_CODES = new Set([
  CODES.PAUSED,
  CODES.LEGAL_HOLD,
  CODES.DEADLINE_PASSED,
  CODES.NOT_OPEN,
  CODES.FROZEN,
  CODES.NOT_ALLOWLISTED,
  CODES.ALLOWLIST_EXPIRED,
]);
const BLOCKING_CODES = new Set([CODES.PAUSED, CODES.LEGAL_HOLD, CODES.EXPIRED, CODES.DEADLINE_PASSED, CODES.NOT_OPEN]);

// Merge a background revalidation result. An offline fallback never replaces
// server-rendered data with demo data; it only flags the page as offline.
function mergeRevalidated(current, result) {
  if (result?.offline && current.data) return { ...current, loading: false, offline: true };
  return { loading: false, ...result };
}

const FALLBACK_WALLET = Object.freeze({
  address: "",
  adapter: freighterAdapter,
  adapters: [freighterAdapter],
  getAddress: () => freighterAdapter.getAddress(),
  openPicker: () => {},
});

export default function InvoiceDetail({ id, initialInvoice = null, loadConstraintsFn = null }) {
export default function InvoiceDetail({ id, initialInvoice = null, loadConstraintsFn = loadConstraints, loadFeesFn = loadFees }) {
  // With server-prefetched data (#1522) the first render is complete: no skeleton, no fetch.
  const [state, setState] = useState(() =>
    initialInvoice ? { loading: false, data: initialInvoice, offline: false } : { loading: true, data: null, offline: false },
  );
  const t = useT();
  const locale = useLocale();
  const [medians, setMedians] = useState(null);
  const [amount, setAmount] = useState("");
  const [msg, setMsg] = useState(null);
  const toast = useOptionalToast();
  const [busy, setBusy] = useState(false);
  const [contribVersion, setContribVersion] = useState(0);
  const [rules, setRules] = useState({ loading: false, data: null, error: null });
  const [fees, setFees] = useState({ loading: false, data: null, error: null });
  const [collateral, setCollateral] = useState({ loading: false, data: undefined });
  const [tiers, setTiers] = useState([]);
  const [selectedTierLockSecs, setSelectedTierLockSecs] = useState(0);
  const [tiers, setTiers] = useState([]);
  const [selectedTierLockSecs, setSelectedTierLockSecs] = useState(0);
  const { follow, unfollow, isFollowing } = useNotifications();
  const [walletAddress, setWalletAddress] = useState(null);
  const [positionNonce, setPositionNonce] = useState(0);
  const refreshPosition = useCallback(() => setPositionNonce((n) => n + 1), []);
  const [balanceValidation, setBalanceValidation] = useState({ ok: true, message: null });
  const inv = state.data;
  // Resolve the invoice's escrow once; every on-chain reader below uses this id.
  const escrow = useMemo(() => escrowFor(inv), [inv]);
  const contractId = escrow?.contractId ?? null;
  const noEscrow = Boolean(inv?.onChain && !contractId);
  const tokenCheck = useFundingTokenCheck(inv, { enabled: Boolean(inv?.onChain), contractId });
  const apiLock = useRef(false);
  const refreshInvoice = useCallback(async () => {
    const [invoice, live] = await Promise.all([getInvoice(id), getEscrowLive().catch(() => null)]);
    if (invoice.data && contractId && live?.contractId === contractId && live.escrow?.invoice_id === id) {
      const liveEscrow = live.escrow;
      invoice.data = {
        ...invoice.data,
        amount: stroopsToDisplay(BigInt(liveEscrow.funding_target ?? liveEscrow.amount)),
        fundedAmount: stroopsToDisplay(BigInt(liveEscrow.funded_amount)),
        status: ESCROW_STATUSES[liveEscrow.status] ?? invoice.data.status,
      };
    }
    setState({ loading: false, ...invoice });
  }, [id, contractId]);
  // Without a WalletProvider (isolated renders, embeds) fall back to Freighter directly.
  const wallet = useOptionalWallet() ?? FALLBACK_WALLET;
  const chain = useOnChainFund(id, refreshInvoice, contractId);
  // Prefer the account explicitly connected for signing; fall back to the detected wallet.
  const investorAddress = chain.address || wallet.address || walletAddress;

  useEffect(() => {
    let alive = true;
    wallet.getAddress().then((a) => alive && setWalletAddress(a));
    return () => {
      alive = false;
    };
  }, [wallet]);

  // A router refresh re-renders the server page and hands us fresh initial data.
  const seenInitial = useRef(initialInvoice);
  useEffect(() => {
    if (!initialInvoice || seenInitial.current === initialInvoice) return;
    seenInitial.current = initialInvoice;
    setState((s) => ({ ...s, loading: false, data: initialInvoice }));
  }, [initialInvoice]);

  // Load (or, with initialInvoice, revalidate in the background) after mount.
  useEffect(() => {
    let alive = true;
    getInvoice(id).then((r) => alive && setState((s) => mergeRevalidated(s, r)));
    // List medians only refine the risk score; a failed list load never blocks the page.
    Promise.resolve()
      .then(() => listInvoices())
      .then((listRes) => {
        if (alive && listRes?.data) setMedians(computeListMedians(listRes.data));
      })
      .catch(() => { });
    return () => {
      alive = false;
    };
  }, [id]);


  // Derive contract ID early so effects can use it as a dependency.
  const escrow = escrowFor(inv);
  const contractId = escrow?.contractId ?? null;

  // Read the escrow's funding constraints (re-reads investor-scoped rules when wallet connects).
  // Read the escrow's fee parameters once per page view (on-chain only).
  useEffect(() => {
    if (!inv?.onChain) return undefined;
    let alive = true;
    const feeContractId = escrowFor(inv)?.contractId || CONTRACT_ID;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Fetch escrow fees on mount
    setFees({ loading: true, data: null, error: null });
    loadFeesFn({ contractId: feeContractId })
      .then((data) => alive && setFees({ loading: false, data, error: null }))
      .catch((err) => alive && setFees({ loading: false, data: null, error: err?.message || "fee read failed" }));
    return () => {
      alive = false;
    };
  }, [inv, loadFeesFn]);

  // Read the escrow's funding constraints once per page view (on-chain only).
  useEffect(() => {
    if (!inv?.onChain || !contractId) return undefined;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Fetch escrow constraints on mount
    setRules({ loading: true, data: null, error: null });
    loadConstraintsFn(investorAddress ? { investor: investorAddress } : {})
    // Use the injected loader when provided (tests); otherwise lazy-load the
    // SDK-dependent constraints module so it never ships for off-chain pages.
    const constraintsCall = loadConstraintsFn
      ? Promise.resolve().then(() => loadConstraintsFn({}))
      : lazyLoadConstraints().then((mod) => mod.loadConstraints({}));
    constraintsCall
    loadConstraintsFn({ contractId })
      .then((data) => alive && setRules({ loading: false, data, error: null }))
      .catch((err) => alive && setRules({ loading: false, data: null, error: err?.message || "read failed" }));
    return () => {
      alive = false;
    };
  }, [inv?.onChain, investorAddress, loadConstraintsFn]);
  }, [inv?.onChain, contractId, loadConstraintsFn]);

  // Load governance data (version, pending admin/upgrade/fee schedule, etc.)
  const [govState, setGovState] = useState(null);
  const [govAlerts, setGovAlerts] = useState([]);
  useEffect(() => {
    let alive = true;
    const invitationId = inv?.id;
    if (!invitationId) return () => { alive = false };
    // Use the escrow contract from the invoice
    const escrow = escrowFor(inv);
    const contractId = escrow?.contractId;
    if (!contractId) return () => { alive = false };
    try {
      const governance = loadGovernance({ contractId, call: simulateContractCall });
      setGovState(governance);
      // Compute alerts with approximate current time
      const nowSeconds = Math.floor(Date.now() / 1000);
      setGovAlerts(governanceAlerts(governance, nowSeconds));
    } catch (err) {
      setGovState(null);
      setGovAlerts([]);
    }
    return () => { alive = false };
  }, [inv?.id]);

  // Load governance data (version, pending admin/upgrade/fee schedule, etc.)
  const [govState, setGovState] = useState(null);
  const [govAlerts, setGovAlerts] = useState([]);
  useEffect(() => {
    let alive = true;
    const invitationId = inv?.id;
    if (!invitationId) return () => { alive = false };
    // Use the escrow contract from the invoice
    const escrow = escrowFor(inv);
    const contractId = escrow?.contractId;
    if (!contractId) return () => { alive = false };
    try {
      const governance = loadGovernance({ contractId, call: simulateContractCall });
      setGovState(governance);
      // Compute alerts with approximate current time
      const nowSeconds = Math.floor(Date.now() / 1000);
      setGovAlerts(governanceAlerts(governance, nowSeconds));
    } catch (err) {
      setGovState(null);
      setGovAlerts([]);
    }
    return () => { alive = false };
  }, [inv?.id]);

  // Load SME collateral commitment for on-chain invoices (#1648).
  useEffect(() => {
    if (!inv?.onChain || !contractId) return undefined;
    let alive = true;
    setCollateral({ loading: true, data: undefined });
    loadCollateral({ contractId })
      .then((data) => alive && setCollateral({ loading: false, data }))
      .catch(() => alive && setCollateral({ loading: false, data: undefined }));
    return () => {
      alive = false;
    };
    // contractId derives from inv; re-run only when inv.onChain flips or contractId changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inv?.onChain, contractId]);

  // Load yield tiers once per page view (on-chain only); silently ignore failures.
  useEffect(() => {
    if (!inv?.onChain) return undefined;
    let alive = true;
    loadYieldTiers({})
      .then((data) => {
        if (alive) {
          setTiers(data);
          setSelectedTierLockSecs(0);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [inv?.onChain]);

  // Load yield tiers once per page view (on-chain only); silently ignore failures.
  useEffect(() => {
    if (!inv?.onChain) return undefined;
    let alive = true;
    loadYieldTiers({})
      .then((data) => {
        if (alive) {
          setTiers(data);
          setSelectedTierLockSecs(0);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [inv?.onChain]);

  // Status-level blockers (paused / legal hold / deadline / not open) apply
  // regardless of the typed amount; checked with a zero amount so amount
  // rules never mask them (status codes sort first in validateContribution).
  const blocking = useMemo(() => {
    if (!inv?.onChain || !rules.data) return null;
    const v = validateContribution(0n, rules.data);
    // @ts-expect-error BLOCKING_CODES is a Set<string> narrowed from literal codes
    return !v.ok && BLOCKING_CODES.has(v.code) ? v : null;
  }, [inv?.onChain, rules.data]);

  // Validate the typed amount against the on-chain constraints. Runs only
  // when constraints loaded; a failed read falls back to amount > 0.
  const validation = useMemo(() => {
    if (!inv?.onChain || !rules.data || blocking) return null;
    if (!amount.trim()) return null;
    const stroops = parseToStroops(amount);
    if (stroops === null || stroops <= 0n) {
      return { ok: false, code: "INVALID", message: t("invoice.error.invalidPrecision") };
    }
    return validateContribution(stroops, rules.data);
  }, [inv?.onChain, rules.data, blocking, amount, t]);
  // Localized text for a constraint result; falls back to the lib message.
  const constraintText = (v) => (v && CONSTRAINT_KEYS.has(v.code) ? t(`invoice.constraint.${v.code}`) : v?.message);
  const chainText = (text) => translateKnown(t, CHAIN_MESSAGES, text);
  const maxFill = rules.data ? maxFillAmount(rules.data) : null;
  const selectedTier = tiers.find((t) => t.lockSecs === selectedTierLockSecs) ?? null;
  const commitmentLockSecs = selectedTier ? selectedTier.lockSecs : undefined;
  const fundDisabled = busy || state.offline || noEscrow || blocking !== null || (validation !== null && !validation.ok);

  async function handleConfirmReview() {
    const fundedInput = chain.review?.amount || amount.trim();
    const result = await chain.confirm(refreshInvoice);
    if (result?.status === "SUCCESS") {
      if (result.hash) {
        try {
          const store = getDefaultStore();
          store.add({
            hash: result.hash,
            label: `Fund ${inv.id} (${fundedInput} ${inv.currency || "USDC"})`,
            invoiceId: inv.id,
            performanceFeeBps: fees.data?.performanceFeeBps ?? null,
          });
          store.update(result.hash, { status: "SUCCESS" });
        } catch {
          // Non-fatal: localStorage may be unavailable.
        }
      }
      setAmount("");
      follow(id); // auto-follow so future status changes surface in the bell
      refreshPosition();
    }
  }

  async function onFund(e) {
    e.preventDefault();
    if (noEscrow) {
      setMsg({ kind: "err", text: t("invoice.contractNotRegistered") });
      return;
    }
    if (inv?.onChain && rules.data) {
      const stroops = parseToStroops(amount);
      if (stroops === null || stroops <= 0n) {
        setMsg({ kind: "err", text: t("invoice.error.nonPositive") });
        return;
      }
      const v = validateContribution(stroops, rules.data);
      if (!v.ok) {
        setMsg({ kind: "err", text: constraintText(v) });
        return;
      }
    }
    if (inv?.onChain) {
      // On-chain invoices: simulate & prepare fund(investor, amount), opening review dialog.
      const fundedInput = amount.trim();
      await chain.prepare(inv, fundedInput, refreshInvoice, { commitmentLockSecs });
      const result = await chain.fund(inv, fundedInput, refreshInvoice, { commitmentLockSecs });
      if (result?.status === "SUCCESS") {
        if (result.hash) {
          try {
            const store = getDefaultStore();
            store.add({
              hash: result.hash,
              label: t("invoice.txLabel", { id: inv.id, amount: fundedInput, currency: inv.currency || "USDC" }),
              invoiceId: inv.id,
              performanceFeeBps: fees.data?.performanceFeeBps ?? null,
            });
            store.update(result.hash, { status: "SUCCESS" });
          } catch {
            // Non-fatal: localStorage may be unavailable.
          }
        }
        setAmount("");
        follow(id); // auto-follow so future status changes surface in the bell
        refreshPosition();
      }
      return;
    }
    if (apiLock.current) return;
    // API invoices: reject amounts above the remaining capacity or on closed invoices (#1396).
    const check = checkApiContribution(amount, inv);
    if (!check.ok) {
      setMsg({ kind: "err", text: contributionErrorText(t, check.error, remaining, inv.currency, locale) });
      return;
    }
    // Exact decimal validation (no float coercion); unknown currencies fall back to a numeric check.
    let valid;
    try {
      valid = money.parse(amount.trim(), inv?.currency || "USDC") > 0n;
    } catch (err) {
      valid = err instanceof RangeError && /Unsupported currency/.test(err.message) ? Number(amount) > 0 : false;
    }
    const n = Number(amount);
    if (!valid) {
      setMsg({ kind: "err", text: t("invoice.error.nonPositive") });
      return;
    }
    const before = inv;
    apiLock.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const { data } = await fundInvoice(id, n);
      setState((s) => ({ ...s, data }));
      setContribVersion((v) => v + 1);
      setAmount("");
      follow(id); // auto-follow so future status changes surface in the bell
      // Report what the API actually credited, not what was typed (#1396).
      const credited = creditedAmount(before, data);
      const partial = credited > 0 && credited < n;
      const text = partial
        ? t("invoice.partialRecorded", { amount: formatAmount(credited, data.currency, locale) })
        : t("invoice.contributionRecorded", { amount: formatAmount(credited > 0 ? credited : n, data.currency, locale) });
      // Fund results are announced as toasts when the app shell provides them (#1399).
      if (toast) toast.push({ kind: partial ? "warning" : "success", title: t("invoice.toast.recorded"), description: text });
      else setMsg({ kind: partial ? "warn" : "ok", text });
    } catch (err) {
      if (err.status === 409) {
        // The invoice closed meanwhile: refresh it and explain instead of a raw API error.
        const refreshed = await getInvoice(id);
        setState((s) => ({ ...s, ...refreshed }));
        setMsg({ kind: "err", text: t("invoice.error.notOpen") });
      } else {
        const text = err.message || t("invoice.fundingFailed");
        if (toast) toast.push({ kind: "error", title: t("invoice.toast.failed"), description: text });
        else setMsg({ kind: "err", text });
      }
    } finally {
      apiLock.current = false;
      setBusy(false);
    }
  }

  // Refresh invoice data after a successful exit action
  function onContribRefresh() {
    getInvoice(id).then((r) => setState({ loading: false, ...r }));
    refreshPosition();
  }

  if (state.loading) {
    return (
      <section className="section"><div className="container"><div className="skeleton" style={{ minHeight: 320 }} /></div></section>
    );
  }

  if (!inv) {
    return (
      <section className="section">
        <div className="container center">
          <h1 style={{ fontSize: "2rem" }}>{t("invoice.notFound.title")}</h1>
          <p className="lead">{rich(t("invoice.notFound.body"), { id: <code>{id}</code> })}</p>
          <Link href="/marketplace" className="btn btn-primary">{t("invoice.notFound.back")}</Link>
        </div>
      </section>
    );
  }

  const pct = fundedPercent(inv);
  const remaining = inv.onChain ? onChainRemaining(inv) : offChainRemaining(inv);
  const fundingBusy = inv.onChain ? chain.busy || chain.connecting : busy;
  const isCancelled = inv.status === "cancelled";
  const isExpired = Boolean(
    inv.onChain && (rules.data?.expired === true || inv.fundingExpired === true || inv.expired === true),
  );
  const timelineEscrow =
    inv.onChain && rules.data
      ? {
          funding_deadline: rules.data.fundingDeadline ?? undefined,
          is_funding_expired: rules.data.expired === true,
        }
      : null;
  const risk = scoreInvoice(inv, undefined, medians);
  // Note: escrow and contractId are already derived above the hooks for use in effects.

  async function refreshOnChainInvoice() {
    const { readSmeEscrow } = await import("@/lib/stellar/soroban");
    const source = wallet.address || (await wallet.getAddress());
    if (!source) return refreshInvoice();
    // @ts-expect-error readSmeEscrow accepts source in its options at runtime
    const { escrow } = await readSmeEscrow({ contractId, source });
    const statusIndex = Number(escrow.status);
    const status = ESCROW_STATUSES[statusIndex];
    if (!status) throw new Error(t("invoice.error.unknownStatus", { status: statusIndex }));
    const fundedAmount = stroopsToDisplay(BigInt(escrow.funded_amount ?? escrow.fundedAmount ?? 0));
    setState((current) => ({
      ...current,
      data: { ...current.data, status, fundedAmount },
    }));
  }

  return (
    <section className="section invoice-detail">
      <div className="container">
        <Link href="/marketplace" className="muted">{t("invoice.back")}</Link>
        <div className="invoice-head" style={{ marginTop: 14, marginBottom: 24 }}>
          <div>
            <div className="invoice-id">{inv.id}</div>
            <h1 style={{ fontSize: "clamp(1.7rem,4vw,2.4rem)", margin: "4px 0" }}>{inv.sme}</h1>
            <div className="muted">{t("invoice.debtor", { name: inv.debtor })}</div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <StatusBadge status={inv.status} live />
            {risk.band && <RiskBadge band={risk.band} score={risk.score} factors={risk.factors} />}
            {inv.onChain && <StatusBadge kind="chain" />}
            <button
              className="btn-ghost"
              aria-pressed={isFollowing(id)}
              aria-label={isFollowing(id) ? t("invoice.unfollowAria") : t("invoice.followAria")}
              onClick={() => (isFollowing(id) ? unfollow(id) : follow(id))}
            >
              {isFollowing(id) ? t("invoice.following") : t("invoice.follow")}
            </button>
          </div>
        </div>
        <OfflineNotice {...state} />

        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="card">
            <h3>{t("invoice.terms")}</h3>
            <div className="kv" style={{ marginTop: 12 }}>
              <div><span className="k">{t("invoice.faceValue")}</span>{formatAmount(inv.amount, inv.currency, locale)}</div>
              <div><span className="k">{t("invoice.investorYield")}</span>{bpsToPercent(inv.yieldBps, locale)}</div>
              <div>
                <span className="k">{t("invoice.dueDate")}</span>
                <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  {formatDate(inv.dueDate)} <DueStatusBadge invoice={inv} expired={isExpired} />
                  {formatDate(inv.dueDate, locale)} <DueStatusBadge invoice={inv} />
                </span>
              </div>
              <div><span className="k">{t("invoice.remaining")}</span>{formatAmount(remaining, inv.currency, locale)}</div>
              {inv.smeAddress && <div style={{ gridColumn: "1 / -1" }}><span className="k">{t("invoice.smeWallet")}</span><span className="mono">{shortAddress(inv.smeAddress, 8)}</span></div>}
              {inv.onChain && collateral.data !== undefined && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <span className="k">{t("invoice.collateral.label")}</span>
                  {collateral.data === null
                    ? t("invoice.collateral.none")
                    : t("invoice.collateral.amount", { amount: collateral.data.amount, asset: collateral.data.asset })}
                </div>
              )}
            </div>
            <div style={{ marginTop: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.9rem" }} className="muted">
                <span>{t("invoice.funded")}</span><span>{formatAmount(inv.fundedAmount, inv.currency, locale)} · {pct}%</span>
              </div>
              <div style={{ marginTop: 6 }}>
                <FundingProgress funded={inv.fundedAmount} target={inv.amount} currency={inv.currency} size="md" />
              </div>
            </div>
            {inv.onChain && rules.data && <EscrowRules constraints={rules.data} currency={inv.currency} />}
          </div>

          <div className="card funding-card">
            <h3>{t("invoice.fundHeading")}</h3>
            {inv.onChain && (
              <div className="wallet-connection">
                <p className="muted">
                  {chain.address ? t("invoice.wallet.connected", { address: shortAddress(chain.address, 8) }) : t("invoice.wallet.prompt")}
                  {wallet.adapter?.name ? ` (${wallet.adapter.name})` : ""} &middot; {NETWORK}
                </p>
                <button
                  type="button"
                  className="btn btn-ghost focus-ring"
                  onClick={() => (wallet.adapters.length > 1 ? wallet.openPicker() : chain.connect())}
                  disabled={fundingBusy || chain.pending}
                >
                  {chain.connecting ? t("invoice.wallet.connecting") : chain.address ? t("invoice.wallet.reconnect") : t("invoice.wallet.connect")}
                </button>
              </div>
            )}
            {inv.status === "open" && isExpired ? (
              <div className="notice notice-warn" role="status" style={{ marginTop: 12 }} data-testid="funding-expired-notice">
                {t("invoice.expired.explanation")}
              </div>
            ) : inv.status === "open" ? (
              <form className="form" onSubmit={onFund} style={{ marginTop: 12 }}>
                {noEscrow && (
                  <div className="notice notice-warn" role="alert" style={{ marginBottom: 10 }}>
                    {t("invoice.contractNotRegistered")}. {t("invoice.fundingDisabledNoEscrow")}
                  </div>
                )}
                <div className="field">
                  <label htmlFor="amount">{t("invoice.amountLabel", { currency: inv.currency })}</label>
                  <div className="amount-row">
                    <input
                      id="amount"
                      className="focus-ring"
                      type="text"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      placeholder={t("invoice.amountPlaceholder", { amount: remaining })}
                      aria-invalid={validation && !validation.ok ? true : undefined}
                      aria-describedby="amount-error amount-hint amount-balance"
                      disabled={fundingBusy || noEscrow || (inv.onChain && chain.pending)}
                    />
                    {inv.onChain && maxFill !== null && maxFill > 0n && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-max"
                        onClick={() => setAmount(stroopsToDisplay(maxFill))}
                      >
                        Max
                      </button>
                    )}
                    {!inv.onChain && Number(remaining) > 0 && (
                      <button type="button" className="btn btn-ghost btn-max" onClick={() => setAmount(String(remaining))}>
                        Max
                      </button>
                    )}
                  </div>
                  <span className="hint" id="amount-hint">
                    {inv.onChain && rules.loading
                      ? t("invoice.hint.checkingRules")
                      : inv.onChain
                        ? t("invoice.hint.onChain", { amount: remaining, currency: inv.currency })
                        : t("invoice.hint.demo")}
                  </span>
                  <span className="field-error" id="amount-error" aria-live="polite">
                    {validation && !validation.ok ? constraintText(validation) : ""}
                  </span>
                  <span id="amount-balance">
                    <BalanceHint currency={inv.currency} address={investorAddress} amount={amount} onUseMax={(v) => setAmount(v)} onValidation={setBalanceValidation} />
                  </span>
                </div>
                {inv.onChain && rules.error && (
                  <div className="notice notice-warn" role="status" style={{ marginBottom: 10 }}>
                    {t("invoice.rulesError")}
                  </div>
                )}
                {inv.onChain && tiers.length > 0 && (
                  <div className="field" style={{ marginBottom: 10 }}>
                    <label htmlFor="tier-select">{t("invoice.tier.label")}</label>
                    <select
                      id="tier-select"
                      className="focus-ring"
                      value={selectedTierLockSecs}
                      onChange={(e) => setSelectedTierLockSecs(Number(e.target.value))}
                      disabled={fundingBusy || chain.pending}
                    >
                      <option value={0}>{t("invoice.tier.base")} · {bpsToPercent(inv.yieldBps)}</option>
                      {tiers.map((tier) => (
                        <option key={tier.lockSecs} value={tier.lockSecs}>
                          {t("invoice.tier.option", {
                            lockDays: Math.round(tier.lockSecs / 86400),
                            yield: bpsToPercent(tier.yieldBps),
                          })}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {inv.onChain && <TokenCheck invoice={inv} check={tokenCheck} />}
                <button
                  className="btn btn-primary focus-ring"
                  disabled={
                    fundDisabled ||
                    fundingBusy ||
                    !balanceValidation.ok ||
                    !tokenCheck.ok ||
                    (inv.onChain && (!chain.address || chain.pending)) ||
                    (!inv.onChain && amount.trim() !== "" && !checkApiContribution(amount, inv).ok)
                  }
                >
                  {inv.onChain && chain.busy
                    ? `${chainText(chain.state.phase)}...`
                    : busy
                      ? t("invoice.submitting")
                      : blocking
                        ? constraintText(blocking)
                        : inv.onChain
                          ? t("invoice.signAndFund")
                          : t("invoice.fundInvoice")}
                </button>
                {state.offline && (
                  <div className="muted" style={{ marginTop: 8, fontSize: "0.85rem" }}>
                    {t("invoice.offlineFunding")}
                  </div>
                )}
              </form>
            ) : (
              <p className="muted" style={{ marginTop: 12 }}>
                {rich(t(isCancelled ? "invoice.closed.cancelled" : "invoice.closed.other"), {
                  status: <strong>{ESCROW_STATUSES.includes(inv.status) ? t(`invoice.statusWord.${inv.status}`) : inv.status}</strong>,
                })}
              </p>
            )}
            {inv.onChain && (
              <div className="funding-status" role="status" aria-live="polite" aria-atomic="true">
                {(chain.state.phase || chain.state.message) && (
                  <div className={`notice notice-${chain.state.kind}`}>
                    {chain.state.phase && <strong>{chainText(chain.state.phase)}</strong>}
                    {chain.state.message && <p>{chainText(chain.state.message)}</p>}
                    {chain.state.hash && (
                      <a className="focus-ring tx-hash" href={explorerTxUrl(chain.state.hash, NETWORK)} target="_blank" rel="noopener noreferrer">
                        {t("invoice.viewTx", { hash: chain.state.hash })}
                      </a>
                    )}
                    {chain.state.phase === "Confirmed" && chain.state.hash && (
                      <div style={{ marginTop: 10 }}>
                        <Link
                          className="btn btn-ghost focus-ring"
                          href={`/marketplace/${encodeURIComponent(inv.id)}/receipt?tx=${encodeURIComponent(chain.state.hash)}`}
                        >
                          {t("invoice.viewReceipt")}
                        </Link>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            {msg && <div role="status" aria-live="polite" className={`notice notice-${msg.kind}`} style={{ marginTop: 14 }}>{msg.text}</div>}

            {/* ── Transaction review dialog before signing ── */}
            {chain.review && (
              <TxReview
                open={Boolean(chain.review)}
                amount={chain.review.amount}
                currency={inv.currency || "USDC"}
                escrow={chain.review.escrow || contractId}
                fee={chain.review.fee}
                network={chain.review.network || NETWORK}
                yieldBps={inv.yieldBps}
                fees={fees.data}
                feeError={fees.error}
                commitmentLockSecs={chain.review.commitmentLockSecs}
                commitmentLockSecs={chain.review.commitmentLockSecs}
                expiresAt={chain.review.expiresAt}
                onConfirm={handleConfirmReview}
                onRefresh={chain.refreshQuote}
                onCancel={chain.cancel}
                busy={chain.busy}
              />
            )}

            {/* ── Investor position card (on-chain invoices, connected wallet only) ── */}
            {inv.onChain && investorAddress && contractId && (
              <PositionCard
                contractId={contractId}
                investor={investorAddress}
                currency={inv.currency || "USDC"}
                refreshKey={positionNonce}
              />
            )}

            {/* ── Investor exit panel (on-chain invoices, connected wallet only) ── */}
            {inv.onChain && investorAddress && (
              <ExitPanel
                investorAddress={investorAddress}
                invoiceStatus={inv.status}
                expired={isExpired}
                onContribRefresh={onContribRefresh}
              />
            )}

            {/* ── Investor payout-claim panel (settled on-chain invoices only) ── */}
            {inv.onChain &&
              investorAddress &&
              contractId &&
              (inv.status === "settled" || inv.status === "withdrawn") && (
                <ClaimPanel
                  contractId={contractId}
                  investorAddress={investorAddress}
                  onClaimRefresh={onContribRefresh}
                />
              )}

            {/* Prompt to connect wallet if not connected and invoice is on-chain */}
            {inv.onChain && !investorAddress && (
              <p className="muted exit-wallet-prompt" style={{ marginTop: 16, fontSize: "0.9rem" }}>
                {t("invoice.exitWalletPrompt")}
              </p>
            )}
          </div>
        </div>

        <div style={{ marginTop: 20 }}>
          <YieldCalculator
            invoiceId={inv.id}
            amount={amount}
            yieldBps={inv.yieldBps}
            tierYieldBps={selectedTier ? selectedTier.yieldBps : undefined}
            dueDate={inv.dueDate}
            currency={inv.currency || "USDC"}
            fees={inv.onChain ? fees.data : null}
            feeError={inv.onChain ? fees.error : null}
          />
        </div>

        {inv.onChain && (
          <div style={{ marginTop: 20 }}>
            {contractId && <SmeActionsCard contractId={contractId} currency={inv.currency} onRefresh={refreshOnChainInvoice} />}
          </div>
        )}
        <div style={{ marginTop: 24 }}>
          <LifecycleTimeline invoice={inv} escrow={timelineEscrow} />
          <LifecycleTimeline
            invoice={inv}
            escrow={
              inv.onChain && rules.data && (rules.data.fundingDeadline != null || rules.data.fundingDeadlineExtensions != null)
                ? {
                    funding_deadline: rules.data.fundingDeadline,
                    funding_deadline_extensions: rules.data.fundingDeadlineExtensions,
                  }
                : null
            }
          />
        </div>

        {risk.band && (
          <div style={{ marginTop: 24 }}>
            <RiskFactorsCard risk={risk} />
          </div>
        )}

        {inv.onChain ? (
          <>
            <div style={{ marginTop: 20 }}>
              {escrow ? (
                <ContractCard
                  contractId={escrow.contractId}
                  network={NETWORK}
                  labels={getContractCardLabels(t, NETWORK)}
                />
              ) : inv.status !== "open" ? (
                <div className="notice notice-warn" role="alert">
                  {t("invoice.contractNotRegistered")}
                </div>
              {/* Warning banner for pending governance changes }}
              {govAlerts.length > 0 && (
                <div className="notice notice-warn" style={{ marginTop: 12, padding: 12, borderRadius: 4 }}>
                  <strong>{t("governance.title")}:</strong> {govAlerts.map((a, i) => (
                    <React.Fragment key={i}>
                      {a.title}: {a.detail}
                    </React.Fragment>
                  ))}</div>
              )}
              ) : null}
              {/* Warning banner for pending governance changes }}
              {govAlerts.length > 0 && (
                <div className="notice notice-warn" style={{ marginTop: 12, padding: 12, borderRadius: 4 }}>
                  <strong>{t("governance.title")}:</strong> {govAlerts.map((a, i) => (
                    <React.Fragment key={i}>
                      {a.title}: {a.detail}
                    </React.Fragment>
                  ))}</div>
              )}
            </div>
            {contractId && <FundersTable contractId={contractId} currency={inv.currency} />}
            {contractId && <div style={{ marginTop: 20 }}><DocumentVerifier contractId={contractId} /></div>}
          </>
        ) : (
          <div style={{ marginTop: 20 }}>
            <ContributionsTable
              invoiceId={inv.id}
              currency={inv.currency}
              connectedAddress={investorAddress}
              refreshKey={contribVersion}
              offline={state.offline}
            />
          </div>
        )}
        {inv.onChain && <div style={{ marginTop: 20 }}><ActivityFeed invoiceId={inv.id} contractId={contractId} /></div>}
        {inv.onChain && contractId && (
          <div style={{ marginTop: 20 }}>
            <ActivityFeed invoiceId={inv.id} contractId={contractId} />
          </div>
        )}
      </div>
    </section>
  );
}

"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { calculateNetWithdrawal, deriveSmeActions, validateRepayAmount } from "@/lib/smeActions";
import { formatStroops, stroopsToDisplay } from "@/lib/stellar/amount";
import { explorerTxUrl } from "@/lib/stellar/index";
import { readSmeEscrow, submitRepay, submitSmeAction } from "@/lib/stellar/soroban";
import { isSignatureCancelled } from "@/lib/stellar/wallet/adapter";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter";
import { createAdapterSigner, selectWalletAdapter } from "@/lib/stellar/wallet/signer";
import { useOptionalWallet } from "@/components/wallet/WalletProvider.jsx";

/**
 * @param {object} props
 * @param {string} props.contractId
 * @param {string} props.currency
 * @param {() => void | Promise<void>} [props.onRefresh]
 */
export default function SmeActionsCard({
  contractId,
  currency,
  onRefresh,
}) {
  const locale = useLocale();
  const t = useT();
  const [wallet, setWallet] = useState(/** @type {string | null} */ (null));
  const [snapshot, setSnapshot] = useState(/** @type {any} */ (null));
  const [loadError, setLoadError] = useState(/** @type {string | null} */ (null));
  const [selectedAction, setSelectedAction] = useState(/** @type {"withdraw" | "settle" | "repay" | null} */ (null));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(/** @type {{ kind: string, text: string, href?: string } | null} */ (null));
  const [repayAmount, setRepayAmount] = useState("");
  const [repayError, setRepayError] = useState(/** @type {string | null} */ (null));
  const dialogRef = useRef(/** @type {HTMLDialogElement | null} */ (null));
  const repayInputId = useId();
  const repayErrorId = useId();
  const walletContext = useOptionalWallet();
  const activeAdapter = selectWalletAdapter(walletContext) || (walletContext ? null : freighterAdapter);

  const resolveAddress = useCallback(async () => {
    if (!walletContext) return freighterAdapter.getAddress();
    if (walletContext.address) return walletContext.address;
    return walletContext.getAddress();
  }, [walletContext]);

  const loadEscrow = useCallback(async (source) => {
    const currentWallet = source || await resolveAddress();
    if (!currentWallet) return { wallet: null, snapshot: null };
    // @ts-expect-error readSmeEscrow accepts source in its options at runtime
    const result = await readSmeEscrow({ contractId, source: currentWallet });
    const fundedAmount = result.escrow.funded_amount ?? result.escrow.fundedAmount ?? 0;
    result.netWithdrawal = calculateNetWithdrawal(fundedAmount, result.protocolFeeBps);
    return { wallet: currentWallet, snapshot: result };
  }, [contractId, resolveAddress]);

  const applyEscrowState = useCallback(({ wallet: nextWallet, snapshot: nextSnapshot }) => {
    setWallet(nextWallet);
    setSnapshot(nextSnapshot);
    if (
      nextSnapshot?.shortfall !== undefined &&
      nextSnapshot?.shortfall !== null &&
      BigInt(nextSnapshot.shortfall) > 0n
    ) {
      setRepayAmount(stroopsToDisplay(nextSnapshot.shortfall));
    } else {
      setRepayAmount("");
    }
    setRepayError(null);
    setLoadError(null);
  }, []);

  const refresh = useCallback(async (source) => {
    applyEscrowState(await loadEscrow(source));
  }, [applyEscrowState, loadEscrow]);

  useEffect(() => {
    let active = true;
    loadEscrow().then(
      (next) => {
        if (active) applyEscrowState(next);
      },
      (error) => {
        if (active) setLoadError(error.message || t("sme.loadError"));
      },
    );
    return () => {
      active = false;
    };
  }, [applyEscrowState, loadEscrow, t]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !selectedAction || dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }, [selectedAction]);

  const actions = snapshot
    ? deriveSmeActions({
        escrow: snapshot.escrow,
        readiness: snapshot.readiness,
        connected: wallet,
        owed: snapshot.owed,
        shortfall: snapshot.shortfall,
      })
    : null;

  function handleRepayRequest() {
    if (!actions?.repay?.enabled || pending) return;
    const validation = validateRepayAmount(repayAmount, snapshot?.owed);
    if (!validation.ok) {
      setRepayError(t(`sme.repay.error.${validation.errorCode}`));
      setMessage(null);
      return;
    }
    setRepayError(null);
    setMessage(null);
    setSelectedAction("repay");
  }

  async function confirmAction() {
    if (!selectedAction || pending) return;
    let repayValidation = null;
    if (selectedAction === "repay") {
      repayValidation = validateRepayAmount(repayAmount, snapshot?.owed);
      if (!repayValidation.ok) {
        setRepayError(t(`sme.repay.error.${repayValidation.errorCode}`));
        setSelectedAction(null);
        if (dialogRef.current?.open) dialogRef.current.close();
        return;
      }
    }
    setPending(true);
    setMessage(null);
    try {
      const signerOptions = activeAdapter
        ? {
            sign: createAdapterSigner(activeAdapter, { address: wallet }),
            getNetwork: () => activeAdapter.getNetwork(),
          }
        : {};
      const { hash, status } = selectedAction === "repay"
        ? await submitRepay({
            contractId,
            source: wallet,
            amountStroops: repayValidation.stroops,
            owedStroops: snapshot?.owed,
            ...signerOptions,
          })
        : await submitSmeAction({
            contractId,
            source: wallet,
            method: selectedAction,
            ...signerOptions,
          });
      if (status === "pending") {
        setMessage({
          kind: "ok",
          text: t("sme.txPending", { hash }),
          href: explorerTxUrl(hash),
        });
        setSelectedAction(null);
        if (dialogRef.current?.open) dialogRef.current.close();
        return;
      }
      setMessage({ kind: "ok", text: t("sme.txConfirmed", { hash }) });
      setSelectedAction(null);
      if (dialogRef.current?.open) dialogRef.current.close();
      try {
        await refresh(wallet);
        await onRefresh?.();
      } catch (error) {
        setMessage({
          kind: "err",
          text: t("sme.txConfirmedRefreshFailed", {
            error: error.message || t("sme.unknownError"),
          }),
        });
      }
    } catch (error) {
      if (isSignatureCancelled(error) || error?.userCancelled) {
        setMessage({ kind: "neutral", text: t("sme.signatureCancelled") });
        setSelectedAction(null);
        if (dialogRef.current?.open) dialogRef.current.close();
        return;
      }
      setMessage({
        kind: "err",
        text: error.message || t("sme.txFailed"),
      });
    } finally {
      setPending(false);
    }
  }

  if (!actions?.isSme) return null;

  const formattedFeeBps = snapshot
    ? new Intl.NumberFormat(locale).format(snapshot.protocolFeeBps)
    : "";
  const withdrawReason = actions.withdraw.reasonCode
    ? t(`sme.withdraw.reason.${actions.withdraw.reasonCode}`)
    : actions.withdraw.reason;
  const settleReasons = (actions.settle.reasonCodes || []).map((code) =>
    t(`sme.settle.reason.${code}`),
  );
  const repayReason = actions.repay?.reasonCode
    ? t(`sme.repay.reason.${actions.repay.reasonCode}`)
    : actions.repay?.reason;

  const hasRepaid = snapshot?.repaid !== undefined && snapshot?.repaid !== null;
  const hasOwed = snapshot?.owed !== undefined && snapshot?.owed !== null;
  const hasShortfall = snapshot?.shortfall !== undefined && snapshot?.shortfall !== null;
  const formattedRepaid = hasRepaid
    ? formatStroops(snapshot.repaid, currency, locale)
    : t("sme.repay.unavailable");
  const formattedOwed = hasOwed
    ? formatStroops(snapshot.owed, currency, locale)
    : t("sme.repay.unavailable");
  const formattedShortfall = hasShortfall
    ? formatStroops(snapshot.shortfall, currency, locale)
    : t("sme.repay.unavailable");

  const confirmRepayValidation = selectedAction === "repay"
    ? validateRepayAmount(repayAmount, snapshot?.owed)
    : null;
  const formattedConfirmRepayAmount = confirmRepayValidation?.ok
    ? formatStroops(confirmRepayValidation.stroops, currency, locale)
    : "";

  let confirmTitle = t("sme.confirm.settleTitle");
  let confirmBody = t("sme.confirm.settleBody");
  if (selectedAction === "withdraw") {
    confirmTitle = t("sme.confirm.withdrawTitle");
    confirmBody = t("sme.confirm.withdrawBody");
  } else if (selectedAction === "repay") {
    confirmTitle = t("sme.confirm.repayTitle");
    confirmBody = t("sme.confirm.repayBody", { amount: formattedConfirmRepayAmount });
  }

  return (
    <section className="card sme-actions" aria-labelledby="sme-actions-title">
      <h3 id="sme-actions-title">{t("sme.title")}</h3>
      {loadError && <p className="notice notice-err">{loadError}</p>}
      {snapshot && (
        <>
          <div className="sme-action">
            <h4>{t("sme.withdraw.heading")}</h4>
            <p>
              {t("sme.withdraw.fundedAmount")}{" "}
              <strong>{formatStroops(
                snapshot.escrow.funded_amount ?? snapshot.escrow.fundedAmount ?? 0,
                currency,
                locale,
              )}</strong>
            </p>
            <p className="muted">
              {t("sme.withdraw.feeNoticePrefix", { bps: formattedFeeBps })}
              {" "}
              <strong>{formatStroops(snapshot.netWithdrawal, currency, locale)}</strong>
              {t("sme.withdraw.feeNoticeSuffix")}
            </p>
            {!actions.withdraw.enabled && withdrawReason && (
              <p className="muted" role="status">{withdrawReason}</p>
            )}
            <button
              className="btn btn-primary"
              type="button"
              disabled={!actions.withdraw.enabled || pending}
              onClick={() => {
                setSelectedAction("withdraw");
                setMessage(null);
              }}
            >
              {t("sme.withdraw.button")}
            </button>
          </div>
          <div className="sme-action">
            <h4>{t("sme.repay.heading")}</h4>
            <dl className="sme-repay-stats">
              <div>
                <dt>{t("sme.repay.repaidLabel")}</dt>
                <dd>{formattedRepaid}</dd>
              </div>
              <div>
                <dt>{t("sme.repay.owedLabel")}</dt>
                <dd>{formattedOwed}</dd>
              </div>
              <div>
                <dt>{t("sme.repay.shortfallLabel")}</dt>
                <dd>{formattedShortfall}</dd>
              </div>
            </dl>
            {!actions.repay.enabled && repayReason && (
              <p className="muted" role="status">{repayReason}</p>
            )}
            <form
              className="sme-repay-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                handleRepayRequest();
              }}
            >
              <div className="field">
                <label htmlFor={repayInputId}>
                  {t("sme.repay.amountLabel", { currency })}
                </label>
                <input
                  id={repayInputId}
                  type="text"
                  inputMode="decimal"
                  value={repayAmount}
                  disabled={!actions.repay.enabled || pending}
                  aria-invalid={repayError ? "true" : undefined}
                  aria-describedby={repayError ? repayErrorId : undefined}
                  onChange={(event) => {
                    setRepayAmount(event.target.value);
                    if (repayError) setRepayError(null);
                  }}
                />
                {repayError && (
                  <p id={repayErrorId} className="err" role="alert">{repayError}</p>
                )}
              </div>
              <button
                className="btn btn-primary"
                type="submit"
                disabled={!actions.repay.enabled || pending}
              >
                {t("sme.repay.button")}
              </button>
            </form>
          </div>
          <div className="sme-action">
            <h4>{t("sme.settle.heading")}</h4>
            {!actions.settle.enabled && settleReasons.length > 0 && (
              <ul className="sme-action-reasons">
                {settleReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
            <button
              className="btn btn-ghost"
              type="button"
              disabled={!actions.settle.enabled || pending}
              onClick={() => {
                setSelectedAction("settle");
                setMessage(null);
              }}
            >
              {t("sme.settle.button")}
            </button>
          </div>
        </>
      )}
      {message && (
        <p className={`notice notice-${message.kind}`} role="status" aria-live="polite">
          {message.text}
          {message.href && (
            <>
              {" "}
              <a href={message.href} target="_blank" rel="noreferrer">
                {t("sme.viewExplorer")}
              </a>
            </>
          )}
        </p>
      )}
      <dialog
        ref={dialogRef}
        className="sme-confirm-dialog"
        aria-labelledby="sme-confirm-title"
        onClose={() => setSelectedAction(null)}
      >
        <h3 id="sme-confirm-title">{confirmTitle}</h3>
        <p>{confirmBody}</p>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={confirmAction}
          >
            {pending ? t("sme.confirm.waiting") : t("sme.confirm.submit")}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={pending}
            onClick={() => dialogRef.current?.close()}
          >
            {t("sme.confirm.cancel")}
          </button>
        </div>
      </dialog>
    </section>
  );
}

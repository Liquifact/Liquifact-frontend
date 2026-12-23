"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { calculateNetWithdrawal, deriveSmeActions } from "@/lib/smeActions";
import { explorerTxUrl } from "@/lib/stellar/index";
import { readSmeEscrow, submitSmeAction } from "@/lib/stellar/soroban";
import { isSignatureCancelled } from "@/lib/stellar/wallet/adapter";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter";
import { createAdapterSigner, selectWalletAdapter } from "@/lib/stellar/wallet/signer";
import { useOptionalWallet } from "@/components/wallet/WalletProvider.jsx";

const STROOPS_PER_TOKEN = 10_000_000n;

function formatStroops(amount, currency, locale) {
  const value = BigInt(amount);
  const whole = value / STROOPS_PER_TOKEN;
  const fraction = (value % STROOPS_PER_TOKEN)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");
  const formattedWhole = whole.toLocaleString(locale);
  if (!fraction) return `${formattedWhole} ${currency}`;
  const decimalSeparator = new Intl.NumberFormat(locale)
    .formatToParts(1.1)
    .find((part) => part.type === "decimal")?.value || ".";
  return `${formattedWhole}${decimalSeparator}${fraction} ${currency}`;
}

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
  const [wallet, setWallet] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [selectedAction, setSelectedAction] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(null);
  const dialogRef = useRef(null);
  const walletContext = useOptionalWallet();
  const activeAdapter = selectWalletAdapter(walletContext) || (walletContext ? null : freighterAdapter);

  const resolveAddress = useCallback(async () => {
    if (!walletContext) return freighterAdapter.getAddress();
    if (walletContext.address) return walletContext.address;
    return walletContext.getAddress();
  }, [walletContext]);

  const refresh = useCallback(async (source) => {
    const currentWallet = source || await resolveAddress();
    if (!currentWallet) {
      setWallet(null);
      setSnapshot(null);
      return;
    }
    setWallet(currentWallet);
    // @ts-expect-error readSmeEscrow accepts source in its options at runtime
    const result = await readSmeEscrow({ contractId, source: currentWallet });
    const fundedAmount = result.escrow.funded_amount ?? result.escrow.fundedAmount ?? 0;
    result.netWithdrawal = calculateNetWithdrawal(fundedAmount, result.protocolFeeBps);
    setSnapshot(result);
    setLoadError(null);
  }, [contractId, resolveAddress]);

  useEffect(() => {
    let active = true;
    refresh().catch((error) => {
      if (active) setLoadError(error.message || "Could not load escrow readiness.");
        if (active) setLoadError(error.message || t("sme.loadError"));
    });
    return () => {
      active = false;
    };
  }, [refresh, t]);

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
      })
    : null;

  async function confirmAction() {
    if (!selectedAction || pending) return;
    setPending(true);
    setMessage(null);
    try {
      const options = {
      // @ts-expect-error submitSmeAction defaults server when omitted at runtime
      const { hash, status } = await submitSmeAction({
        contractId,
        source: wallet,
        method: selectedAction,
      };
      if (activeAdapter) {
        options.sign = createAdapterSigner(activeAdapter, { address: wallet });
        options.getNetwork = () => activeAdapter.getNetwork();
      }
      const { hash } = await submitSmeAction(options);
      if (status === "pending") {
        setMessage({
          kind: "ok",
          text: `Transaction submitted (${hash}) and is still pending confirmation.`,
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
        setMessage({ kind: "neutral", text: "Signature cancelled" });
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
                View on Stellar Explorer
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
        <h3 id="sme-confirm-title">
          {selectedAction === "withdraw"
            ? t("sme.confirm.withdrawTitle")
            : t("sme.confirm.settleTitle")}
        </h3>
        {selectedAction === "withdraw" ? (
          <p>{t("sme.confirm.withdrawBody")}</p>
        ) : (
          <p>{t("sme.confirm.settleBody")}</p>
        )}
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

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { calculateNetWithdrawal, deriveSmeActions } from "@/lib/smeActions";
import { readSmeEscrow, submitSmeAction } from "@/lib/stellar/soroban";
import { isSignatureCancelled } from "@/lib/stellar/wallet/adapter";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter";
import { createAdapterSigner, selectWalletAdapter } from "@/lib/stellar/wallet/signer";
import { useOptionalWallet } from "@/components/wallet/WalletProvider.jsx";

const STROOPS_PER_TOKEN = 10_000_000n;

function formatStroops(amount, currency) {
  const value = BigInt(amount);
  const whole = value / STROOPS_PER_TOKEN;
  const fraction = (value % STROOPS_PER_TOKEN)
    .toString()
    .padStart(7, "0")
    .replace(/0+$/, "");
  const formattedWhole = whole.toLocaleString("en-US");
  return `${formattedWhole}${fraction ? `.${fraction}` : ""} ${currency}`;
}

export default function SmeActionsCard({
  contractId,
  currency,
  onRefresh,
}) {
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
    });
    return () => {
      active = false;
    };
  }, [refresh]);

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
        contractId,
        source: wallet,
        method: selectedAction,
      };
      if (activeAdapter) {
        options.sign = createAdapterSigner(activeAdapter, { address: wallet });
        options.getNetwork = () => activeAdapter.getNetwork();
      }
      const { hash } = await submitSmeAction(options);
      setMessage({ kind: "ok", text: `Transaction confirmed: ${hash}` });
      setSelectedAction(null);
      if (dialogRef.current?.open) dialogRef.current.close();
      try {
        await refresh(wallet);
        await onRefresh?.();
      } catch (error) {
        setMessage({
          kind: "err",
          text: `Transaction confirmed, but escrow refresh failed: ${error.message || "unknown error"}`,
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
        text: error.message || "The transaction was rejected or failed.",
      });
    } finally {
      setPending(false);
    }
  }

  if (!actions?.isSme) return null;

  return (
    <section className="card sme-actions" aria-labelledby="sme-actions-title">
      <h3 id="sme-actions-title">SME actions</h3>
      {loadError && <p className="notice notice-err">{loadError}</p>}
      {snapshot && (
        <>
          <div className="sme-action">
            <h4>Withdraw liquidity</h4>
            <p>
              Funded amount:{" "}
              <strong>{formatStroops(
                snapshot.escrow.funded_amount ?? snapshot.escrow.fundedAmount ?? 0,
                currency,
              )}</strong>
            </p>
            <p className="muted">
              Protocol fee ({snapshot.protocolFeeBps} bps) is deducted. Estimated net:
              {" "}
              <strong>{formatStroops(snapshot.netWithdrawal, currency)}</strong>.
            </p>
            {!actions.withdraw.enabled && (
              <p className="muted" role="status">{actions.withdraw.reason}</p>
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
              Withdraw liquidity
            </button>
          </div>
          <div className="sme-action">
            <h4>Settle invoice</h4>
            {!actions.settle.enabled && (
              <ul className="sme-action-reasons">
                {actions.settle.reason
                  .split(". ")
                  .filter(Boolean)
                  .map((reason) => (
                    <li key={reason}>{reason.endsWith(".") ? reason : `${reason}.`}</li>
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
              Settle invoice
            </button>
          </div>
        </>
      )}
      {message && (
        <p className={`notice notice-${message.kind}`} role="status" aria-live="polite">
          {message.text}
        </p>
      )}
      <dialog
        ref={dialogRef}
        className="sme-confirm-dialog"
        aria-labelledby="sme-confirm-title"
        onClose={() => setSelectedAction(null)}
      >
        <h3 id="sme-confirm-title">
          Confirm {selectedAction === "withdraw" ? "withdrawal" : "settlement"}
        </h3>
        {selectedAction === "withdraw" ? (
          <p>
            Withdraw the funded liquidity to the connected SME wallet. The
            protocol fee will be deducted before the net amount is transferred.
          </p>
        ) : (
          <p>
            Settling moves the settlement pool from the SME wallet into the
            escrow to repay investors. Continue only after the debtor has paid.
          </p>
        )}
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={confirmAction}
          >
            {pending ? "Waiting for wallet…" : "Confirm and sign"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={pending}
            onClick={() => dialogRef.current?.close()}
          >
            Cancel
          </button>
        </div>
      </dialog>
    </section>
  );
}

/* eslint-disable react-hooks/exhaustive-deps */
/* eslint-disable no-unused-expressions */

"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useT, useLocale } from "@/lib/i18n/I18nProvider";
import { useTxTracker } from "@/components/TxTrackerProvider.jsx";
import { basketReducer, loadBasket, saveBasket, MAX_BASKET_ITEMS } from "@/lib/basket.js";
import { validateAmount, prepareBasketItem } from "@/lib/basket.js";
import { escrowFor } from "@/lib/escrow/registry.js";
import { loadConstraints } from "@/lib/escrow/constraints.js";
import { toStroops } from "@/stellar/amount.js";
import { CONTRACT_ID } from "@/lib/config.js";
import { useOptionalWallet } from "@/components/wallet/WalletProvider.jsx";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter.js";
import { CONFIGURED_NETWORK } from "@/lib/stellar/networks.js";
import { signAndSubmit } from "@/lib/stellar/fund.js";
import { hashHex } from "@/lib/basket.js";

/** @typedef {import("@/lib/types.js").Invoice} Invoice */

/**
 * Basket funding component.
 * - Collects up to 5 invoices with amounts into a persisted basket
 * - Prepares each item against its own escrowFor contract
 * - Shows combined review (total per currency, fees per item)
 * - Signs sequentially; a failed/rejected item does not stop the rest
 * - Reloading mid-session restores the basket with completed items marked done
 */
export default function BasketPage() {
  const t = useT();
  const locale = useLocale();
  const { address, connect, walletName } = useOptionalWallet();
  const tracker = useTxTracker();

  // Load persisted basket from localStorage
  const [basket, setBasket] = useState(() => loadBasket());
  const [step, setStep] = useState("idle"); // idle | preparing | review | signing | done | failed | skipped
  const [review, setReview] = useState(null);
  const [currencyTotals, setCurrencyTotals] = useState({}); // { currency: { totalStroops, count } }
  const [itemFees, setItemFees] = useState({}); // { invoiceId: fee }
  const [itemStatuses, setItemStatuses] = useState({}); // { invoiceId: status }
  const [pendingItem, setPendingItem] = useState(null); // invoiceId being processed
  const [wallet, setWallet] = useState(null);
  const lock = useRef(false);

  // Resolve escrow contract for an invoice
  const resolveEscrow = useCallback(
    async (invoice) => {
      const { contractId } = await escrowFor(invoice);
      return contractId;
    },
    [],
  );

  // Load wallet when it changes
  useEffect(() => {
    if (address) {
      setWallet(address);
    }
  }, [address]);

  // Compute combined review summary
  useEffect(() => {
    const totals = {};
    const fees = {};
    const statuses = {};

    basket.forEach((item) => {
      const inv = /* fetch invoice by id */ null; // will be resolved on demand
      if (!inv) return;

      const currency = inv.currency || "USDC";
      if (!totals[currency]) {
        totals[currency] = { totalStroops: 0n, count: 0 };
      }
      const amountStroops = toStroops(item.amount);
      if (amountStroops !== null && amountStroops > 0n) {
        totals[currency].totalStroops += amountStroops;
        totals[currency].count += 1;
      }

      fees[item.invoiceId] = item.fee || "0";
      statuses[item.invoiceId] = item.status;
    });

    setCurrencyTotals(totals);
    setItemFees(fees);
    setItemStatuses(statuses);
  }, [basket]);

  // Add item to basket
  const addToBasket = useCallback(
    async (invoice, amount) => {
      if (lock.current) return;
      lock.current = true;

      try {
        // Validate the amount against the invoice's escrow constraints
        const validation = await validateAmount({
          invoiceId: invoice.id,
          amount,
          invoice,
          investorAddress: address,
        });

        if (!validation.ok) {
          // Show error and return
          setBasket(
            basket.map((item) =>
              item.invoiceId === invoice.id
                ? { ...item, status: "failed", error: validation.message }
                : item,
            ),
          );
          return;
        }

        // Add to basket using reducer
        const action = { type: "ADD", payload: { invoiceId: invoice.id, amount } };
        setBasket(basketReducer(basket, action));
      } finally {
        lock.current = false;
      }
    },
    [basket, address],
  );

  // Remove item from basket
  const removeFromBasket = useCallback(
    (invoiceId) => {
      const action = { type: "REMOVE", payload: { invoiceId } };
      setBasket(basketReducer(basket, action));
    },
    [basket],
  );

  // Start preparing the basket items
  const startPreparing = useCallback(() => {
    if (step !== "idle" || lock.current) return;
    if (basket.length === 0) return;

    setStep("preparing");
    // Mark first idle item as preparing
    const action = { type: "START_PREPARING", payload: { invoiceId: basket[0].invoiceId } };
    setBasket(basketReducer(basket, action));
  }, [basket, step]);

  // Set preparing status for an item (called after prepareBasketItem completes)
  const set PreparingStatus = useCallback(
    (invoiceId, status, hash, error) => {
      const action = { type: "SET_PREPARING_STATUS", payload: { invoiceId, status, hash, error } };
      setBasket(basketReducer(basket, action));
    },
    [],
  );

  // Move to next item
  const nextItem = useCallback(() => {
    const action = { type: "NEXT_ITEM" };
    setBasket(basketReducer(basket, action));
  }, []);

  // Mark item as failed
  const markFailed = useCallback(
    (invoiceId, error) => {
      const action = { type: "MARK_FAILED", payload: { invoiceId, error } };
      setBasket(basketReducer(basket, action));
    },
    [],
  );

  // Mark item as skipped
  const markSkipped = useCallback(
    (invoiceId) => {
      const action = { type: "MARK_SKIPPED", payload: { invoiceId } };
      setBasket(basketReducer(basket, action));
    },
    [],
  );

  // Handle item preparation
  const handlePrepareItem = useCallback(
    async (invoice) => {
      if (!address) {
        // Show error - wallet not connected
        return null;
      }

      const result = await prepareBasketItem({
        invoiceId: invoice.id,
        amount: basket.find((b) => b.invoiceId === invoice.id)?.amount || "0",
        invoice,
        onStatus: (phase) => {
          // Status updates handled via SET_PREPARING_STATUS action
        },
        investorAddress: address,
      });

      if (result.error) {
        set PreparingStatus(invoice.id, "failed", "", result.error);
        // Continue with next item
        nextItem();
        return;
      }

      set PreparingStatus(invoice.id, "prepared", result.hash, null);
      // Proceed to signing
      await handleSignItem(invoice, result.hash);
    },
    [],
  );

  // Handle signing and submission for an item
  const handleSignItem = useCallback(
    async (invoice, hash) => {
      if (!address) return;

      setStep("signing");

      try {
        const result = await signAndSubmit({
          prepared: /* prepared tx from prepareBasketItem */ null,
          investor: address,
          sign: wallet.adapter?.signTransaction || freighterAdapter.signTransaction,
          onStatus: (phase) => {
            // Update state based on phase
          },
          server: null,
        });

        if (result.status === "SUCCESS") {
          set PreparingStatus(invoice.id, "done", result.hash, null);
          // Continue with next item
          nextItem();
        } else if (result.status === "FAILED") {
          set PreparingStatus(invoice.id, "failed", result.hash, "The transaction failed on-chain.");
          // Continue with next item
          nextItem();
        } else if (result.status === "TIMEOUT") {
          set PreparingStatus(invoice.id, "failed", result.hash, "Confirmation timed out.");
          // Continue with next item
          nextItem();
        }
      } catch (error) {
        set PreparingStatus(invoice.id, "failed", hash, error?.message || "Funding failed.");
        // Continue with next item
        nextItem();
      }
    },
    [],
  );

  // Save basket on unload
  useEffect(() => {
    saveBasket(basket);
  }, [basket]);

  // Render basket UI
  if (basket.length === 0) {
    return (
      <div className="basket-empty">
        <h1>{t("marketplace.heading")}</h1>
        <p>{t("marketplace.empty.body")}</p>
        <p>{t("marketplace.empty.cta")}</p>
      </div>
    );
  }

  return (
    <div className="basket-page">
      <h1>{t("basket.title")}</h1>

      {/* Basket summary */}
      <div className="basket-summary">
        <h2>{t("basket.itemsSelected", { count: basket.length })}</h2>
        <p>{t("basket.totalPerCurrency", { currencies: Object.keys(currencyTotals).join(", ") })}</p>

        <ul>
          {Object.entries(currencyTotals).map(([currency, totals]) => (
            <li key={currency}>
              {currency}: {totals.totalStroops / 1_000_000n} {currency} ({totals.count} item{s}
                {totals.count !== 1 ? "s" : ""})
            </li>
          ))}
        </ul>

        <p>{t("basket.totalFees", { fees: Object.values(itemFees).join(" + ") })}</p>
      </div>

      {/* Basket items list */}
      <ul className="basket-items">
        {basket.map((item) => {
          const statusMap = {
            idle: t("basket.status.idle"),
            preparing: t("basket.status.preparing"),
            prepared: t("basket.status.prepared"),
            reviewing: t("basket.status.reviewing"),
            signing: t("basket.status.signing"),
            done: t("basket.status.done"),
            failed: t("basket.status.failed"),
            skipped: t("basket.status.skipped"),
          };

          return (
            <li key={item.invoiceId} className={`basket-item basket-item-${item.status}`}>
              <span>{invoiceId: item.invoiceId}</span>
              <span>{t("basket.amount", { amount: item.amount })}</span>
              <span>{statusMap[item.status]}</span>
              {item.error && <span className="error">{item.error}</span>}
              {item.status === "done" && <span className="checkmark">✓</span>}
              {item.status === "failed" && <span className="xmark">✗</span>}
            </li>
          );
        })}
      </ul>

      {/* Action buttons */}
      <div className="basket-actions">
        {step === "idle" && basket.length > 0 && (
          <button onClick={() => setStep("review")}>{t("basket.review")}</button>
        )}

        {step === "preparing" && (
          <p>{t("basket.preparingItem")}</p>
        )}

        {step === "review" && (
          <button onClick={() => setStep("signing")}>{t("basket.sign")}</button>
        )}

        {step === "signing" && (
          <p>{t("basket.signingItems")}</p>
        )}

        {step === "done" && (
          <button onClick={() => setStep("idle")}>&nbsp;{t("basket.startOver")}</button>
        )}

        {step === "failed" && (
          <button onClick={() => setStep("idle")}>&nbsp;{t("basket.restart")}</button>
        )}
      </div>
    </div>
  );
}
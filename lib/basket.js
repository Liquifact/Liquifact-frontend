/**
 * lib/basket.js
 *
 * Persisted basket (max 5 items) of { invoiceId, amount } with validation,
 * and a pure basketReducer for states idle → preparing → review → signing → done|failed|skipped per item.
 */

import { escrowFor } from "./escrow/registry.js";
import { loadConstraints, validateContribution } from "./escrow/constraints.js";
import { toStroops } from "./stellar/amount.js";
import { CONFIGURED_NETWORK } from "./stellar/networks.js";
import { buildFundTx, prepareFund, hashHex } from "./stellar/fund.js";

/** @typedef {import("./types.js").Invoice} Invoice */

/** Maximum number of items in the basket */
export const MAX_BASKET_ITEMS = 5;

/** Basket item shape */
export function createBasketItem({ invoiceId, amount }) {
  return { invoiceId, amount, status: "idle", hash: "", error: null };
}

/** Persisted basket state: Array<{invoiceId, amount, status, hash, error}> */
const STORAGE_KEY = "liquifact-basket";

/**
 * Load basket from localStorage, or return default empty basket.
 * @returns {Array<{invoiceId: string, amount: string|number, status: string, hash: string, error: string|null}>}
 */
export function loadBasket() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    // Ensure each item has the expected shape
    return parsed.map((item) => ({
      invoiceId: item.invoiceId,
      amount: item.amount,
      status: item.status || "idle",
      hash: item.hash || "",
      error: item.error || null,
    }));
  } catch (e) {
    console.warn("Failed to load basket from localStorage", e);
    return [];
  }
}

/**
 * Save basket to localStorage.
 * @param {Array} basket
 */
export function saveBasket(basket) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(basket));
  } catch (e) {
    console.warn("Failed to save basket to localStorage", e);
  }
}

/**
 * Pure basketReducer: processes an action on the basket and returns new state.
 * States per item: idle → preparing → review → signing → done|failed|skipped
 * @param {Array} state - Current basket state
 * @param {{type: string, payload?: object}} action - Reducer action
 * @returns {Array} - New basket state
 */
export function basketReducer(state, action) {
  switch (action.type) {
    case "ADD": {
      // Check max items
      if (state.length >= MAX_BASKET_ITEMS) {
        return { ...state, error: "basketFull" };
      }
      // Check duplicate
      if (state.some((item) => item.invoiceId === action.payload.invoiceId)) {
        return { ...state, error: "duplicate" };
      }
      // Add new item
      const newItem = createBasketItem({
        invoiceId: action.payload.invoiceId,
        amount: action.payload.amount,
      });
      return [...state, newItem];
    }

    case "REMOVE": {
      return state.filter((item) => item.invoiceId !== action.payload.invoiceId);
    }

    case "SET_AMOUNT": {
      return state.map((item) =>
        item.invoiceId === action.payload.invoiceId
          ? { ...item, amount: action.payload.amount }
          : item,
      );
    }

    case "START_PREPARING": {
      // Mark the first idle item as preparing
      return state.map((item) =>
        item.invoiceId === action.payload.invoiceId
          ? { ...item, status: "preparing" }
          : item,
      );
    }

    case "SET_PREPARING_STATUS": {
      // Set the preparing status for a specific item with result
      return state.map((item) =>
        item.invoiceId === action.payload.invoiceId
          ? {
              ...item,
              status: action.payload.status, // "prepared", "failed", "skipped"
              hash: action.payload.hash || item.hash,
              error: action.payload.error || item.error,
            }
          : item,
      );
    }

    case "NEXT_ITEM": {
      // Move to the next idle item, or if none, mark all as done
      const nextIdleIndex = state.findIndex((item) => item.status === "idle");
      if (nextIdleIndex >= 0) {
        return state.map((item, idx) =>
          idx === nextIdleIndex
            ? { ...item, status: "preparing" }
            : item,
        );
      }
      // No idle items left - all completed
      return state.map((item) =>
        item.status === "idle" || item.status === "preparing"
          ? { ...item, status: "done" }
          : item,
      );
    }

    case "MARK_FAILED": {
      return state.map((item) =>
        item.invoiceId === action.payload.invoiceId
          ? { ...item, status: "failed", error: action.payload.error || item.error }
          : item,
      );
    }

    case "MARK_SKIPPED": {
      return state.map((item) =>
        item.invoiceId === action.payload.invoiceId
          ? { ...item, status: "skipped" }
          : item,
      );
    }

    default:
      return state;
  }
}

/**
 * Validate an amount against the invoice's escrow constraints.
 * @param {object} options
 * @param {string} options.invoiceId - The invoice ID
 * @param {string|number} options.amount - The amount to validate
 * @param {Invoice} options.invoice - The invoice object
 * @param {string} [options.investorAddress] - Connected wallet address (optional, for constraint checks)
 * @returns {{ ok: boolean, code: string|null, message: string|null, amountStroops: bigint|null }}
 */
export async function validateAmount({ invoiceId, amount, invoice, investorAddress }) {
  // Get the escrow contract for this invoice
  const { contractId } = await escrowFor(invoice);
  if (!contractId) {
    return { ok: false, code: "noContract", message: "No escrow contract found for this invoice", amountStroops: null };
  }

  // Load constraints for this contract
  const constraints = await loadConstraints({ contractId, investor: investorAddress });
  const amountStroops = toStroops(amount);
  if (amountStroops === null || amountStroops <= 0n) {
    return { ok: false, code: "invalidAmount", message: "Enter a positive amount", amountStroops: null };
  }

  // Validate against constraints
  const result = validateContribution(amountStroops, constraints);
  if (!result.ok) {
    return { ok: false, code: result.code, message: result.message, amountStroops };
  }

  // Also check remaining capacity
  if (constraints.remainingCapacity !== null && amountStroops > constraints.remainingCapacity) {
    return {
      ok: false,
      code: "aboveCapacity",
      message: `Amount exceeds remaining capacity of ${constraints.remainingCapacity}`,
      amountStroops,
    };
  }

  return { ok: true, code: null, message: null, amountStroops };
}

/**
 * Prepare a single basket item against its escrow contract.
 * Returns { prepared, fee, minResourceFee, hash } or error.
 * @param {object} options
 * @param {string} options.invoiceId - Invoice ID
 * @param {string} options.amount - Amount
 * @param {Invoice} options.invoice - Invoice object
 * @param {Function} options.onStatus - Status callback
 * @param {string} [options.investorAddress] - Connected wallet address
 * @param {string} [options.server] - RPC server URL
 * @returns {Promise<{ prepared, fee, minResourceFee, hash } | { error: string }>}
 */
export async function prepareBasketItem({
  invoiceId,
  amount,
  invoice,
  onStatus,
  investorAddress,
  server = null,
}) {
  const { contractId } = await escrowFor(invoice);
  if (!contractId) {
    return { error: "No escrow contract found for this invoice" };
  }

  onStatus("Preparing");
  const tx = await buildFundTx({
    contractId,
    investor: investorAddress || CONFIGURED_NETWORK,
    amountStroops: toStroops(amount),
    server,
  });
  const prepared = await prepareFund({
    contractId,
    investor: investorAddress || "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5",
    amountStroops: toStroops(amount),
    onStatus: () => {}, // no-op for basket
    server,
  });
  const hash = hashHex(prepared);

  return { prepared, fee: prepared.fee, minResourceFee: prepared.minResourceFee, hash };
}
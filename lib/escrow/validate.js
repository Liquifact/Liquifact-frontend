/**
 * Pure escrow contribution helpers — zero SDK dependency.
 *
 * Split from lib/escrow/constraints.js so that off-chain invoice pages
 * (and SSR) can import validateContribution, maxFillAmount, remainingCapRoom,
 * and CODES without pulling @stellar/stellar-sdk into the initial bundle.
 *
 * loadConstraints (which needs simulateCall from lib/stellar/rpc.js) stays
 * in lib/escrow/constraints.js and is imported dynamically by InvoiceDetail
 * only when the invoice is on-chain.
 */

import { CONSTRAINT_CODES, CONSTRAINT_MESSAGES } from "./errors.js";

/** @typedef {import("../types.js").EscrowConstraints} EscrowConstraints */

// Escrow status enum value that accepts funding (EscrowStatus::Open).
export const STATUS_OPEN = 0;

// Re-export the shared code/message maps under the short names used by callers.
export const CODES = CONSTRAINT_CODES;
const MESSAGES = CONSTRAINT_MESSAGES;

/**
 * Remaining room under the per-investor cap for this investor, or null when
 * there is no cap. Accounts for the contribution already made.
 * @param {Partial<EscrowConstraints> | null | undefined} c
 * @returns {bigint | null}
 */
export function remainingCapRoom(c) {
  if (!c || c.maxPerInvestorCap === null || c.maxPerInvestorCap === undefined) return null;
  const room = c.maxPerInvestorCap - (c.contribution ?? 0n);
  return room > 0n ? room : 0n;
}

/**
 * Largest amount the "Max" button may fill: the smaller of remaining
 * cap room and remaining capacity. Null when neither bound is known.
 * @param {Partial<EscrowConstraints> | null | undefined} c
 * @returns {bigint | null}
 */
export function maxFillAmount(c) {
  const room = remainingCapRoom(c);
  const capacity = c?.remainingCapacity ?? null;
  if (room === null && capacity === null) return null;
  if (room === null) return capacity;
  if (capacity === null) return room;
  return room < capacity ? room : capacity;
}

/**
 * Pure validation of a contribution against the loaded constraints.
 *
 * Deterministic check order (first failure wins):
 *   1. PAUSED            - escrow paused
 *   2. LEGAL_HOLD        - legal hold active
 *   3. DEADLINE_PASSED   - now >= funding deadline
 *   4. NOT_OPEN          - escrow status is not Open
 *   5. BELOW_FLOOR       - amount < minimum contribution floor
 *   6. ABOVE_INVESTOR_CAP- amount + existing contribution > per-investor cap
 *   7. ABOVE_CAPACITY    - amount > remaining funding capacity
 * Unknown fields (null after a read failure) never fail a check.
 *
 * @param {bigint|string} amountStroops
 * @param {Partial<EscrowConstraints>} [c] - constraints from loadConstraints (or a subset)
 * @param {{nowSeconds?: number}} [opts]
 * @param {number} [opts.nowSeconds] - injectable clock (tests)
 * @returns {{ ok: boolean, code: string|null, message: string|null }}
 */
export function validateContribution(amountStroops, c = {}, { nowSeconds = Math.floor(Date.now() / 1000) } = {}) {
  const amount = BigInt(amountStroops ?? 0);
  /** @param {keyof typeof MESSAGES} code */
  const fail = (code) => ({ ok: false, code, message: MESSAGES[code] });

  if (c.paused === true) return fail(CODES.PAUSED);
  if (c.legalHold === true) return fail(CODES.LEGAL_HOLD);
  if (c.fundingDeadline !== null && c.fundingDeadline !== undefined && nowSeconds >= c.fundingDeadline) {
    return fail(CODES.DEADLINE_PASSED);
  }
  if (c.status !== null && c.status !== undefined && c.status !== STATUS_OPEN) return fail(CODES.NOT_OPEN);
  if (c.minContributionFloor !== null && c.minContributionFloor !== undefined && amount < c.minContributionFloor) {
    return fail(CODES.BELOW_FLOOR);
  }
  const room = remainingCapRoom(c);
  if (room !== null && amount > room) return fail(CODES.ABOVE_INVESTOR_CAP);
  if (c.remainingCapacity !== null && c.remainingCapacity !== undefined && amount > c.remainingCapacity) {
    return fail(CODES.ABOVE_CAPACITY);
  }
  return { ok: true, code: null, message: null };
}

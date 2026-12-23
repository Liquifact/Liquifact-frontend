// Load and validate the escrow's on-chain funding constraints.
// All amounts are stroops (BigInt). Getters that the deployed wasm does not
// expose (or that fail) are reported in `errors` and their fields stay null:
// a failed read never blocks funding by itself - callers fall back to the
// basic amount > 0 check.
//
// Pure helpers (validateContribution, maxFillAmount, remainingCapRoom, CODES,
// STATUS_OPEN) live in ./validate.js so they can be imported by off-chain
// pages without pulling in @stellar/stellar-sdk.  This module re-exports them
// for callers that already pay the SDK cost and want a single import point.
import { CONTRACT_ID } from "../config.js";
import { simulateCall, addressArg } from "../stellar/rpc.js";
import { CONSTRAINT_CODES, CONSTRAINT_MESSAGES } from "./errors.js";

/** @typedef {import("../types.js").EscrowConstraints} EscrowConstraints */

// Re-export pure, SDK-free helpers from validate.js.
// Callers that only need validation (no RPC) should import directly from
// ./validate.js so this module's stellar/rpc.js import is never evaluated.
export {
  CODES,
  STATUS_OPEN,
  validateContribution,
  maxFillAmount,
  remainingCapRoom,
} from "./validate.js";

/** @type {Array<[string, boolean]>} */
const GETTERS = [
  ["get_escrow_summary", false],
  ["get_min_contribution_floor", false],
  ["get_max_per_investor_cap", false],
  ["get_remaining_funding_capacity", false],
  ["get_funding_deadline", false],
  ["get_funding_deadline_extensions", false],
  ["is_funding_expired", false],
  ["is_allowlist_active", false],
  ["get_contribution", true], // needs the investor address
  ["is_investor_allowlisted", true],
  ["get_investor_allowlist_expiry", true],
  ["get_investor_freeze", true],
];

/** @param {unknown} v @returns {bigint | null} */
const toBigIntOrNull = (v) => (v === null || v === undefined ? null : BigInt(/** @type {string | number | bigint | boolean} */ (v)));
/** @param {unknown} v @returns {number | null} */
const toNumberOrNull = (v) => (v === null || v === undefined ? null : Number(v));
/** @param {unknown} v @returns {boolean | null} */
const toBoolOrNull = (v) => (typeof v === "boolean" ? v : null);
/**
 * Decode `get_investor_freeze`: supports either a boolean or an Option<FreezeRecord>.
 * Returns null when the getter was skipped or failed.
 * @param {Record<string, unknown>} raw
 * @returns {boolean | null}
 */
const toFreezeOrNull = (raw) => {
  if (!Object.hasOwn(raw, "get_investor_freeze")) return null;
  const v = raw.get_investor_freeze;
  if (v === null || v === undefined) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "object") {
    const rec = /** @type {Record<string, unknown>} */ (v);
    return typeof rec.frozen === "boolean" ? rec.frozen : true;
  }
  return null;
};

/**
 * Normalize `get_funding_deadline_extensions` return values (object or tuple)
 * into `{ count, originalDeadline }` (seconds), or `null` when unavailable.
 * @param {unknown} v
 * @returns {{ count: number, originalDeadline: number | null } | null}
 */
function parseDeadlineExtensions(v) {
  if (v === null || v === undefined) return null;
  let count = null;
  let originalDeadline = null;
  if (Array.isArray(v)) {
    count = toNumberOrNull(v[0]);
    originalDeadline = toNumberOrNull(v[1]);
  } else if (typeof v === "object") {
    const obj = /** @type {Record<string, unknown>} */ (v);
    count = toNumberOrNull(obj.count ?? obj.extension_count ?? obj.extensions);
    originalDeadline = toNumberOrNull(obj.original_deadline ?? obj.originalDeadline);
  }
  if (count === null || !Number.isFinite(count)) return null;
  return {
    count,
    originalDeadline: originalDeadline !== null && Number.isFinite(originalDeadline) ? originalDeadline : null,
  };
}

/**
 * Read the escrow's funding constraints once, in parallel.
 * @param {object} [opts]
 * @param {string} [opts.contractId]
 * @param {string} [opts.investor] - connected wallet (G...); when omitted the
 *   per-investor contribution is not read and `contribution` stays null.
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} [opts.call] - injected simulate helper (tests)
 * @returns {Promise<EscrowConstraints>}
 */
export async function loadConstraints({ contractId = CONTRACT_ID, investor, call = simulateCall } = {}) {
  /** @type {Array<Promise<[string, unknown]>>} */
  // @ts-expect-error pre-existing lib type error (out of scope)
  const jobs = GETTERS.filter(([, needsInvestor]) => !needsInvestor || investor).map(async ([method, needsInvestor]) => {
    const args = needsInvestor && investor ? [addressArg(investor)] : [];
    try {
      return [method, await call({ contractId, method, args })];
    } catch (err) {
      return [method, { __error: err?.message || String(err) }];
    }
  });
  const entries = await Promise.all(jobs);

  /** @type {Record<string, unknown>} */

  /** @type {Record<string, unknown>} */
  const raw = {};
  /** @type {EscrowConstraints["errors"]} */
  const errors = [];
  for (const [method, value] of entries) {
    if (value && typeof value === "object" && "__error" in value) {
      errors.push({ method, message: /** @type {string} */ (value.__error) });
    } else {
      raw[method] = value;
    }
  }

  const summaryValue = raw.get_escrow_summary;
  const summary = summaryValue && typeof summaryValue === "object" ? /** @type {Record<string, unknown>} */ (summaryValue) : null;
  const escrowValue = summary?.escrow;
  const escrow = escrowValue && typeof escrowValue === "object" ? /** @type {Record<string, unknown>} */ (escrowValue) : null;
  const timingGetters = [
    ...(summary?.paused === true ? ["get_pause_remaining_secs"] : []),
    ...(summary?.legal_hold === true ? ["get_legal_hold_clearable_at"] : []),
  ];
  const timingEntries = await Promise.all(
    timingGetters.map(async (method) => {
      try {
        return [method, await call({ contractId, method, args: [] })];
      } catch (err) {
        return [method, { __error: err?.message || String(err) }];
      }
    }),
  );
  for (const [method, value] of timingEntries) {
    if (value && typeof value === "object" && "__error" in value) {
      errors.push({ method, message: /** @type {string} */ (value.__error) });
    } else {
      raw[method] = value;
    }
  }

  return {
    minContributionFloor: toBigIntOrNull(raw.get_min_contribution_floor),
    // None on-chain -> null -> "No cap"
    maxPerInvestorCap: toBigIntOrNull(raw.get_max_per_investor_cap),
    remainingCapacity: toBigIntOrNull(raw.get_remaining_funding_capacity),
    // None on-chain -> null -> "No deadline"
    fundingDeadline: toNumberOrNull(raw.get_funding_deadline),
    fundingDeadlineExtensions: parseDeadlineExtensions(raw.get_funding_deadline_extensions),
    expired: typeof raw.is_funding_expired === "boolean" ? raw.is_funding_expired : null,
    paused: typeof summary?.paused === "boolean" ? summary.paused : null,
    legalHold: typeof summary?.legal_hold === "boolean" ? summary.legal_hold : null,
    pauseRemainingSecs: toNumberOrNull(raw.get_pause_remaining_secs),
    legalHoldClearableAt: toNumberOrNull(raw.get_legal_hold_clearable_at),
    status: escrow ? toNumberOrNull(escrow.status) : null,
    contribution: investor ? toBigIntOrNull(raw.get_contribution) : null,
    allowlistActive: toBoolOrNull(raw.is_allowlist_active),
    allowlisted: investor ? toBoolOrNull(raw.is_investor_allowlisted) : null,
    allowlistExpiresAt: investor ? toNumberOrNull(raw.get_investor_allowlist_expiry) : null,
    frozen: investor ? toFreezeOrNull(raw) : null,
    errors,
  };
}

 *   5. FROZEN            - investor is frozen on this escrow
 *   6. NOT_ALLOWLISTED   - allowlist active and investor is not allowlisted
 *   7. ALLOWLIST_EXPIRED - allowlist active and investor's allowlist entry expired
 *   8. BELOW_FLOOR       - amount < minimum contribution floor
 *   9. ABOVE_INVESTOR_CAP- amount + existing contribution > per-investor cap
 *  10. ABOVE_CAPACITY    - amount > remaining funding capacity
  if (c.frozen === true) return fail(CODES.FROZEN);
  if (c.allowlistActive === true && c.allowlisted === false) return fail(CODES.NOT_ALLOWLISTED);
  if (
    c.allowlistActive === true &&
    c.allowlistExpiresAt !== null &&
    c.allowlistExpiresAt !== undefined &&
    nowSeconds >= c.allowlistExpiresAt
  ) {
    return fail(CODES.ALLOWLIST_EXPIRED);
  }
 *   3. EXPIRED           - on-chain is_funding_expired is true
 *   4. DEADLINE_PASSED   - now >= funding deadline
 *   5. NOT_OPEN          - escrow status is not Open
 *   6. BELOW_FLOOR       - amount < minimum contribution floor
 *   7. ABOVE_INVESTOR_CAP- amount + existing contribution > per-investor cap
 *   8. ABOVE_CAPACITY    - amount > remaining funding capacity
  if (c.expired === true) return fail(CODES.EXPIRED);
 * @param {{nowSeconds?: number}} [opts] - injectable clock (tests)

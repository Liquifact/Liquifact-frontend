// Load and normalise an investor's on-chain position (#1654).
//
// Primary read is the composite `get_investor_position` entrypoint (one call
// returning contribution, effective yield, claim gate, claimed/refunded flags
// and the live claimable payout) plus the standalone `get_investor_share_bps`
// and `get_investor_yield_bps` getters. When the composite call fails — e.g.
// an older deployed wasm — every scalar falls back to its own getter, so one
// missing entrypoint never blanks the whole card. Each failed read is recorded
// in `errors` and its field keeps the zero default.
import { CONTRACT_ID } from "../config.js";
import { simulateCall, addressArg } from "../stellar/rpc.js";

/** @typedef {import("../types.js").InvestorPosition} InvestorPosition */

/** @param {unknown} v @returns {bigint} */
const toBigIntOrZero = (v) => {
  if (v === null || v === undefined) return 0n;
  try {
    return BigInt(/** @type {string | number | bigint | boolean} */ (v));
  } catch {
    return 0n;
  }
};

/** @param {unknown} v @returns {number} */
const toNumberOrZero = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} call
 * @param {string} contractId
 * @param {string} method
 * @param {string} investor
 * @param {InvestorPosition["errors"]} errors
 * @returns {Promise<unknown>} the decoded value, or undefined on failure
 */
async function read(call, contractId, method, investor, errors) {
  try {
    return await call({ contractId, method, args: [addressArg(investor)] });
  } catch (err) {
    errors.push({ method, message: err?.message || String(err) });
    return undefined;
  }
}

/**
 * Read one investor's position on a specific escrow contract.
 *
 * @param {object} [opts]
 * @param {string} [opts.contractId]
 * @param {string} [opts.investor] - connected wallet (G...); returns null when omitted
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} [opts.call] - injected simulate helper (tests)
 * @returns {Promise<InvestorPosition | null>}
 *   `contribution` and `claimablePayout` are BigInt stroops; `shareBps` and
 *   `yieldBps` are numbers in basis points; `claimNotBefore` is a unix-seconds
 *   ledger timestamp (0 = no claim gate).
 */
export async function loadPosition({ contractId = CONTRACT_ID, investor, call = simulateCall } = {}) {
  if (!investor) return null;

  /** @type {InvestorPosition["errors"]} */
  const errors = [];

  const [positionRaw, shareRaw, yieldRaw] = await Promise.all([
    read(call, contractId, "get_investor_position", investor, errors),
    read(call, contractId, "get_investor_share_bps", investor, errors),
    read(call, contractId, "get_investor_yield_bps", investor, errors),
  ]);

  /** @type {Record<string, unknown>} */
  let fields = {};
  if (positionRaw && typeof positionRaw === "object") {
    const p = /** @type {Record<string, unknown>} */ (positionRaw);
    fields = {
      contribution: p.contribution,
      yieldBps: p.effective_yield_bps,
      claimNotBefore: p.claim_not_before,
      claimed: p.claimed,
      refunded: p.refunded,
      claimablePayout: p.claimable_payout,
    };
  } else {
    // Composite entrypoint unavailable: read each scalar on its own.
    const [contribution, claimNotBefore, claimed, refunded, claimablePayout] = await Promise.all([
      read(call, contractId, "get_contribution", investor, errors),
      read(call, contractId, "get_investor_claim_not_before", investor, errors),
      read(call, contractId, "is_investor_claimed", investor, errors),
      read(call, contractId, "is_investor_refunded", investor, errors),
      read(call, contractId, "get_claimable_payout", investor, errors),
    ]);
    fields = { contribution, yieldBps: undefined, claimNotBefore, claimed, refunded, claimablePayout };
  }

  return {
    investor,
    contribution: toBigIntOrZero(fields.contribution),
    shareBps: toNumberOrZero(shareRaw),
    // Prefer the dedicated getter; the composite's effective_yield_bps is the fallback.
    yieldBps: toNumberOrZero(yieldRaw ?? fields.yieldBps),
    claimNotBefore: toNumberOrZero(fields.claimNotBefore),
    claimed: fields.claimed === true,
    refunded: fields.refunded === true,
    claimablePayout: toBigIntOrZero(fields.claimablePayout),
    errors,
  };
}

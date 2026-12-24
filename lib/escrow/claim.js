// Load and derive the investor's payout-claim state for a settled escrow (#1600).
//
// Reads get_claimable_payout, preview_claim_split, is_investor_claimed and
// get_investor_claim_not_before in parallel. Every failed read is recorded in
// `errors` and its field keeps a zero default — loadClaimState never throws.
import { simulateCall, addressArg } from "../stellar/rpc.js";

/** @param {unknown} v @returns {bigint} */
const toBigIntOrZero = (v) => {
  if (v === null || v === undefined) return 0n;
  try {
    return BigInt(v);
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
 * Simulate one read-only getter, recording failures instead of throwing.
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} call
 * @param {string} contractId
 * @param {string} method
 * @param {string} investor
 * @param {Array<{method: string, message: string}>} errors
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
 * Read one investor's claimable payout state on a specific escrow contract.
 *
 * @param {object} [opts]
 * @param {string} [opts.contractId] - escrow contract id (C...)
 * @param {string} [opts.investor] - connected wallet (G...); returns null when omitted
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} [opts.call] - injected simulate helper (tests)
 * @returns {Promise<{ claimablePayout: bigint, principal: bigint, yield: bigint, claimed: boolean, claimableAt: number, errors: Array<{method: string, message: string}>} | null>}
 *   `claimablePayout`, `principal` and `yield` are BigInt stroops; `claimableAt` is a
 *   unix-seconds timestamp (0 = no lock / unlocked). Every failed read is appended to
 *   `errors` with its method name; the call never throws.
 */
export async function loadClaimState({ contractId, investor, call = simulateCall } = {}) {
  if (!investor || !contractId) return null;

  /** @type {Array<{method: string, message: string}>} */
  const errors = [];

  const [claimablePayoutRaw, splitRaw, claimedRaw, claimNotBeforeRaw] = await Promise.all([
    read(call, contractId, "get_claimable_payout", investor, errors),
    read(call, contractId, "preview_claim_split", investor, errors),
    read(call, contractId, "is_investor_claimed", investor, errors),
    read(call, contractId, "get_investor_claim_not_before", investor, errors),
  ]);

  let principal = 0n;
  let yieldStroops = 0n;
  if (splitRaw && typeof splitRaw === "object") {
    const s = /** @type {Record<string, unknown>} */ (splitRaw);
    principal = toBigIntOrZero(s.principal ?? s.principal_stroops ?? 0);
    yieldStroops = toBigIntOrZero(s.yield ?? s.yield_stroops ?? 0);
  }

  return {
    claimablePayout: toBigIntOrZero(claimablePayoutRaw),
    principal,
    yield: yieldStroops,
    claimed: claimedRaw === true,
    claimableAt: toNumberOrZero(claimNotBeforeRaw),
    errors,
  };
}

/**
 * Pure UI derivation for the claim panel.
 *
 * @param {object} state - result of loadClaimState
 * @param {number} [nowSeconds] - current unix seconds (defaults to now)
 * @returns {{ mode: "claim"|"locked"|"claimed"|"none", claimablePayout: bigint, principal: bigint, yield: bigint, claimableAt: number, secondsRemaining?: number, claimed: boolean }}
 */
export function deriveClaimUi(state, nowSeconds = Math.floor(Date.now() / 1000)) {
  const claimablePayout = BigInt(state.claimablePayout ?? 0n);
  const claimed = Boolean(state.claimed);
  const claimableAt = Number(state.claimableAt ?? 0);
  const principal = BigInt(state.principal ?? 0n);
  const yieldStroops = BigInt(state.yield ?? 0n);

  if (claimed) {
    return { mode: "claimed", claimablePayout, principal, yield: yieldStroops, claimableAt, claimed: true };
  }

  if (claimableAt > 0 && nowSeconds < claimableAt) {
    return {
      mode: "locked",
      claimablePayout,
      principal,
      yield: yieldStroops,
      claimableAt,
      secondsRemaining: claimableAt - nowSeconds,
      claimed: false,
    };
  }

  if (claimablePayout > 0n) {
    return { mode: "claim", claimablePayout, principal, yield: yieldStroops, claimableAt, claimed: false };
  }

  return { mode: "none", claimablePayout: 0n, principal: 0n, yield: 0n, claimableAt: 0, claimed: false };
}

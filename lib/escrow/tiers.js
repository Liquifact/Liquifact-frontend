// Load and preview on-chain yield tiers for lock-commitment funding.
// Tiers reward investors who commit to a minimum lock period with a higher yield.
// A missing or failed get_yield_tiers call returns [] — it never blocks funding.
import { CONTRACT_ID } from "../config.js";
import { simulateCall, addressArg, i128Arg } from "../stellar/rpc.js";
import { nativeToScVal } from "@stellar/stellar-sdk";

/** @typedef {{ lockSecs: number, yieldBps: number }} YieldTier */

/** Build a u64 ScVal argument. */
const u64Arg = (value) => nativeToScVal(BigInt(value), { type: "u64" });

/**
 * Load the escrow's on-chain yield tiers sorted by lock duration ascending.
 * Returns an empty array when the escrow has no tiers or the call fails.
 *
 * @param {object} [opts]
 * @param {string} [opts.contractId]
 * @param {(params: object) => Promise<unknown>} [opts.call]
 * @returns {Promise<YieldTier[]>}
 */
export async function loadYieldTiers({ contractId = CONTRACT_ID, call = simulateCall } = {}) {
  try {
    const raw = await call({ contractId, method: "get_yield_tiers", args: [] });
    if (!Array.isArray(raw) || raw.length === 0) return [];
    return raw
      .map((entry) => ({
        lockSecs: Number(entry?.lock_secs ?? entry?.lockSecs ?? 0),
        yieldBps: Number(entry?.yield_bps ?? entry?.yieldBps ?? 0),
      }))
      .filter((t) => t.lockSecs > 0 && t.yieldBps >= 0)
      .sort((a, b) => a.lockSecs - b.lockSecs);
  } catch {
    return [];
  }
}

/**
 * Simulate preview_yield_tier to get the effective yield for a given lock
 * duration and amount. Falls back to null on any error.
 *
 * @param {object} opts
 * @param {string} [opts.contractId]
 * @param {bigint} opts.amountStroops
 * @param {number} opts.lockSecs
 * @param {(params: object) => Promise<unknown>} [opts.call]
 * @returns {Promise<number | null>} effective yieldBps or null
 */
export async function previewTier({ contractId = CONTRACT_ID, amountStroops, lockSecs, call = simulateCall } = {}) {
  try {
    const result = await call({
      contractId,
      method: "preview_yield_tier",
      args: [i128Arg(amountStroops), u64Arg(lockSecs)],
    });
    if (result === null || result === undefined) return null;
    const bps = Number(result);
    return Number.isFinite(bps) && bps >= 0 ? bps : null;
  } catch {
    return null;
  }
}

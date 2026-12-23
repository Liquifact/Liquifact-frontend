// Load SME collateral commitment from the escrow contract (#1648).
import { CONTRACT_ID } from "../config.js";
import { simulateCall } from "../stellar/rpc.js";

/**
 * Load the SME collateral commitment recorded on the escrow contract.
 *
 * Calls `get_sme_collateral_commitment` via simulation and normalises the
 * Soroban Option<{amount, asset, recorded_at}> into a plain object or null.
 *
 * @param {object} opts
 * @param {string} [opts.contractId]
 * @param {function} [opts.call] - injected simulate helper (tests)
 * @returns {Promise<{amount: string, asset: string, recordedAt: number|null}|null>}
 *   Returns null when the contract returns None or the value is empty.
 */
export async function loadCollateral({ contractId = CONTRACT_ID, call = simulateCall } = {}) {
  const raw = await call({ contractId, method: "get_sme_collateral_commitment" });

  // Soroban returns None as null/undefined; treat both as "not recorded".
  if (raw === null || raw === undefined) return null;

  // If the contract returns a plain falsy value treat it as None.
  if (!raw) return null;

  // Normalise the returned struct. Field names may come back as camelCase or
  // snake_case depending on the SDK version used by the RPC node.
  const amount = raw.amount !== undefined ? String(raw.amount) : raw.Amount !== undefined ? String(raw.Amount) : null;
  const asset = raw.asset !== undefined ? String(raw.asset) : raw.Asset !== undefined ? String(raw.Asset) : null;
  const recordedAt =
    raw.recorded_at !== undefined
      ? Number(raw.recorded_at)
      : raw.recordedAt !== undefined
        ? Number(raw.recordedAt)
        : raw.RecordedAt !== undefined
          ? Number(raw.RecordedAt)
          : null;

  if (amount === null && asset === null) return null;

  return { amount: amount ?? "0", asset: asset ?? "", recordedAt };
}

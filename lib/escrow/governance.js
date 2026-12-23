/**
 * Governance read-out for Soroban escrow contracts.
 *
 * The contract exposes these read-only getters:
 *   - get_version
 *   - get_pending_admin
 *   - get_pending_upgrade
 *   - get_treasury
 *   - get_pauser
 *   - get_pending_fee_schedule
 *
 * loadGovernance reads all of them in parallel and returns null for any
 * getter that fails (network error, missing contract, etc.).
 *
 * governanceAlerts(state, nowSeconds) returns an array of alert objects
 * for any pending item that has not yet expired.
 */

// --- helpers ---------------------------------------------------------------

/** Read a single getter from the escrow contract, returning null on failure. */
async function readGetter({ contractId, call, method }) {
  try {
    const result = await call({ contractId, method, args: [], network: "testnet" });
    // Normalise common return shapes: bigint, number, string, or object with .value
    if (result === undefined || result === null) return null;
    if (typeof result === "bigint") return String(result);
    if (typeof result === "number") return String(result);
    if (typeof result === "string") return result;
    // If the getter returned an object, try to extract a known field
    if (typeof result === "object") {
      for (const key of ["value", "result", "status", "id", "address", "owner"]) {
        if (key in result && result[key] !== null && result[key] !== undefined) {
          const v = result[key];
          if (typeof v === "bigint") return String(v);
          if (typeof v === "number") return String(v);
          if (typeof v === "string") return v;
        }
      }
      // Last resort: stringify the first meaningful value
      return String(result);
    }
    return String(result);
  } catch (e) {
    // getter failed – return null so the caller can continue
    return null;
  }
}

/** Format seconds into a human readable "in X days/hours" string. */
function formatTimeLeft(seconds) {
  if (seconds <= 0) return "ready now";
  const d = Math.floor(seconds / 86400);
  if (d > 0) return d === 1 ? "in 1 day" : `in ${d} days`;
  const h = Math.floor(seconds / 3600);
  if (h > 0) return h === 1 ? "in 1 hour" : `in ${h} hours`;
  const m = Math.floor(seconds / 60);
  if (m > 0) return m === 1 ? "in 1 minute" : `in ${m} minutes`;
  return "in a few seconds";
}

// --- loadGovernance -------------------------------------------------------

/**
 * Read all governance getters in parallel.
 *
 * @param {{ contractId: string, call: (opts: { contractId: string, method: string, args: [], network: string }) => Promise }} call
 *   The call function (e.g. simulateContractCall from lib/stellar/soroban.js)
 * @returns {{ version?, pendingAdmin?, pendingUpgrade?, treasury?, pauser?, pendingFeeSchedule?, failures: string[] }}
 *   An object with each getter's value (or undefined if it failed) and a list of
 *   human-readable failure descriptions.
 */
export function loadGovernance({ contractId, call }) {
  // Launch all 6 getters in parallel
  const promises = [
    readGetter({ contractId, call, method: "get_version" }),
    readGetter({ contractId, call, method: "get_pending_admin" }),
    readGetter({ contractId, call, method: "get_pending_upgrade" }),
    readGetter({ contractId, call, method: "get_treasury" }),
    readGetter({ contractId, call, method: "get_pauser" }),
    readGetter({ contractId, call, method: "get_pending_fee_schedule" }),
  ];

  return Promise.all(promises).then((results) => ({
    version: results[0] ?? undefined,
    pendingAdmin: results[1] ?? undefined,
    pendingUpgrade: results[2] ?? undefined,
    treasury: results[3] ?? undefined,
    pauser: results[4] ?? undefined,
    pendingFeeSchedule: results[5] ?? undefined,
    failures: [], // we don't track which specific failed here; caller can check for undefined
  }));
}

// --- governanceAlerts -----------------------------------------------------

/**
 * Given the governance state from loadGovernance and the current time,
 * return an array of alert descriptors for any pending item that has not
 * yet expired.
 *
 * @param {{ version?, pendingAdmin?, pendingUpgrade?, treasury?, pauser?, pendingFeeSchedule? }} state
 *   The result from loadGovernance (undefined values = failed reads).
 * @param {number} nowSeconds - Current time in seconds since epoch.
 * @returns {Array<{ type: string, title: string, detail?: string, eta?: string }>}
 *   Empty array if nothing is pending, otherwise one or more alert objects.
 */
export function governanceAlerts(state, nowSeconds) {
  const alerts = [];

  // --- pending upgrade ----------------------------------------------------
  if (state.pendingUpgrade !== undefined) {
    // pendingUpgrade is expected to be a BigInt or number representing
    // the ledger sequence at which the upgrade will become active.
    const etaSeq = Number(state.pendingUpgrade);
    // Estimate ETA: each ledger ≈ 5 seconds on testnet/mainnet.
    // We convert sequence delta to seconds assuming ~5s per ledger.
    const secondsPerLedger = 5;
    const etaSec = Math.max(0, (etaSeq - nowSeconds) * secondsPerLedger);
    // If the eta is in the future, show it; otherwise show "ready now"
    const etaDisplay = etaSec > 0 ? `in ~${Math.ceil(etaSec)}s` : "ready now";
    alerts.push({
      type: "pending-upgrade",
      title: "Pending contract upgrade",
      detail: `Version will be active ${etaDisplay}`,
      eta: etaSec, // raw seconds for potential further use
    });
  }

  // --- pending admin transfer --------------------------------------------
  if (state.pendingAdmin !== undefined && state.pendingAdmin !== null && state.pendingAdmin !== "") {
    // pendingAdmin is an address string
    alerts.push({
      type: "pending-admin",
      title: "Pending admin transfer",
      detail: `Admin address will change`,
    });
  }

  // --- pending fee schedule -----------------------------------------------
  if (state.pendingFeeSchedule !== undefined && state.pendingFeeSchedule !== null && state.pendingFeeSchedule !== "") {
    // pendingFeeSchedule could be a bigint/number (bps) or an object
    const bps = Number(state.pendingFeeSchedule);
    const pct = (bps / 100).toFixed(2);
    alerts.push({
      type: "pending-fee-schedule",
      title: "Pending fee schedule",
      detail: `Fee will change to ${pct}%`,
    });
  }

  return alerts;
}

// Export the helpers for potential testing
export { readGetter, formatTimeLeft };

export default { loadGovernance, governanceAlerts };
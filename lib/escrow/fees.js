// Load escrow fee parameters and compute exact net-of-fee investor payouts.
// All monetary math uses BigInt minor units via lib/money.js (no floats).
import { CONTRACT_ID } from "../config.js";
import * as money from "../money.js";

const BPS_DENOMINATOR = 10000n;
const BPS_ROUNDING = BPS_DENOMINATOR / 2n;

/**
 * Parse a basis-points value into a validated integer in [0, 10000].
 * @param {unknown} value
 * @param {string} name
 * @returns {number}
 */
function parseBps(value, name) {
  const bps = Number(value);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new RangeError(`${name} must be an integer between 0 and 10000`);
  }
  return bps;
}

/**
 * Read the escrow's performance fee, protocol fee, and active fee schedule.
 *
 * @param {object} [opts]
 * @param {string} [opts.contractId]
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} [opts.call]
 * @returns {Promise<{ performanceFeeBps: number, protocolFeeBps: number, schedule: unknown }>}
 */
export async function loadFees({ contractId = CONTRACT_ID, call } = {}) {
  const invoke = call ?? (await import("../stellar/rpc.js")).simulateCall;
  const [perfRaw, protoRaw, scheduleRaw] = await Promise.all([
    invoke({ contractId, method: "get_performance_fee_bps", args: [] }),
    invoke({ contractId, method: "get_protocol_fee_bps", args: [] }),
    invoke({ contractId, method: "get_active_fee_schedule", args: [] }).catch(() => null),
  ]);

  return {
    performanceFeeBps: parseBps(perfRaw, "performanceFeeBps"),
    protocolFeeBps: parseBps(protoRaw, "protocolFeeBps"),
    schedule: scheduleRaw ?? null,
  };
}

/**
 * Compute gross payout, performance fee, and net payout at maturity.
 *
 * - Gross interest = roundHalfUp(principal * yieldBps / 10000)
 * - Gross payout   = principal + grossInterest
 * - Performance fee = roundHalfUp(grossInterest * performanceFeeBps / 10000)
 * - Net payout     = gross - fee
 *
 * Exact to 7 decimals (BigInt minor units); never uses float arithmetic.
 *
 * @param {{ amount: string | number, yieldBps: number, performanceFeeBps?: number, currency: string }} input
 * @returns {{ gross: bigint, fee: bigint, net: bigint }}
 */
export function netPayout({ amount, yieldBps, performanceFeeBps = 0, currency }) {
  const principal = money.parse(amount, currency);
  const yBps = Number(yieldBps);
  if (!Number.isInteger(yBps) || yBps < 0) {
    throw new RangeError("yieldBps must be a non-negative integer");
  }
  const fBps = parseBps(performanceFeeBps, "performanceFeeBps");

  const grossInterest = (principal * BigInt(yBps) + BPS_ROUNDING) / BPS_DENOMINATOR;
  const gross = money.add(principal, grossInterest);
  const fee = (grossInterest * BigInt(fBps) + BPS_ROUNDING) / BPS_DENOMINATOR;
  const net = money.sub(gross, fee, { clamp: true });

  return { gross, fee, net };
}

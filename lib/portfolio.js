// Investor portfolio aggregation (#1461).
// Pure and dependency-light so `node --test` can import it directly.
import { DECIMALS, add, parse } from "./money.js";

/** Exit states a portfolio row can be in, derived from invoice status + refund flag. */
export const EXIT_STATUS = Object.freeze({
  ACTIVE: "active", // escrow open/funded, capital still at work
  SETTLED: "settled", // escrow settled or withdrawn, position closed out
  REFUNDABLE: "refundable", // escrow cancelled, refund not yet claimed
  REFUNDED: "refunded", // escrow cancelled, refund already claimed
});

/** Claim states a portfolio row can be in, derived from loadClaimState + deriveClaimUi. */
export const CLAIM_STATUS = Object.freeze({
  CLAIMABLE: "claimable", // principal + yield claimable now
  LOCKED: "locked", // claimable but time-locked until claimableAt
  CLAIMED: "claimed", // payout already claimed
  NONE: "none", // nothing claimable
});

/** Map a deriveClaimUi mode to a portfolio claim status. */
export function claimStatusFor(mode) {
  switch (mode) {
    case "claim": return CLAIM_STATUS.CLAIMABLE;
    case "locked": return CLAIM_STATUS.LOCKED;
    case "claimed": return CLAIM_STATUS.CLAIMED;
    default: return CLAIM_STATUS.NONE;
  }
}

function lookup(source, id) {
  if (!source) return undefined;
  if (source instanceof Map) return source.get(id);
  return Object.prototype.hasOwnProperty.call(source, id) ? source[id] : undefined;
}

function isError(value) {
  return value instanceof Error || (value !== null && typeof value === "object" && "error" in value);
}

/** Normalise a contribution reading (stroops) to BigInt minor units, or null when unusable. */
function toMinor(value) {
  if (typeof value === "bigint") return value >= 0n ? value : null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return parse(value, "XLM", { minor: true });
  return null;
}

/** Map an invoice status and refund flag to an exit status. */
export function exitStatusFor(status, refunded) {
  if (status === "cancelled") return refunded ? EXIT_STATUS.REFUNDED : EXIT_STATUS.REFUNDABLE;
  if (status === "settled" || status === "withdrawn") return EXIT_STATUS.SETTLED;
  return EXIT_STATUS.ACTIVE;
}

/**
 * Build portfolio rows and per-currency totals for a connected investor.
 *
 * @param {object} input
 * @param {Array<object>} input.invoices - invoices from `listInvoices()`
 * @param {Record<string, bigint|string|number|Error|{error: unknown}>|Map} input.contributions
 *   contribution per invoice id in minor units (stroops). An `Error` (or `{ error }`)
 *   marks a row whose on-chain read failed; missing ids are treated as not contributed.
 * @param {Record<string, boolean>|Map} [input.refunded] - refund flag per invoice id
 * @param {Record<string, string>|Map} [input.claims] - claim mode per invoice id
 *   ("claim"|"locked"|"claimed"|"none"); derived from loadClaimState + deriveClaimUi
 * @returns {{ rows: Array<object>, totals: Array<{ currency: string, contributed: bigint, outstanding: bigint, count: number }> }}
 *   `rows` keeps invoice order and hides zero-contribution invoices; error rows are kept
 *   (so the UI can surface them) but excluded from totals. `totals` is one entry per
 *   currency, sorted by currency code, summed with lib/money.js (never floats).
 *   `outstanding` excludes refunded positions. Each row carries a `claimStatus`
 *   ("claimable"|"locked"|"claimed"|"none") for settled positions.
 */
// @ts-expect-error pre-existing lib type error (out of scope)
export function buildPortfolio({ invoices, contributions, refunded, claims = {} } = {}) {
  const rows = [];
  const totals = new Map();
  const seen = new Set();

  for (const invoice of Array.isArray(invoices) ? invoices : []) {
    const id = invoice?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const reading = lookup(contributions, id);
    if (reading === undefined || reading === null) continue;

    const currency = invoice.currency || "XLM";
    const status = invoice.status || "unknown";
    const supported = DECIMALS[currency] !== undefined;

    if (isError(reading) || !supported) {
      rows.push({ id, invoice, currency, status, contributed: null, refunded: false, exitStatus: null, error: true });
      continue;
    }

    const contributed = toMinor(reading);
    if (contributed === null) {
      rows.push({ id, invoice, currency, status, contributed: null, refunded: false, exitStatus: null, error: true });
      continue;
    }
    if (contributed === 0n) continue; // never contributed (or fully unfunded): hide

    const isRefunded = lookup(refunded, id) === true;
    rows.push({
      id,
      invoice,
      currency,
      status,
      contributed,
      refunded: isRefunded,
      exitStatus: exitStatusFor(status, isRefunded),
      claimStatus: claimStatusFor(lookup(claims, id)),
      error: false,
    });

    const total = totals.get(currency) || { currency, contributed: 0n, outstanding: 0n, count: 0 };
    total.contributed = add(total.contributed, contributed);
    if (!isRefunded) total.outstanding = add(total.outstanding, contributed);
    total.count += 1;
    totals.set(currency, total);
  }

  return {
    rows,
    totals: [...totals.values()].sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)),
  };
}

/** Fixed ceiling on concurrent on-chain reads so a large address book stays polite (#1614). */
export const READ_CONCURRENCY = 4;

/**
 * Run an async worker over items with at most `limit` in flight at once,
 * preserving input order in the result array.
 */
export async function mapWithConcurrency(items, limit, worker) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return [];
  const requested = Number.isFinite(limit) ? Math.floor(limit) : 1;
  const width = Math.max(1, Math.min(requested, list.length));
  const results = new Array(list.length);
  let next = 0;
  async function run() {
    while (next < list.length) {
      const index = next++;
      results[index] = await worker(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: width }, run));
  return results;
}

function normalizeAddressEntries(addresses) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(addresses) ? addresses : []) {
    const entry = typeof raw === "string" ? { address: raw, label: "" } : raw;
    const address = typeof entry?.address === "string" ? entry.address.trim() : "";
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push({
      address,
      label: typeof entry?.label === "string" ? entry.label : "",
      connected: Boolean(entry?.connected),
    });
  }
  return out;
}

/**
 * Aggregate portfolio rows across several addresses (connected wallet plus
 * watch-only addresses) with per-address and combined per-currency totals.
 *
 * @param {object} input
 * @param {Array<object>} input.invoices
 * @param {Array<string|{address: string, label?: string, connected?: boolean}>} input.addresses
 * @param {Record<string, {contributions?: object, refunded?: object, claims?: object}>|Map} [input.readings]
 *   per-address reading maps passed to `buildPortfolio`.
 * @returns {{ rows: Array<object>, perAddress: Array<object>, totals: Array<object> }}
 *   `rows` are tagged with `address`, `label` and `connected`; `perAddress` keeps
 *   each address's own rows and totals; `totals` is the exact BigInt sum across
 *   all addresses, so combined totals equal the sum of per-address totals.
 */
export function buildMultiPortfolio({ invoices, addresses, readings } = {}) {
  const entries = normalizeAddressEntries(addresses);
  const rows = [];
  const perAddress = [];
  const totals = new Map();

  for (const entry of entries) {
    const reading = lookup(readings, entry.address);
    const result = buildPortfolio({
      invoices,
      contributions: reading?.contributions,
      refunded: reading?.refunded,
      claims: reading?.claims,
    });
    const taggedRows = result.rows.map((row) => ({
      ...row,
      address: entry.address,
      label: entry.label,
      connected: entry.connected,
    }));
    perAddress.push({ ...entry, rows: taggedRows, totals: result.totals });
    rows.push(...taggedRows);
    for (const total of result.totals) {
      const combined = totals.get(total.currency) || {
        currency: total.currency,
        contributed: 0n,
        outstanding: 0n,
        count: 0,
      };
      combined.contributed = add(combined.contributed, total.contributed);
      combined.outstanding = add(combined.outstanding, total.outstanding);
      combined.count += total.count;
      totals.set(total.currency, combined);
    }
  }

  return {
    rows,
    perAddress,
    totals: [...totals.values()].sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0)),
  };
}

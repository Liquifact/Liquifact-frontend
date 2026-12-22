// Yearly investor statement aggregation and CSV export.
// Pure and dependency-light so `node --test` can import it directly.
import { toCsv } from "./csv.js";
import { DECIMALS, add, parse, sub } from "./money.js";

export const EVENT_TYPES = Object.freeze({
  FUNDING: "funding",
  UNFUND: "unfund",
  REFUND: "refund",
  CLAIM: "claim",
});

const VALID_EVENT_TYPES = new Set(Object.values(EVENT_TYPES));

/**
 * Convert a timestamp-like value to a valid Date, or null.
 * @param {unknown} value
 * @returns {Date|null}
 */
function toValidDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Normalise a minor-unit amount (stroops) to a positive BigInt, or null.
 * @param {unknown} value
 * @returns {bigint|null}
 */
function toPositiveMinor(value) {
  if (typeof value === "bigint") return value > 0n ? value : null;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const v = BigInt(value.trim());
    return v > 0n ? v : null;
  }
  return null;
}

/**
 * Classify a transaction into one of the four statement event types, or null.
 * @param {object} tx
 * @returns {string|null}
 */
function classifyTx(tx) {
  if (typeof tx?.type === "string") {
    const normalized = tx.type.trim().toLowerCase();
    if (VALID_EVENT_TYPES.has(normalized)) return normalized;
    if (normalized === "fund" || normalized === "contribute") return EVENT_TYPES.FUNDING;
  }
  if (typeof tx?.label === "string") {
    const label = tx.label;
    if (/\bunfund\b|\bwithdraw\b/i.test(label)) return EVENT_TYPES.UNFUND;
    if (/\brefund\b/i.test(label)) return EVENT_TYPES.REFUND;
    if (/\bclaim\b|\bpayout\b|\bsettle\b/i.test(label)) return EVENT_TYPES.CLAIM;
    if (/\bfund\b|\bcontribute\b|\binvest\b/i.test(label)) return EVENT_TYPES.FUNDING;
  }
  return null;
}

/**
 * Extract a currency code from a label like "Fund INV_0001 (250 USDC)".
 * @param {string} label
 * @returns {string|null}
 */
function currencyFromLabel(label) {
  if (typeof label !== "string") return null;
  const match = label.match(/\([\d.]+\s+([A-Za-z0-9]+)\)/);
  if (!match) return null;
  const code = match[1].toUpperCase();
  return DECIMALS[code] !== undefined ? code : null;
}

/**
 * Resolve a transaction's amount in minor units (BigInt), falling back to label parsing.
 * @param {object} tx
 * @param {string} currency
 * @returns {bigint|null}
 */
function resolveTxAmount(tx, currency) {
  const direct = toPositiveMinor(tx?.amountStroops ?? tx?.amountMinor ?? tx?.amount);
  if (direct !== null) return direct;

  if (typeof tx?.label === "string" && DECIMALS[currency] !== undefined) {
    const match = tx.label.match(/\(([\d.]+)\s+[A-Za-z0-9]+\)/);
    if (match) {
      try {
        const parsed = parse(match[1], currency);
        return parsed > 0n ? parsed : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Convert a BigInt minor-unit amount to an exact plain decimal string (no grouping).
 * @param {bigint} minor
 * @param {string} currency
 * @returns {string}
 */
export function minorToDecimalString(minor, currency) {
  const decimals = DECIMALS[currency] ?? 7;
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const fraction = (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  const body = fraction ? `${whole}.${fraction}` : `${whole}`;
  return negative ? `-${body}` : body;
}

/**
 * Build a yearly investor statement from local transaction history and on-chain positions.
 *
 * @param {object} input
 * @param {number|string} input.year - UTC calendar year (e.g. 2026)
 * @param {Array<object>} [input.txs] - transaction entries from txStore
 * @param {Array<object>|{rows?: Array<object>}} [input.positions] - portfolio rows from buildPortfolio
 * @param {Array<object>} [input.invoices] - invoice records for metadata enrichment
 * @returns {{
 *   year: number,
 *   events: Array<{
 *     timestamp: string,
 *     type: "funding"|"unfund"|"refund"|"claim",
 *     invoiceId: string,
 *     sme: string,
 *     debtor: string,
 *     currency: string,
 *     amount: bigint,
 *     hash: string,
 *     source: "tx"|"position",
 *     label: string
 *   }>,
 *   totals: Array<{
 *     currency: string,
 *     funding: bigint,
 *     unfund: bigint,
 *     refund: bigint,
 *     claim: bigint,
 *     net: bigint,
 *     count: number
 *   }>
 * }}
 */
export function buildStatement({ year, txs = [], positions = [], invoices = [] } = {}) {
  const targetYear = Number.isInteger(Number(year)) ? Number(year) : new Date().getUTCFullYear();

  const invoiceMap = new Map();
  for (const inv of Array.isArray(invoices) ? invoices : []) {
    if (inv?.id) invoiceMap.set(inv.id, inv);
  }

  const events = [];
  const seenTxKeys = new Set();

  // 1. Process confirmed local transactions
  for (const tx of Array.isArray(txs) ? txs : []) {
    if (!tx || typeof tx !== "object") continue;
    if (tx.status && tx.status !== "SUCCESS") continue;

    const type = classifyTx(tx);
    if (!type) continue;

    const date = toValidDate(tx.timestamp ?? tx.updatedAt ?? tx.createdAt);
    if (!date || date.getUTCFullYear() !== targetYear) continue;

    const invoiceId = typeof tx.invoiceId === "string" ? tx.invoiceId : "";
    const invoice = invoiceId ? invoiceMap.get(invoiceId) : null;
    const currency = tx.currency || invoice?.currency || currencyFromLabel(tx.label) || "USDC";
    if (DECIMALS[currency] === undefined) continue;

    const amount = resolveTxAmount(tx, currency);
    if (amount === null) continue;

    events.push({
      timestamp: date.toISOString(),
      type,
      invoiceId,
      sme: invoice?.sme || "",
      debtor: invoice?.debtor || "",
      currency,
      amount,
      hash: typeof tx.hash === "string" ? tx.hash : "",
      source: "tx",
      label: typeof tx.label === "string" ? tx.label : "",
    });

    if (invoiceId) {
      seenTxKeys.add(`${type}:${invoiceId}`);
    }
  }

  // 2. Supplement with on-chain positions not already captured in tx history
  const positionRows = Array.isArray(positions)
    ? positions
    : Array.isArray(positions?.rows)
      ? positions.rows
      : [];

  for (const pos of positionRows) {
    if (!pos || typeof pos !== "object" || pos.error) continue;
    const invoiceId = pos.id || pos.invoice?.id || "";
    const invoice = pos.invoice || (invoiceId ? invoiceMap.get(invoiceId) : null);
    const currency = pos.currency || invoice?.currency || "USDC";
    if (DECIMALS[currency] === undefined) continue;

    const contributed = toPositiveMinor(pos.contributed);
    if (contributed === null) continue;

    const sme = invoice?.sme || "";
    const debtor = invoice?.debtor || "";

    // Funding event from position
    if (!invoiceId || !seenTxKeys.has(`${EVENT_TYPES.FUNDING}:${invoiceId}`)) {
      const fundDate = toValidDate(
        pos.timestamp ?? pos.fundedAt ?? pos.createdAt ?? invoice?.fundedAt ?? invoice?.createdAt ?? invoice?.dueDate
      );
      if (fundDate && fundDate.getUTCFullYear() === targetYear) {
        events.push({
          timestamp: fundDate.toISOString(),
          type: EVENT_TYPES.FUNDING,
          invoiceId,
          sme,
          debtor,
          currency,
          amount: contributed,
          hash: "",
          source: "position",
          label: `Position ${invoiceId}`.trim(),
        });
      }
    }

    // Refund event from position
    if (pos.refunded === true && (!invoiceId || !seenTxKeys.has(`${EVENT_TYPES.REFUND}:${invoiceId}`))) {
      const refundDate = toValidDate(
        pos.refundedAt ?? pos.updatedAt ?? invoice?.updatedAt ?? invoice?.dueDate
      );
      if (refundDate && refundDate.getUTCFullYear() === targetYear) {
        events.push({
          timestamp: refundDate.toISOString(),
          type: EVENT_TYPES.REFUND,
          invoiceId,
          sme,
          debtor,
          currency,
          amount: contributed,
          hash: "",
          source: "position",
          label: `Refund ${invoiceId}`.trim(),
        });
      }
    }

    // Claim / settlement event from position
    const isSettled = pos.exitStatus === "settled" || pos.status === "settled" || pos.status === "withdrawn";
    if (isSettled && (!invoiceId || !seenTxKeys.has(`${EVENT_TYPES.CLAIM}:${invoiceId}`))) {
      const claimDate = toValidDate(
        pos.claimedAt ?? pos.settledAt ?? pos.updatedAt ?? invoice?.settledAt ?? invoice?.dueDate
      );
      if (claimDate && claimDate.getUTCFullYear() === targetYear) {
        const claimedAmount = toPositiveMinor(pos.claimedAmount) ?? contributed;
        events.push({
          timestamp: claimDate.toISOString(),
          type: EVENT_TYPES.CLAIM,
          invoiceId,
          sme,
          debtor,
          currency,
          amount: claimedAmount,
          hash: "",
          source: "position",
          label: `Claim ${invoiceId}`.trim(),
        });
      }
    }
  }

  // Sort chronologically (UTC ascending)
  events.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
    if (a.invoiceId !== b.invoiceId) return a.invoiceId < b.invoiceId ? -1 : 1;
    return a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0;
  });

  // Aggregate BigInt totals per currency
  const totalsMap = new Map();
  for (const ev of events) {
    const entry = totalsMap.get(ev.currency) || {
      currency: ev.currency,
      funding: 0n,
      unfund: 0n,
      refund: 0n,
      claim: 0n,
      net: 0n,
      count: 0,
    };
    entry[ev.type] = add(entry[ev.type], ev.amount);
    entry.count += 1;
    totalsMap.set(ev.currency, entry);
  }

  const totals = [...totalsMap.values()]
    .map((t) => ({
      ...t,
      net: sub(add(add(t.claim, t.refund), t.unfund), t.funding),
    }))
    .sort((a, b) => (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0));

  return { year: targetYear, events, totals };
}

/**
 * Collect distinct UTC years present in txs, positions, and invoices, always including currentYear.
 * Returns years sorted descending (most recent first).
 */
export function availableYears({ txs = [], positions = [], invoices = [], currentYear = new Date().getUTCFullYear() } = {}) {
  const years = new Set([currentYear]);

  for (const tx of Array.isArray(txs) ? txs : []) {
    const d = toValidDate(tx?.timestamp ?? tx?.updatedAt ?? tx?.createdAt);
    if (d) years.add(d.getUTCFullYear());
  }

  const positionRows = Array.isArray(positions)
    ? positions
    : Array.isArray(positions?.rows)
      ? positions.rows
      : [];
  for (const pos of positionRows) {
    for (const candidate of [pos?.timestamp, pos?.fundedAt, pos?.refundedAt, pos?.claimedAt, pos?.settledAt, pos?.updatedAt]) {
      const d = toValidDate(candidate);
      if (d) years.add(d.getUTCFullYear());
    }
  }

  for (const inv of Array.isArray(invoices) ? invoices : []) {
    for (const candidate of [inv?.fundedAt, inv?.createdAt, inv?.settledAt, inv?.dueDate]) {
      const d = toValidDate(candidate);
      if (d) years.add(d.getUTCFullYear());
    }
  }

  return [...years].sort((a, b) => b - a);
}

export const STATEMENT_COLUMNS = [
  { key: "timestamp", label: "Date (UTC)" },
  { key: "type", label: "Type" },
  { key: "invoiceId", label: "Invoice ID" },
  { key: "sme", label: "SME" },
  { key: "debtor", label: "Debtor" },
  { key: "currency", label: "Currency" },
  { key: "amount", label: "Amount", value: (ev) => minorToDecimalString(ev.amount, ev.currency) },
  { key: "source", label: "Source" },
  { key: "hash", label: "Tx Hash" },
];

/**
 * Serialise a statement object to spreadsheet-injection-safe CSV using lib/csv.js toCsv.
 *
 * @param {{ year: number, events: Array<object> }} statement
 * @param {{ bom?: boolean }} [options]
 * @returns {string}
 */
export function statementToCsv(statement, options = {}) {
  return toCsv(statement?.events || [], STATEMENT_COLUMNS, options);
}

/** Deterministic filename for a yearly statement CSV. */
export function statementFilename(year) {
  const safeYear = Number.isInteger(Number(year)) ? Number(year) : new Date().getUTCFullYear();
  return `liquifact-statement-${safeYear}.csv`;
}

/**
 * Download a statement as a CSV file (browser only).
 */
export function exportStatementCsv(statement, filename = statementFilename(statement?.year)) {
  const blob = new Blob([statementToCsv(statement, { bom: true })], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return blob;
}

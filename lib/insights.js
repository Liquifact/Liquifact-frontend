import { add, DECIMALS, parse } from "./money.js";
import { utcDayMs } from "./dueStatus.js";
import { computeListMedians, getRiskBand, scoreInvoice } from "./risk.js";
import { normalizeStatus } from "./timeline.js";

const DEFAULT_DECIMALS = 2;
const CLOSED_STATUSES = new Set(["settled", "cancelled", "withdrawn"]);
const CAPACITY_STATUSES = new Set(["open", "funded", "settled", "cancelled", "withdrawn"]);

function validInvoices(invoices) {
  return Array.isArray(invoices) ? invoices.filter((invoice) => invoice && typeof invoice === "object") : [];
}

/**
 * Count invoices in yield ranges. `bucketsBps` contains ascending upper bounds;
 * the final bucket includes every yield at or above its lower bound.
 */
export function yieldHistogram(invoices, bucketsBps) {
  if (!Array.isArray(bucketsBps) || bucketsBps.length === 0) return [];
  const bounds = [...new Set(bucketsBps.filter((bound) => Number.isFinite(bound) && bound >= 0))].sort((a, b) => a - b);
  if (bounds.length === 0) return [];
  const histogram = bounds.map((maxBps, index) => ({
    minBps: index === 0 ? 0 : bounds[index - 1],
    maxBps,
    count: 0,
  }));
  histogram.push({ minBps: bounds[bounds.length - 1], maxBps: null, count: 0 });

  for (const invoice of validInvoices(invoices)) {
    const yieldBps = Number(invoice.yieldBps);
    if (!Number.isFinite(yieldBps) || yieldBps < 0) continue;
    const index = bounds.findIndex((bound) => yieldBps < bound);
    histogram[index === -1 ? histogram.length - 1 : index].count += 1;
  }
  return histogram;
}

/**
 * Count non-terminal invoices by due month, grouping dates before today as
 * overdue. Date-only due dates use the same UTC-calendar-day rules as badges.
 */
export function maturityLadder(invoices, nowMs) {
  const today = utcDayMs(nowMs);
  const months = new Map();
  for (const invoice of validInvoices(invoices)) {
    if (CLOSED_STATUSES.has(normalizeStatus(invoice.status).toLowerCase())) continue;
    const dueDay = utcDayMs(invoice.dueDate);
    if (!Number.isFinite(dueDay)) continue;
    const month = Number.isFinite(today) && dueDay < today
      ? "overdue"
      : new Date(dueDay).toISOString().slice(0, 7);
    months.set(month, (months.get(month) || 0) + 1);
  }
  return [...months]
    .map(([month, count]) => ({ month, count }))
    .sort((a, b) => {
      if (a.month === "overdue") return -1;
      if (b.month === "overdue") return 1;
      return a.month.localeCompare(b.month);
    });
}

function amountMinor(value, currency) {
  if (value === null || value === undefined || value === "") return 0n;
  const decimals = Object.prototype.hasOwnProperty.call(DECIMALS, currency) ? DECIMALS[currency] : DEFAULT_DECIMALS;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return 0n;
  try {
    if (Object.prototype.hasOwnProperty.call(DECIMALS, currency)) return parse(text, currency);
    const [whole, fraction = ""] = text.split(".");
    const significantFraction = fraction.replace(/0+$/, "");
    if (significantFraction.length > decimals) return 0n;
    return BigInt(whole) * 10n ** BigInt(decimals) +
      BigInt(significantFraction.padEnd(decimals, "0") || "0");
  } catch {
    return 0n;
  }
}

/**
 * Sum listed face value exactly in each currency's minor units, split by
 * normalized invoice status. Known Stellar currencies use lib/money precision.
 */
export function capacityByCurrency(invoices) {
  const currencies = new Map();
  for (const invoice of validInvoices(invoices)) {
    const currency = String(invoice.currency || "USD").trim().toUpperCase();
    const normalizedStatus = normalizeStatus(invoice.status).toLowerCase();
    const status = CAPACITY_STATUSES.has(normalizedStatus) ? normalizedStatus : "unknown";
    let bucket = currencies.get(currency);
    if (!bucket) {
      bucket = { currency, total: 0n, byStatus: {} };
      currencies.set(currency, bucket);
    }
    const amount = amountMinor(invoice.amount, currency);
    bucket.total = add(bucket.total, amount);
    bucket.byStatus[status] = add(bucket.byStatus[status] || 0n, amount);
  }
  return [...currencies.values()];
}

/** Count active invoices by their existing invoice risk band. */
export function riskMix(invoices, nowMs) {
  const list = validInvoices(invoices).filter(
    (invoice) => !CLOSED_STATUSES.has(normalizeStatus(invoice.status).toLowerCase()),
  );
  const medians = computeListMedians(list);
  const counts = new Map([
    ["Low", 0],
    ["Moderate", 0],
    ["Elevated", 0],
    ["High", 0],
  ]);
  for (const invoice of list) {
    const { score } = scoreInvoice(invoice, nowMs, medians);
    const band = getRiskBand(score);
    if (band) counts.set(band, (counts.get(band) || 0) + 1);
  }
  return [...counts].map(([band, count]) => ({ band, count }));
}

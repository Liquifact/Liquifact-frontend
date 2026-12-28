// SME workspace aggregation (#1601).
// Pure and dependency-light so `node --test` can import it directly.
import { DECIMALS, add, parse, sub } from "./money.js";
import { deriveSmeActions } from "./smeActions.js";

const STATUS_CODES = Object.freeze({
  open: 0,
  funded: 1,
  settled: 2,
  withdrawn: 3,
  cancelled: 4,
  canceled: 4,
});

function normalizeStatus(status) {
  const value = String(status ?? "").trim().toLowerCase();
  return value || "unknown";
}

function isCancelled(status) {
  return status === "cancelled" || status === "canceled";
}

function lookup(source, id) {
  if (!source) return undefined;
  if (source instanceof Map) return source.get(id);
  return Object.prototype.hasOwnProperty.call(source, id) ? source[id] : undefined;
}

function safeMinor(value, currency) {
  if (value === undefined || value === null || value === "") return 0n;
  if (DECIMALS[currency] === undefined) return null;
  try {
    if (typeof value === "bigint") return parse(value, currency, { minor: true });
    return parse(value, currency);
  } catch {
    return null;
  }
}

function actionStateFor({ invoice, address, id, status, readiness }) {
  const entry =
    lookup(readiness, id) ??
    (invoice.contractId ? lookup(readiness, invoice.contractId) : undefined);
  const empty = { actions: null, actionReady: false, actionError: false };
  if (entry === undefined || entry === null) return empty;
  if (entry instanceof Error) return { ...empty, actionError: true };
  if (typeof entry !== "object") return empty;

  if (typeof entry.actionReady === "boolean") {
    return {
      actions: entry.actions ?? null,
      actionReady: entry.actionReady,
      actionError: Boolean(entry.actionError),
    };
  }

  if (
    entry.error !== undefined &&
    entry.escrow === undefined &&
    entry.readiness === undefined &&
    entry.snapshot === undefined
  ) {
    return { ...empty, actionError: true };
  }

  const snapshot = entry.snapshot && typeof entry.snapshot === "object" ? entry.snapshot : entry;
  const escrow = snapshot.escrow ?? {
    sme_address: invoice.smeAddress,
    status: STATUS_CODES[status] ?? 0,
  };
  const escrowReadiness = snapshot.readiness ?? snapshot;
  if (!escrowReadiness || typeof escrowReadiness !== "object") return empty;

  const actions = deriveSmeActions({
    escrow,
    readiness: escrowReadiness,
    connected: address,
    owed: snapshot.owed,
    shortfall: snapshot.shortfall,
  });
  return {
    actions,
    actionReady: Boolean(
      actions.withdraw.enabled || actions.settle.enabled || actions.repay?.enabled,
    ),
    actionError: false,
  };
}

/**
 * Build the connected SME's invoice workspace.
 *
 * Only invoices whose `smeAddress` exactly matches `address` are included.
 * Totals are accumulated per currency with lib/money.js BigInt minor units;
 * cancelled invoices are excluded from `outstanding` (the unfunded remainder)
 * while their raised amount still counts.
 *
 * @param {object} input
 * @param {Array<object>} [input.invoices] - invoices from `listInvoices()`
 * @param {string|null} [input.address] - connected wallet address
 * @param {Record<string, object|Error>|Map} [input.readiness] - per-invoice
 *   `readSmeEscrow` snapshots keyed by invoice id (a `Map` is also accepted)
 * @returns {{
 *   rows: Array<object>,
 *   groups: Record<string, Array<object>>,
 *   totals: Array<{ currency: string, raised: bigint, outstanding: bigint, count: number }>
 * }}
 */
export function buildSmeDashboard({ invoices, address, readiness } = {}) {
  const rows = [];
  const groups = {};
  const totals = new Map();
  const seen = new Set();

  if (typeof address !== "string" || address.length === 0) {
    return { rows, groups, totals: [] };
  }

  for (const invoice of Array.isArray(invoices) ? invoices : []) {
    const id = invoice?.id;
    if (!id || seen.has(id)) continue;
    if (invoice.smeAddress !== address) continue;
    seen.add(id);

    const currency = invoice.currency || "XLM";
    const status = normalizeStatus(invoice.status);
    const amount = safeMinor(invoice.amount, currency);
    const raised = safeMinor(invoice.fundedAmount, currency);
    const error = amount === null || raised === null;
    const cancelled = isCancelled(status);
    const outstanding = error ? null : cancelled ? 0n : sub(amount, raised, { clamp: true });
    const actionState = actionStateFor({ invoice, address, id, status, readiness });

    const row = {
      id,
      invoice,
      currency,
      status,
      amount,
      raised,
      outstanding,
      error,
      actions: actionState.actions,
      actionReady: actionState.actionReady,
      actionError: actionState.actionError,
    };
    rows.push(row);
    if (!groups[status]) groups[status] = [];
    groups[status].push(row);

    if (error) continue;
    const total = totals.get(currency) || { currency, raised: 0n, outstanding: 0n, count: 0 };
    total.raised = add(total.raised, raised);
    if (!cancelled) total.outstanding = add(total.outstanding, outstanding);
    total.count += 1;
    totals.set(currency, total);
  }

  return {
    rows,
    groups,
    totals: [...totals.values()].sort((a, b) =>
      a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0,
    ),
  };
}

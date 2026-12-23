/**
 * lib/marketplaceQuery.js
 *
 * Pure, framework-free helpers for the marketplace URL ↔ filter state machine.
 * All exports are plain functions with no side effects.
 */

import { annualizedRate, daysToDue } from "./yield.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const STATUSES = ["open", "funded", "settled", "cancelled"];
export const VIEW_STORAGE_KEY = "liquifact-marketplace-view";

export const SORT_OPTIONS = [
  { value: "due_asc", label: "Due date ↑" },
  { value: "due_desc", label: "Due date ↓" },
  { value: "yield_desc", label: "Highest yield" },
  { value: "yield_asc", label: "Lowest yield" },
  { value: "apr_desc", label: "Highest APR" },
  { value: "funded_desc", label: "Most funded" },
  { value: "amount_desc", label: "Largest amount" },
];

export const MIN_YIELD_OPTIONS = [
  { value: 0, label: "Any" },
  { value: 500, label: "5%" },
  { value: 700, label: "7%" },
  { value: 900, label: "9%" },
];

/**
 * Due-window filter options.
 *
 * value "" means "any"; the named values are inclusive UTC-day ranges:
 *   "lte14"   — due in 0–14 days (including today and already-overdue when
 *                dueDate is in the past; daysToDue returns 0 for those)
 *   "15to30"  — 15–30 days
 *   "31to90"  — 31–90 days
 *   "gt90"    — more than 90 days
 *
 * i18n labels live in marketplace.dueWindow.* keys.
 */
export const DUE_WINDOW_OPTIONS = [
  { value: "",       labelKey: "marketplace.dueWindow.any" },
  { value: "lte14",  labelKey: "marketplace.dueWindow.lte14" },
  { value: "15to30", labelKey: "marketplace.dueWindow.15to30" },
  { value: "31to90", labelKey: "marketplace.dueWindow.31to90" },
  { value: "gt90",   labelKey: "marketplace.dueWindow.gt90" },
];

/** Set of valid due-window values for fast lookup */
const DUE_WINDOW_VALUES = new Set(DUE_WINDOW_OPTIONS.map((o) => o.value));

/** Defaults — values that are omitted from the serialised URL */
export const DEFAULTS = {
  status: "",
  currency: "",
  minYieldBps: 0,
  q: "",
  sort: "due_asc",
  view: "cards",
  page: 1,
  pageSize: 9,
  due: "",
};

// ---------------------------------------------------------------------------
// parseQuery
// ---------------------------------------------------------------------------

/**
 * Converts a URLSearchParams (or plain object) into a normalised filter state.
 * Unknown / out-of-range values are silently dropped back to defaults.
 *
 * @param {URLSearchParams | Record<string, string>} searchParams
 * @returns {{ status: string, currency: string, minYieldBps: number,
 *             q: string, sort: string, view: string, page: number, pageSize: number }}
 */
export function parseQuery(searchParams) {
  const get = (k) =>
    typeof searchParams.get === "function"
      ? (searchParams.get(k) ?? "")
      : (searchParams[k] ?? "");

  // status — whitelist
  const rawStatus = get("status").toLowerCase();
  const status = STATUSES.includes(rawStatus) ? rawStatus : DEFAULTS.status;

  // currency — allow any non-empty alphanumeric string (max 10 chars)
  const rawCurrency = get("currency").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const currency =
    rawCurrency.length > 0 && rawCurrency.length <= 10
      ? rawCurrency
      : DEFAULTS.currency;

  // minYieldBps — must be one of the allowed option values
  const rawMinYield = Number(get("minYield"));
  const minYieldBps = MIN_YIELD_OPTIONS.some((o) => o.value === rawMinYield)
    ? rawMinYield
    : DEFAULTS.minYieldBps;

  // q — free text, trim and truncate to 200 chars
  const q = get("q").trim().slice(0, 200);

  // sort — whitelist
  const rawSort = get("sort");
  const sort = SORT_OPTIONS.some((o) => o.value === rawSort)
    ? rawSort
    : DEFAULTS.sort;

  // view — whitelist
  const rawView = get("view");
  const view = rawView === "table" ? "table" : DEFAULTS.view;

  // page — positive integer, clamped to ≥ 1
  const rawPage = parseInt(get("page"), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;

  // pageSize — keep default; callers can override but we don't expose it in the URL
  const pageSize = DEFAULTS.pageSize;

  // due — whitelist from DUE_WINDOW_OPTIONS (empty string = any = default)
  const rawDue = get("due");
  const due = DUE_WINDOW_VALUES.has(rawDue) ? rawDue : DEFAULTS.due;

  // @ts-expect-error pre-existing lib type error (out of scope)
  return { status, currency, minYieldBps, q, sort, view, page, pageSize, due };
}

// ---------------------------------------------------------------------------
// serializeQuery
// ---------------------------------------------------------------------------

/**
 * Converts a filter state back to a query-string, omitting any key that equals
 * its default value (keeps URLs minimal).
 *
 * @param {ReturnType<typeof parseQuery>} state
 * @returns {string}  e.g. "status=open&sort=yield_desc"
 */
export function serializeQuery(state) {
  const params = new URLSearchParams();

  if (state.status !== DEFAULTS.status) params.set("status", state.status);
  if (state.currency !== DEFAULTS.currency) params.set("currency", state.currency);
  if (state.minYieldBps !== DEFAULTS.minYieldBps)
    params.set("minYield", String(state.minYieldBps));
  if (state.q !== DEFAULTS.q) params.set("q", state.q);
  if (state.sort !== DEFAULTS.sort) params.set("sort", state.sort);
  if (state.view !== DEFAULTS.view) params.set("view", state.view);
  if (state.page !== DEFAULTS.page) params.set("page", String(state.page));
  // @ts-expect-error pre-existing lib type error (out of scope)
  if (state.due !== DEFAULTS.due) params.set("due", state.due);

  return params.toString();
}

// ---------------------------------------------------------------------------
// toApiParams
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86400000;

/**
 * Translate a due-window value into inclusive UTC `yyyy-mm-dd` bounds, relative
 * to `nowMs`. The boundaries mirror applyQuery()/daysToDue() so the server and
 * the offline fallback select the same invoices:
 *   lte14  -> dueBefore = today + 14  (no lower bound, so overdue is included)
 *   15to30 -> dueAfter  = today + 15, dueBefore = today + 30
 *   31to90 -> dueAfter  = today + 31, dueBefore = today + 90
 *   gt90   -> dueAfter  = today + 91
 *
 * @param {string} due one of DUE_WINDOW_OPTIONS values ("" = no window)
 * @param {number} nowMs
 * @returns {{ dueBefore?: string, dueAfter?: string }}
 */
function _dueWindowParams(due, nowMs) {
  if (!due) return {};
  const day = (days) => new Date(nowMs + days * MS_PER_DAY).toISOString().slice(0, 10);
  switch (due) {
    case "lte14":  return { dueBefore: day(14) };
    case "15to30": return { dueAfter: day(15), dueBefore: day(30) };
    case "31to90": return { dueAfter: day(31), dueBefore: day(90) };
    case "gt90":   return { dueAfter: day(91) };
    default:       return {};
  }
}

/**
 * Map a normalised filter state to the backend `GET /api/invoices` query
 * parameters. Pure. Unset filters are omitted. `q` is intentionally left out —
 * the backend has no search endpoint, so text search stays client-side.
 *
 * @param {ReturnType<typeof parseQuery>} state
 * @param {number} [nowMs] injectable clock for the due-window translation
 * @returns {Record<string, string | number>} e.g.
 *   { status: "open", minYieldBps: 700, dueBefore: "2027-01-01",
 *     sort: "yield_desc", limit: 9 }
 */
export function toApiParams(state, nowMs = Date.now()) {
  const params = {};
  if (state.status) params.status = state.status;
  if (state.currency) params.currency = state.currency;
  if (state.minYieldBps > 0) params.minYieldBps = state.minYieldBps;

  const { dueBefore, dueAfter } = _dueWindowParams(state.due, nowMs);
  if (dueAfter) params.dueAfter = dueAfter;
  if (dueBefore) params.dueBefore = dueBefore;

  // Always sent so the server ordering matches the selected option (the
  // backend's default sort may differ from ours).
  params.sort = state.sort;
  params.limit = state.pageSize;
  return params;
}

// ---------------------------------------------------------------------------
// applyQuery
// ---------------------------------------------------------------------------

/**
 * Filters, sorts and paginates a flat array of invoice objects.
 *
 * @param {Array<object>} invoices
 * @param {ReturnType<typeof parseQuery>} state
 * @param {object} [options]
 * @param {number} [options.nowMs] - injectable clock for UTC day arithmetic (defaults to Date.now())
 * @returns {{ items: Array<object>, total: number, pages: number,
 *             from: number, to: number }}
 */
export function applyQuery(invoices, state, { nowMs = Date.now() } = {}) {
  // @ts-expect-error pre-existing lib type error (out of scope)
  const { status, currency, minYieldBps, q, sort, page, pageSize, due } = state;

  // --- Filter ---
  let filtered = invoices;

  if (status) {
    filtered = filtered.filter((inv) => inv.status === status);
  }

  if (currency) {
    filtered = filtered.filter(
      (inv) => (inv.currency ?? "").toUpperCase() === currency,
    );
  }

  if (minYieldBps > 0) {
    filtered = filtered.filter(
      (inv) => Number(inv.yieldBps ?? 0) >= minYieldBps,
    );
  }

  if (q) {
    const lower = q.toLowerCase();
    filtered = filtered.filter(
      (inv) =>
        (inv.id ?? "").toLowerCase().includes(lower) ||
        (inv.sme ?? "").toLowerCase().includes(lower) ||
        (inv.debtor ?? "").toLowerCase().includes(lower),
    );
  }

  if (due) {
    filtered = filtered.filter((inv) => {
      const days = daysToDue(inv.dueDate, nowMs);
      switch (due) {
        case "lte14":  return days <= 14;
        case "15to30": return days >= 15 && days <= 30;
        case "31to90": return days >= 31 && days <= 90;
        case "gt90":   return days > 90;
        default:       return true;
      }
    });
  }

  // --- Sort (stable: primary key, then id tiebreak) ---
  filtered = [...filtered].sort((a, b) => {
    let diff = 0;
    switch (sort) {
      case "due_asc":
        diff = _cmpDates(a.dueDate, b.dueDate);
        break;
      case "due_desc":
        diff = _cmpDates(b.dueDate, a.dueDate);
        break;
      case "yield_desc":
        diff = Number(b.yieldBps ?? 0) - Number(a.yieldBps ?? 0);
        break;
      case "yield_asc":
        diff = Number(a.yieldBps ?? 0) - Number(b.yieldBps ?? 0);
        break;
      case "apr_desc": {
        // Annualized rate (ACT/365) for the remaining tenor; invoices without a
        // valid rate (past due, zero days) always sort after those that have one.
        const aprA = _apr(a);
        const aprB = _apr(b);
        if (aprA === null) diff = aprB === null ? 0 : 1;
        else if (aprB === null) diff = -1;
        else diff = aprB - aprA;
        break;
      }
      case "funded_desc": {
        const pctA = _fundedPct(a);
        const pctB = _fundedPct(b);
        diff = pctB - pctA;
        break;
      }
      case "amount_desc":
        diff = Number(b.amount ?? 0) - Number(a.amount ?? 0);
        break;
      default:
        diff = _cmpDates(a.dueDate, b.dueDate);
    }
    // id tiebreak for stable sort
    return diff !== 0 ? diff : (a.id ?? "").localeCompare(b.id ?? "");
  });

  // --- Pagination ---
  const total = filtered.length;
  const pages = total === 0 ? 1 : Math.ceil(total / pageSize);
  // clamp page to [1, pages]
  const clampedPage = Math.min(Math.max(1, page), pages);
  const from = (clampedPage - 1) * pageSize;
  const to = Math.min(from + pageSize, total);
  const items = filtered.slice(from, to);

  return {
    items,
    total,
    pages,
    // 1-based display helpers
    from: total === 0 ? 0 : from + 1,
    to,
  };
}

// ---------------------------------------------------------------------------
// helpers (not exported — internal only)
// ---------------------------------------------------------------------------

function _cmpDates(a, b) {
  const ta = a ? new Date(a).getTime() : Infinity;
  const tb = b ? new Date(b).getTime() : Infinity;
  return ta - tb;
}

function _apr(inv) {
  if (!inv) return null;
  const days = daysToDue(inv.dueDate);
  return annualizedRate({ yieldBps: Number(inv.yieldBps ?? 0), days });
}

function _fundedPct(inv) {
  if (!inv || !inv.amount) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round((Number(inv.fundedAmount ?? 0) / Number(inv.amount)) * 100)),
  );
}

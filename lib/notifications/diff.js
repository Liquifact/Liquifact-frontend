// Pure change detection for followed invoices.
// No DOM, no framework dependencies - safe to import in plain node:test.

// Thresholds (in percent funded) at which a "progress" event is emitted.
const THRESHOLDS = [25, 50, 75, 100];

// Computes the funded percentage of an invoice, clamped to 0-100.
export function fundedPercentOf(invoice) {
  if (!invoice || !invoice.amount) return 0;
  return Math.max(0, Math.min(100, Math.round((invoice.fundedAmount / invoice.amount) * 100)));
}

/**
 * Diff a previous snapshot against the current invoice list, limited to followed invoices.
 * Returns events with i18n-ready structure: kind, vars, and English fallback message.
 *
 * @param {Object} prevSnapshot - map of invoice id -> invoice (previous poll)
 * @param {Array} current - array of invoices from listInvoices()
 * @param {Array|Set} followedIds - ids the user follows
 * @returns {Array<{id, kind:"funded"|"settled"|"cancelled"|"removed"|"progress", vars:{from, to}, at, message?}>}
 *          where `kind` is for i18n rendering and `message` is the English fallback
 */
export function diffInvoices(prevSnapshot, current, followedIds) {
  const followed = new Set(followedIds);
  const currentById = new Map();
  for (const inv of current) currentById.set(inv.id, inv);

  const events = [];
  const at = new Date().toISOString();

  // Followed invoices still present: detect status and funding progress changes.
  for (const id of followed) {
    const prev = prevSnapshot && prevSnapshot[id];
    const curr = currentById.get(id);
    if (!prev || !curr) continue;

    const statusChanged = prev.status !== curr.status;
    let statusEvent = null;
    if (statusChanged) {
      if (curr.status === "funded") {
        statusEvent = {
          id,
          kind: "funded",
          vars: { from: prev.status, to: curr.status },
          at,
          message: `${id} is now ${curr.status}`,
        };
      } else if (curr.status === "settled") {
        statusEvent = {
          id,
          kind: "settled",
          vars: { from: prev.status, to: curr.status },
          at,
          message: `${id} is now ${curr.status}`,
        };
      } else if (curr.status === "cancelled") {
        statusEvent = {
          id,
          kind: "cancelled",
          vars: { from: prev.status, to: curr.status },
          at,
          message: `${id} cancelled`,
        };
      }
    }

    const prevPct = fundedPercentOf(prev);
    const currPct = fundedPercentOf(curr);
    const crossed = THRESHOLDS.filter((t) => prevPct < t && t <= currPct);

    if (statusEvent) {
      // A status transition subsumes the progress milestone for this poll.
      events.push(statusEvent);
    } else if (crossed.length > 0) {
      events.push({
        id,
        kind: "progress",
        vars: { from: prev.status, to: curr.status },
        at,
        message: `${id} funding update`,
      });
    }
  }

  // Followed invoices that disappeared from the list.
  for (const id of followed) {
    if (currentById.has(id)) continue;
    const prev = prevSnapshot && prevSnapshot[id];
    if (!prev) continue;
    events.push({
      id,
      kind: "removed",
      vars: { from: prev.status, to: "removed" },
      at,
      message: `${id} removed from marketplace`,
    });
  }

  return events;
}

/**
 * Format a timestamp into a relative time string using Intl.RelativeTimeFormat.
 * Supports a locale parameter for localized output.
 *
 * @param {string|number|Date} at - ISO timestamp or milliseconds
 * @param {string} [locale] - BCP 47 language tag (e.g. "en", "es")
 * @returns {string} Localized relative time string or empty string if invalid
 */
export function relativeTime(at, locale = "en") {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  
  const now = Date.now();
  const msElapsed = now - d.getTime();
  const secs = Math.floor(msElapsed / 1000);
  
  if (secs < 1) return "just now"; // "just now" is language-independent enough
  
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  
  if (secs < 60) return rtf.format(-secs, "second");
  const mins = Math.floor(secs / 60);
  if (mins < 60) return rtf.format(-mins, "minute");
  const hours = Math.floor(mins / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  return rtf.format(-days, "day");
}

import { parseQuery, applyQuery, serializeQuery } from "../marketplaceQuery.js";

/**
 * Find newly listed invoices that match each alert-enabled saved search.
 * @param {Iterable<string> | Record<string, unknown>} prevIds
 * @param {Array<object>} invoices
 * @param {Array<{id: string, name: string, query: string, alerts?: boolean}>} savedSearches
 * @param {number} [nowMs]
 * @returns {Array<{type: "search_match", searchId: string, searchName: string, invoiceIds: string[], href: string, at: string}>}
 */
export function matchNewListings(prevIds, invoices, savedSearches, nowMs = Date.now()) {
  const previous = prevIds instanceof Set || Array.isArray(prevIds)
    ? new Set(prevIds)
    : new Set(Object.keys(prevIds || {}));
  const current = Array.isArray(invoices) ? invoices : [];
  const alerts = [];

  for (const search of savedSearches || []) {
    if (!search || search.alerts !== true || !search.id || typeof search.query !== "string") continue;
    const filters = parseQuery(new URLSearchParams(search.query));
    const result = applyQuery(current, { ...filters, page: 1, pageSize: Math.max(1, current.length) }, { nowMs });
    const invoiceIds = result.items
      .filter((invoice) => invoice?.id && !previous.has(invoice.id))
      .map((invoice) => invoice.id);
    if (!invoiceIds.length) continue;

    const query = serializeQuery({ ...filters, page: 1 });
    alerts.push({
      type: "search_match",
      searchId: search.id,
      searchName: search.name,
      invoiceIds,
      href: query ? `/marketplace?${query}` : "/marketplace",
      at: new Date(nowMs).toISOString(),
    });
  }

  return alerts;
}

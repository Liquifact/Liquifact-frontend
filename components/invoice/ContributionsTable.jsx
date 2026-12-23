"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listContributions } from "@/lib/api";
import { formatAmount, shortAddress } from "@/lib/format";
import { useT } from "@/lib/i18n/I18nProvider";

const DEFAULT_LIMIT = 20;

function contributionKey(item) {
  if (item?.id != null) return String(item.id);
  const investor = item?.investor ?? item?.investorAddress ?? "";
  const ts = item?.createdAt ?? item?.timestamp ?? item?.fundedAt ?? "";
  return `${investor}:${item?.amount ?? ""}:${ts}`;
}

function mergeUnique(existing, incoming) {
  const seen = new Set(existing.map(contributionKey));
  const merged = [...existing];
  for (const item of incoming) {
    const key = contributionKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

function formatContributionTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

function investorOf(item) {
  return item?.investor ?? item?.investorAddress ?? "";
}

/**
 * Paginated table of off-chain contribution records for an API-funded invoice.
 * @param {object} props
 * @param {string} props.invoiceId - invoice identifier
 * @param {string} [props.currency] - invoice currency code
 * @param {string} [props.connectedAddress] - connected investor address to highlight
 * @param {number} [props.limit] - page size
 * @param {number} [props.refreshKey] - increment to reload from the first page
 * @param {boolean} [props.offline] - whether the page is currently offline
 * @param {function} [props.listContributionsFn] - injected loader (tests)
 */
export default function ContributionsTable({
  invoiceId,
  currency = "USDC",
  connectedAddress,
  limit = DEFAULT_LIMIT,
  refreshKey = 0,
  offline = false,
  listContributionsFn = listContributions,
}) {
  const t = useT();
  const [state, setState] = useState({
    status: "loading",
    rows: [],
    nextCursor: null,
    error: null,
    offline: false,
    loadingMore: false,
  });
  const requestIdRef = useRef(0);

  const load = useCallback(
    async ({ cursor = null, append = false } = {}) => {
      if (!invoiceId) return;
      const reqId = ++requestIdRef.current;
      setState((s) => ({
        ...s,
        status: append ? s.status : "loading",
        loadingMore: append,
        error: null,
      }));
      try {
        const res = await listContributionsFn(invoiceId, { limit, cursor: cursor ?? undefined });
        if (requestIdRef.current !== reqId) return;
        const incoming = Array.isArray(res?.data) ? res.data : [];
        const nextCursor = res?.nextCursor ?? null;
        const isOffline = Boolean(res?.offline);
        setState((s) => ({
          status: "ready",
          rows: append ? mergeUnique(s.rows, incoming) : mergeUnique([], incoming),
          nextCursor,
          error: null,
          offline: isOffline,
          loadingMore: false,
        }));
      } catch (err) {
        if (requestIdRef.current !== reqId) return;
        const browserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
        setState((s) => ({
          ...s,
          status: browserOffline ? "offline" : "error",
          error: err?.message || t("contributions.errorFallback"),
          offline: browserOffline || s.offline,
          loadingMore: false,
        }));
      }
    },
    [invoiceId, limit, listContributionsFn, t]
  );

  useEffect(() => {
    if (offline) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reflect offline prop
      setState((s) => ({
        ...s,
        status: s.rows.length > 0 ? "ready" : "offline",
        offline: true,
        loadingMore: false,
      }));
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch contributions on mount/refresh
    load({ cursor: null, append: false });
  }, [load, refreshKey, offline]);

  const isOffline = offline || state.offline || state.status === "offline";
  const hasRows = state.rows.length > 0;

  return (
    <div className="funders contributions" aria-busy={state.status === "loading" || state.loadingMore}>
      <div className="funders-head">
        <h3>{t("contributions.heading")}</h3>
      </div>

      {isOffline && (
        <div className="notice notice-warn" role="status" style={{ marginBottom: 12 }}>
          {t("contributions.offline")}
        </div>
      )}

      {state.status === "loading" && !hasRows && !isOffline && (
        <div className="table-wrap" aria-hidden="true">
          <div className="skeleton" style={{ minHeight: 140, borderRadius: 12 }} />
        </div>
      )}

      {state.status === "error" && (
        <div className="notice notice-err" role="alert" style={{ marginBottom: hasRows ? 12 : 0 }}>
          <p>{t("contributions.error", { message: state.error })}</p>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => load({ cursor: hasRows ? state.nextCursor : null, append: hasRows })}
          >
            {t("contributions.retry")}
          </button>
        </div>
      )}

      {state.status === "ready" && !hasRows && !isOffline && (
        <p className="muted">{t("contributions.empty")}</p>
      )}

      {hasRows && (
        <>
          <div className="table-wrap">
            <table className="table funders-table contributions-table">
              <caption>{t("contributions.caption")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("contributions.col.investor")}</th>
                  <th scope="col">{t("contributions.col.amount")}</th>
                  <th scope="col">{t("contributions.col.time")}</th>
                </tr>
              </thead>
              <tbody>
                {state.rows.map((row) => {
                  const investor = investorOf(row);
                  const isYou = Boolean(connectedAddress && investor && investor === connectedAddress);
                  const timestamp = row.createdAt ?? row.timestamp ?? row.fundedAt;
                  return (
                    <tr
                      key={contributionKey(row)}
                      className={isYou ? "contributions-row-you" : undefined}
                      data-you={isYou ? "true" : undefined}
                    >
                      <td>
                        <span className="mono">{investor ? shortAddress(investor, 6) : t("contributions.anonymous")}</span>
                        {isYou && (
                          <span className="badge badge-chain" style={{ marginLeft: 8 }}>
                            {t("contributions.you")}
                          </span>
                        )}
                      </td>
                      <td>{formatAmount(row.amount, currency)}</td>
                      <td>
                        {timestamp ? (
                          <time dateTime={String(timestamp)}>{formatContributionTime(timestamp)}</time>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {state.nextCursor && (
            <div className="pagination" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={state.loadingMore || isOffline}
                onClick={() => load({ cursor: state.nextCursor, append: true })}
              >
                {state.loadingMore ? t("contributions.loadingMore") : t("contributions.loadMore")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

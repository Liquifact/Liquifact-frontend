"use client";

import { useCallback, useEffect, useState } from "react";
import CopyButton from "@/components/CopyButton";
import { shortAddress } from "@/lib/format";
import { formatStroops } from "@/lib/stellar/amount";
import { loadFunders, summariseFunders, DEFAULT_PAGE_SIZE } from "@/lib/escrow/funders";
import { NETWORK, EXPLORER_URL } from "@/lib/config";
import en from "@/lib/i18n/dictionaries/en";

const t = (key, vars = {}) => {
  const value = en[key];
  if (!value) return key;
  return String(value).replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? _);
};

function accountExplorerUrl(address) {
  return `${EXPLORER_URL.replace(/\/contract\/.*$/, "")}/account/${address}`;
}

/**
 * Paginated table of on-chain funding records for one escrow.
 * @param {object} props
 * @param {string} [props.contractId] - escrow contract id
 * @param {string} [props.currency] - invoice asset code for amount display
 * @param {string} [props.connectedAddress] - connected wallet, tagged "You"
 * @param {number} [props.pageSize]
 * @param {function} [props.loadFundersFn] - injected loader (tests)
 */
export default function FundersTable({ contractId, currency = "XLM", connectedAddress, pageSize = DEFAULT_PAGE_SIZE, loadFundersFn = loadFunders }) {
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ status: "loading", data: null, error: null });

  const load = useCallback(
    async (targetPage) => {
      setState((s) => ({ ...s, status: "loading", error: null }));
      try {
        const data = await loadFundersFn({ contractId, page: targetPage, pageSize });
        setState({ status: "ready", data, error: null });
        setPage(data.page);
      } catch (err) {
        setState((s) => ({ ...s, status: "error", error: err?.message || "Failed to load funders" }));
      }
    },
    [contractId, pageSize, loadFundersFn]
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!alive) return;
      await load(1);
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  const data = state.data;
  const summary = data ? summariseFunders(data.records) : null;
  const pageCount = data?.pageCount ?? 1;

  return (
    <div className="funders" aria-busy={state.status === "loading"}>
      <div className="funders-head">
        <h3>{t("funders.heading")}</h3>
        {summary && summary.rows.length > 0 && (
          <span className={`badge concentration-${summary.concentration}`} role="status">
            {t(`funders.concentration.${summary.concentration}`)} · top {summary.topShare}%
          </span>
        )}
      </div>

      {state.status === "loading" && !data && (
        <div className="table-wrap" aria-hidden="true">
          <div className="skeleton" style={{ minHeight: 140, borderRadius: 12 }} />
        </div>
      )}

      {state.status === "error" && (
        <div className="notice notice-err" role="alert">
          <p>{t("funders.errorLoad", { error: state.error })}</p>
          <button type="button" className="btn btn-ghost" onClick={() => load(page)}>
            {t("funders.retry")}
          </button>
        </div>
      )}

      {state.status === "ready" && data && data.records.length === 0 && (
        <p className="muted">{t("funders.noFunders")}</p>
      )}

      {data && data.records.length > 0 && summary && (
        <>
          <div className="table-wrap">
            <table className="table funders-table">
              <caption>
                {t("funders.caption", { page, pageCount })}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("funders.investor")}</th>
                  <th scope="col">{t("funders.amount")}</th>
                  <th scope="col">{t("funders.share")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((row) => {
                  const isYou = connectedAddress && row.address === connectedAddress;
                  return (
                    <tr key={row.address}>
                      <td>
                        <span className="mono">{shortAddress(row.address, 6)}</span>
                        {isYou && (
                          <span className="badge badge-chain" style={{ marginLeft: 8 }}>
                            {t("funders.you")}
                          </span>
                        )}
                        <span className="funders-actions">
                          <CopyButton value={row.address} label={t("funders.copy")} />
                          <a className="funders-explorer" href={accountExplorerUrl(row.address)} target="_blank" rel="noreferrer" aria-label={t("funders.explorer", { address: shortAddress(row.address, 6), network: NETWORK })}>
                            Explorer ↗
                          </a>
                        </span>
                      </td>
                      <td>{formatStroops(row.amount, currency)}</td>
                      <td>{row.sharePct.toFixed(2)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <nav className="pagination" aria-label={t("funders.paginationAria")}>
            <button type="button" className="btn btn-ghost" disabled={page <= 1 || state.status === "loading"} onClick={() => load(page - 1)}>
              {t("funders.prev")}
            </button>
            <span className="muted" aria-live="polite">
              {t("funders.pageText", { page, pageCount })}
            </span>
            <button type="button" className="btn btn-ghost" disabled={page >= pageCount || state.status === "loading"} onClick={() => load(page + 1)}>
              {t("funders.next")}
            </button>
          </nav>
        </>
      )}
    </div>
  );
}
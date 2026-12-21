"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { listInvoices } from "@/lib/api";
import { escrowFor } from "@/lib/escrow/registry";
import { format as formatMinor } from "@/lib/money";
import { buildPortfolio } from "@/lib/portfolio";
import { availableYears, buildStatement, exportStatementCsv } from "@/lib/statement";
import { getWalletAddress } from "@/lib/stellar/freighter";
import { readContributionFor, readIsRefundedFor } from "@/lib/stellar/rpc";
import { getDefaultStore } from "@/lib/stellar/txStore";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";

async function readPosition(invoice, address, { resolveEscrow, readContribution, readRefunded }) {
  const escrow = resolveEscrow(invoice);
  if (!escrow?.contractId) return { contribution: null, refunded: false };
  try {
    const contribution = await readContribution(escrow.contractId, address);
    let refunded = false;
    if (invoice.status === "cancelled" && contribution > 0n) {
      refunded = await readRefunded(escrow.contractId, address);
    }
    return { contribution, refunded };
  } catch (error) {
    return { contribution: error instanceof Error ? error : new Error(String(error)), refunded: false };
  }
}

export default function Statement({
  getAddress = getWalletAddress,
  loadInvoices = listInvoices,
  resolveEscrow = escrowFor,
  readContribution = readContributionFor,
  readRefunded = readIsRefundedFor,
  loadTxs = () => getDefaultStore().list(),
  initialYear = new Date().getUTCFullYear(),
}) {
  const t = useT();
  const locale = useLocale();
  const [year, setYear] = useState(initialYear);
  const [txs, setTxs] = useState([]);
  const [state, setState] = useState({
    loading: true,
    error: false,
    invoices: [],
    contributions: {},
    refunded: {},
  });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const localTxs = Array.isArray(loadTxs()) ? loadTxs() : [];
        const [address, res] = await Promise.all([
          Promise.resolve(getAddress()).catch(() => null),
          loadInvoices(),
        ]);
        const invoices = Array.isArray(res?.data) ? res.data : [];

        const contributions = {};
        const refunded = {};
        if (address) {
          const positions = await Promise.all(
            invoices.map((inv) => readPosition(inv, address, { resolveEscrow, readContribution, readRefunded }))
          );
          invoices.forEach((inv, i) => {
            if (!inv?.id) return;
            contributions[inv.id] = positions[i].contribution;
            refunded[inv.id] = positions[i].refunded;
          });
        }

        if (!active) return;
        setTxs(localTxs);
        setState({ loading: false, error: false, invoices, contributions, refunded });
      } catch {
        if (active) {
          setState({ loading: false, error: true, invoices: [], contributions: {}, refunded: {} });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [getAddress, loadInvoices, resolveEscrow, readContribution, readRefunded, loadTxs, reloadKey]);

  const handleRetry = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: false }));
    setReloadKey((k) => k + 1);
  }, []);

  const portfolio = useMemo(
    () => buildPortfolio({ invoices: state.invoices, contributions: state.contributions, refunded: state.refunded }),
    [state.invoices, state.contributions, state.refunded]
  );

  const years = useMemo(
    () => availableYears({ txs, positions: portfolio.rows, invoices: state.invoices, currentYear: initialYear }),
    [txs, portfolio.rows, state.invoices, initialYear]
  );

  const statement = useMemo(
    () => buildStatement({ year, txs, positions: portfolio.rows, invoices: state.invoices }),
    [year, txs, portfolio.rows, state.invoices]
  );

  const money = (minor, currency) => formatMinor(minor, currency, { locale });

  const handleDownloadCsv = () => {
    exportStatementCsv(statement);
  };

  const handlePrint = () => {
    if (typeof window !== "undefined" && typeof window.print === "function") {
      window.print();
    }
  };

  let body;
  if (state.loading) {
    body = (
      <div aria-busy="true" role="status" aria-live="polite">
        <span className="sr-only">{t("statement.loading")}</span>
        <div className="skeleton" style={{ minHeight: 180 }} />
      </div>
    );
  } else if (state.error) {
    body = (
      <div className="notice notice-err" role="alert">
        <p style={{ margin: "0 0 10px" }}>{t("statement.error")}</p>
        <button type="button" className="btn btn-secondary" onClick={handleRetry}>
          {t("statement.retry")}
        </button>
      </div>
    );
  } else if (statement.events.length === 0) {
    body = (
      <div className="card empty-state" style={{ padding: 32, textAlign: "center" }}>
        <h2>{t("statement.empty.title", { year })}</h2>
        <p className="muted">{t("statement.empty.body")}</p>
      </div>
    );
  } else {
    body = (
      <>
        {statement.totals.length > 0 && (
          <ul className="statement-summary-grid" aria-label={t("statement.summary.label")}>
            {statement.totals.map((total) => (
              <li key={total.currency} className="card">
                <div style={{ fontWeight: 700, fontSize: "1.05rem", marginBottom: 8 }}>{total.currency}</div>
                <div className="statement-summary-row">
                  <span className="muted">{t("statement.summary.funding")}</span>
                  <span className="mono">{money(total.funding, total.currency)}</span>
                </div>
                <div className="statement-summary-row">
                  <span className="muted">{t("statement.summary.unfund")}</span>
                  <span className="mono">{money(total.unfund, total.currency)}</span>
                </div>
                <div className="statement-summary-row">
                  <span className="muted">{t("statement.summary.refund")}</span>
                  <span className="mono">{money(total.refund, total.currency)}</span>
                </div>
                <div className="statement-summary-row">
                  <span className="muted">{t("statement.summary.claim")}</span>
                  <span className="mono">{money(total.claim, total.currency)}</span>
                </div>
                <div className="statement-summary-row statement-summary-net">
                  <span>{t("statement.summary.net")}</span>
                  <span className="mono">{money(total.net, total.currency)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">{t("statement.table.caption", { year })}</caption>
            <thead>
              <tr>
                <th scope="col">{t("statement.table.date")}</th>
                <th scope="col">{t("statement.table.type")}</th>
                <th scope="col">{t("statement.table.invoice")}</th>
                <th scope="col">{t("statement.table.sme")}</th>
                <th scope="col">{t("statement.table.amount")}</th>
                <th scope="col">{t("statement.table.source")}</th>
                <th scope="col">{t("statement.table.hash")}</th>
              </tr>
            </thead>
            <tbody>
              {statement.events.map((ev, idx) => (
                <tr key={`${ev.timestamp}-${ev.type}-${ev.invoiceId}-${ev.hash}-${idx}`}>
                  <td className="mono">{ev.timestamp.slice(0, 19).replace("T", " ")}Z</td>
                  <td>{t(`statement.type.${ev.type}`)}</td>
                  <td className="mono">
                    {ev.invoiceId ? (
                      <Link href={`/marketplace/${encodeURIComponent(ev.invoiceId)}`}>{ev.invoiceId}</Link>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{ev.sme || "—"}</td>
                  <td className="mono">{money(ev.amount, ev.currency)}</td>
                  <td>{t(`statement.source.${ev.source}`)}</td>
                  <td className="mono">
                    {ev.hash ? `${ev.hash.slice(0, 8)}…${ev.hash.slice(-6)}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  return (
    <section className="section statement-print">
      <div className="container">
        <p className="no-print" style={{ marginBottom: 12 }}>
          <Link href="/portfolio">{t("statement.backToPortfolio")}</Link>
        </p>

        <div className="page-head">
          <div>
            <p className="eyebrow">{t("statement.eyebrow")}</p>
            <h1>{t("statement.heading", { year })}</h1>
            <p className="lead">{t("statement.lead")}</p>
          </div>
          <div className="statement-controls no-print">
            <div className="statement-year-field">
              <label htmlFor="statement-year">{t("statement.yearLabel")}</label>
              <select
                id="statement-year"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="statement-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleDownloadCsv}
                disabled={state.loading || statement.events.length === 0}
              >
                {t("statement.downloadCsv")}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handlePrint}
                disabled={state.loading}
              >
                {t("statement.print")}
              </button>
            </div>
          </div>
        </div>

        <div className="notice" role="note" style={{ marginBottom: 20 }}>
          {t("statement.notice")}
        </div>

        {body}
      </div>
    </section>
  );
}

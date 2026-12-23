"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { listInvoices } from "@/lib/api";
import { escrowFor } from "@/lib/escrow/registry";
import { format as formatMinor } from "@/lib/money";
import { buildSmeDashboard } from "@/lib/smeDashboard";
import { getWalletAddress } from "@/lib/stellar/freighter";
import { readSmeEscrow } from "@/lib/stellar/soroban";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import StatusBadge from "@/components/StatusBadge";
import FundingProgress from "@/components/FundingProgress";
import DueStatusBadge from "@/components/invoice/DueStatusBadge";
import SmeActionsCard from "@/components/sme/SmeActionsCard";

const EMPTY_STATE = Object.freeze({
  loading: false,
  error: false,
  offline: false,
  invoices: [],
  readiness: {},
  escrowIds: {},
});

export default function SmeDashboard({
  getAddress = getWalletAddress,
  loadInvoices = listInvoices,
  resolveEscrow = escrowFor,
  readEscrow = readSmeEscrow,
}) {
  const t = useT();
  const locale = useLocale();
  const [address, setAddress] = useState(undefined);
  const [state, setState] = useState(EMPTY_STATE);
  const [reloadKey, setReloadKey] = useState(0);
  const [expandedId, setExpandedId] = useState(null);

  const connect = useCallback(() => {
    setAddress(undefined);
    Promise.resolve(getAddress())
      .then((next) => setAddress(next || null))
      .catch(() => setAddress(null));
  }, [getAddress]);

  useEffect(() => {
    connect();
  }, [connect]);

  useEffect(() => {
    if (!address) return undefined;
    let active = true;
    setState((current) => ({ ...current, loading: true, error: false }));

    (async () => {
      try {
        const result = await loadInvoices();
        const invoices = Array.isArray(result?.data) ? result.data : [];
        const offline = Boolean(result?.offline || result?.stale);
        const issuerRows = buildSmeDashboard({ invoices, address }).rows;
        const readiness = {};
        const escrowIds = {};

        await Promise.all(
          issuerRows.map(async (row) => {
            const invoice = row.invoice;
            if (!invoice?.onChain) return;
            const resolved = resolveEscrow(invoice);
            if (!resolved?.contractId) return;
            escrowIds[row.id] = resolved.contractId;
            try {
              readiness[row.id] = await readEscrow({
                contractId: resolved.contractId,
                source: address,
              });
            } catch (error) {
              readiness[row.id] = error instanceof Error ? error : new Error(String(error));
            }
          }),
        );

        if (!active) return;
        setState({ loading: false, error: false, offline, invoices, readiness, escrowIds });
      } catch {
        if (active) {
          setState({ ...EMPTY_STATE, error: true });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [address, loadInvoices, resolveEscrow, readEscrow, reloadKey]);

  const dashboard = useMemo(
    () => buildSmeDashboard({ invoices: state.invoices, address, readiness: state.readiness }),
    [state.invoices, address, state.readiness],
  );

  const money = (minor, currency) => formatMinor(minor, currency, { locale });
  const statusLabel = (status) => {
    const key = `invoice.status.${status}`;
    const translated = t(key);
    return translated === key ? status : translated;
  };

  let body;
  if (address === undefined || (address && state.loading)) {
    body = (
      <div aria-busy="true" role="status" aria-live="polite">
        <span className="sr-only">{t("sme.loading")}</span>
        <div className="skeleton" style={{ minHeight: 160 }} />
      </div>
    );
  } else if (address === null) {
    body = (
      <div className="card empty-state" style={{ padding: 32, textAlign: "center" }}>
        <h2>{t("sme.notConnected.title")}</h2>
        <p className="muted" style={{ marginBottom: 20 }}>{t("sme.notConnected.body")}</p>
        <button type="button" className="btn btn-primary" onClick={connect}>
          {t("sme.notConnected.cta")}
        </button>
      </div>
    );
  } else if (state.error) {
    body = (
      <div className="notice notice-err" role="alert">
        <p style={{ margin: "0 0 10px" }}>{t("sme.error")}</p>
        <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((key) => key + 1)}>
          {t("sme.retry")}
        </button>
      </div>
    );
  } else if (dashboard.rows.length === 0) {
    body = (
      <div className="card empty-state" style={{ padding: 32, textAlign: "center" }}>
        <h2>{t("sme.empty.title")}</h2>
        <p className="muted" style={{ marginBottom: 20 }}>{t("sme.empty.body")}</p>
        <Link href="/submit" className="btn btn-primary">
          {t("sme.empty.cta")}
        </Link>
      </div>
    );
  } else {
    body = (
      <>
        {state.offline && (
          <div className="banner banner-warn" role="status">
            {t("sme.offline")}
          </div>
        )}

        {dashboard.totals.length > 0 && (
          <ul
            className="grid grid-3"
            aria-label={t("sme.totals.label")}
            style={{ listStyle: "none", padding: 0, marginBottom: 20 }}
          >
            {dashboard.totals.map((total) => (
              <li key={total.currency} className="card">
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  {t("sme.totals.raised", { currency: total.currency })}
                </div>
                <div style={{ fontWeight: 700, fontSize: "1.2rem" }}>
                  {money(total.raised, total.currency)}
                </div>
                <div className="muted" style={{ fontSize: "0.85rem" }}>
                  {t("sme.totals.outstanding", { amount: money(total.outstanding, total.currency) })}
                </div>
              </li>
            ))}
          </ul>
        )}

        <ul
          className="sme-status-groups"
          aria-label={t("sme.groups.label")}
          style={{ display: "flex", flexWrap: "wrap", gap: 8, listStyle: "none", padding: 0, marginBottom: 16 }}
        >
          {Object.entries(dashboard.groups).map(([status, groupRows]) => (
            <li key={status} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <StatusBadge status={status} label={statusLabel(status)} />
              <span className="pill" aria-label={t("sme.groups.count", { status: statusLabel(status), count: groupRows.length })}>
                {groupRows.length}
              </span>
            </li>
          ))}
        </ul>

        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">{t("sme.table.caption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("sme.table.invoice")}</th>
                <th scope="col">{t("sme.table.status")}</th>
                <th scope="col">{t("sme.table.progress")}</th>
                <th scope="col">{t("sme.table.due")}</th>
                <th scope="col">{t("sme.table.readiness")}</th>
                <th scope="col"><span className="sr-only">{t("sme.table.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {dashboard.rows.map((row) => {
                const invoice = row.invoice;
                const escrowId = state.escrowIds[row.id];
                const expanded = expandedId === row.id && Boolean(escrowId);
                const detailsId = `sme-actions-${row.id}`;
                let readinessText;
                let readinessTone;
                if (!invoice.onChain) {
                  readinessText = "—";
                  readinessTone = null;
                } else if (!escrowId) {
                  readinessText = t("sme.escrowMissing");
                  readinessTone = "unknown";
                } else if (row.actionReady) {
                  readinessText = t("sme.actionReady");
                  readinessTone = "funded";
                } else if (row.actionError) {
                  readinessText = t("sme.actionError");
                  readinessTone = "unknown";
                } else {
                  readinessText = t("sme.actionPending");
                  readinessTone = "unknown";
                }

                return (
                  <Fragment key={row.id}>
                    <tr>
                      <th scope="row">
                        <Link
                          href={`/marketplace/${encodeURIComponent(row.id)}`}
                          className="mono"
                        >
                          {row.id}
                        </Link>
                        {invoice.sme && (
                          <div className="muted" style={{ fontSize: "0.85rem", fontWeight: 400 }}>
                            {invoice.sme}
                          </div>
                        )}
                      </th>
                      <td>
                        <StatusBadge status={row.status} label={statusLabel(row.status)} />
                      </td>
                      <td style={{ minWidth: 180 }}>
                        <FundingProgress
                          funded={invoice.fundedAmount}
                          target={invoice.amount}
                          currency={row.currency}
                          size="sm"
                          showLabel
                        />
                      </td>
                      <td>
                        <DueStatusBadge invoice={invoice} />
                      </td>
                      <td>
                        {readinessTone ? (
                          <span
                            className={`badge badge-${readinessTone}`}
                            data-action-ready={row.actionReady ? "true" : "false"}
                          >
                            <span className="badge-icon" aria-hidden="true">
                              {row.actionReady ? "●" : "○"}
                            </span>
                            {readinessText}
                          </span>
                        ) : (
                          <span className="muted">{readinessText}</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <Link
                            href={`/marketplace/${encodeURIComponent(row.id)}`}
                            aria-label={t("sme.viewInvoiceAria", { id: row.id })}
                          >
                            {t("sme.viewInvoice")}
                          </Link>
                          {invoice.onChain && escrowId && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              aria-expanded={expanded}
                              aria-controls={detailsId}
                              onClick={() => setExpandedId(expanded ? null : row.id)}
                            >
                              {expanded ? t("sme.hideActions") : t("sme.manageActions")}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr id={detailsId}>
                        <td colSpan={6}>
                          <SmeActionsCard
                            contractId={escrowId}
                            currency={row.currency}
                            onRefresh={() => setReloadKey((key) => key + 1)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  return (
    <section className="section">
      <div className="container">
        <div className="page-head">
          <div>
            <p className="eyebrow">{t("sme.eyebrow")}</p>
            <h1>{t("sme.heading")}</h1>
            <p className="lead">{t("sme.lead")}</p>
          </div>
          {dashboard.rows.length > 0 && (
            <span className="pill" aria-live="polite">
              {t("sme.count", { count: dashboard.rows.length })}
            </span>
          )}
        </div>
        {body}
      </div>
    </section>
  );
}

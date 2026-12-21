"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getInvoice } from "@/lib/api";
import { NETWORK } from "@/lib/config";
import { formatDate, shortAddress } from "@/lib/format";
import { buildReceipt } from "@/lib/receipt";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { getWalletAddress } from "@/lib/stellar/freighter";
import { getDefaultStore } from "@/lib/stellar/txStore";

export default function Receipt({ invoiceId, txHash }) {
  const t = useT();
  const locale = useLocale();
  const [state, setState] = useState({ loading: true, receipt: null });

  useEffect(() => {
    let alive = true;

    async function load() {
      if (!txHash) {
        if (alive) setState({ loading: false, receipt: null });
        return;
      }

      const store = getDefaultStore();
      const tx = store.get(txHash);
      if (!tx || tx.invoiceId !== invoiceId || tx.status !== "SUCCESS") {
        if (alive) setState({ loading: false, receipt: null });
        return;
      }

      const [invRes, wallet] = await Promise.all([
        getInvoice(invoiceId).catch(() => ({ data: null })),
        getWalletAddress().catch(() => null),
      ]);

      if (!alive) return;

      const receipt = buildReceipt({
        tx,
        invoice: invRes?.data || null,
        investor: wallet,
        network: NETWORK,
        locale,
      });

      setState({ loading: false, receipt });
    }

    load();
    return () => {
      alive = false;
    };
  }, [invoiceId, txHash, locale]);

  if (state.loading) {
    return (
      <section className="section">
        <div className="container">
          <div className="skeleton" style={{ minHeight: 320 }} />
        </div>
      </section>
    );
  }

  const { receipt } = state;

  if (!receipt) {
    return (
      <section className="section">
        <div className="container center">
          <h1 style={{ fontSize: "2rem" }}>{t("receipt.notFoundTitle")}</h1>
          <p className="lead">
            {t("receipt.notFoundBody")}
          </p>
          <div className="receipt-actions no-print" style={{ justifyContent: "center", marginTop: 20 }}>
            <Link href={`/marketplace/${encodeURIComponent(invoiceId)}`} className="btn btn-primary">
              {t("receipt.backToInvoice")}
            </Link>
            <Link href="/marketplace" className="btn btn-ghost">
              {t("receipt.marketplace")}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="section receipt-page">
      <div className="container" style={{ maxWidth: 760 }}>
        <div className="receipt-actions no-print" style={{ marginBottom: 18 }}>
          <Link href={`/marketplace/${encodeURIComponent(receipt.invoiceId)}`} className="muted">
            {t("receipt.backToInvoiceId", { id: receipt.invoiceId })}
          </Link>
          <button type="button" className="btn btn-primary focus-ring" onClick={() => window.print()}>
            {t("receipt.print")}
          </button>
        </div>

        <article className="card receipt-card" aria-label={t("receipt.cardAria")}>
          <header className="receipt-header">
            <div>
              <div className="invoice-id">{t("receipt.kicker")}</div>
              <h1 style={{ fontSize: "1.6rem", margin: "4px 0" }}>{receipt.sme || receipt.invoiceId}</h1>
              {receipt.debtor && <div className="muted">{t("receipt.debtor", { name: receipt.debtor })}</div>}
            </div>
            <div style={{ textAlign: "right" }}>
              <span className="badge">{receipt.network}</span>
              <div className="muted" style={{ fontSize: "0.85rem", marginTop: 6 }}>
                {t("receipt.issued", { date: formatDate(receipt.issuedAt, locale) })}
              </div>
            </div>
          </header>

          <div className="receipt-section">
            <h2>{t("receipt.contribution")}</h2>
            <div className="kv" style={{ marginTop: 10 }}>
              <div>
                <span className="k">{t("receipt.amountFunded")}</span>
                <strong>{receipt.amountFormatted || receipt.label || t("receipt.confirmed")}</strong>
              </div>
              <div>
                <span className="k">{t("receipt.status")}</span>
                {t("receipt.confirmed")}
              </div>
              <div>
                <span className="k">{t("receipt.network")}</span>
                <span className="mono">{receipt.network}</span>
              </div>
              <div>
                <span className="k">{t("receipt.confirmedAt")}</span>
                {formatDate(receipt.confirmedAt, locale)}
              </div>
              {receipt.investor && (
                <div style={{ gridColumn: "1 / -1" }}>
                  <span className="k">{t("receipt.investorWallet")}</span>
                  <span className="mono" title={receipt.investor}>
                    {shortAddress(receipt.investor, 10)}
                  </span>
                </div>
              )}
              <div style={{ gridColumn: "1 / -1" }}>
                <span className="k">{t("receipt.txHash")}</span>
                <div className="mono" style={{ wordBreak: "break-all", fontSize: "0.88rem" }}>
                  {receipt.hash}
                </div>
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <span className="k">{t("receipt.explorer")}</span>
                <a
                  href={receipt.explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="focus-ring"
                  style={{ wordBreak: "break-all" }}
                >
                  {receipt.explorerUrl}
                </a>
              </div>
            </div>
          </div>

          <div className="receipt-section">
            <h2>{t("receipt.invoiceTerms")}</h2>
            <div className="kv" style={{ marginTop: 10 }}>
              <div>
                <span className="k">{t("receipt.invoiceId")}</span>
                <span className="mono">{receipt.invoiceId}</span>
              </div>
              <div>
                <span className="k">{t("receipt.faceValue")}</span>
                {receipt.faceValue}
              </div>
              <div>
                <span className="k">{t("receipt.yield")}</span>
                {receipt.yieldPercent}
              </div>
              <div>
                <span className="k">{t("receipt.dueDate")}</span>
                {receipt.dueDateFormatted}
              </div>
            </div>
          </div>

          <footer className="receipt-footer muted">
            <span>{t("receipt.reference", { filename: receipt.filename })}</span>
            <span>{t("receipt.verified")}</span>
          </footer>
        </article>
      </div>
    </section>
  );
}

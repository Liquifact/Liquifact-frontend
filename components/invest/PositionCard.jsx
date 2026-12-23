"use client";

/**
 * PositionCard — the connected investor's on-chain position on this invoice.
 *
 * Mount it inside the right-hand funding card in InvoiceDetail.jsx, above the
 * ExitPanel, for on-chain invoices with a connected wallet. Renders nothing
 * while loading, on read errors, and for zero contributions.
 *
 * Props:
 *   contractId  string  - escrow contract id (C...)
 *   investor    string  - connected wallet's full G-address
 *   currency    string  - funding token currency (defaults to USDC)
 *   refreshKey  number  - bump to re-read the position (e.g. after fund/unfund)
 */
import { useEffect, useId, useState } from "react";
import { loadPosition } from "../../lib/escrow/position.js";
import { useLocale, useT } from "../../lib/i18n/I18nProvider.jsx";
import { bpsToPercent, formatDate } from "../../lib/format.js";
import * as money from "../../lib/money.js";
import { stroopsToDisplay } from "../../lib/stellar/amount.js";
import { expectedPayout } from "../../lib/yield.js";

const MAX_FRACTION_DIGITS = 7;

export default function PositionCard({ contractId, investor, currency = "USDC", refreshKey = 0 }) {
  const t = useT();
  const locale = useLocale();
  const titleId = useId();
  const [state, setState] = useState({ status: "idle", position: null });

  useEffect(() => {
    if (!contractId || !investor) return undefined;
    let alive = true;
    loadPosition({ contractId, investor })
      .then((position) => {
        if (alive) setState({ status: "ready", position });
      })
      .catch(() => {
        if (alive) setState({ status: "error", position: null });
      });
    return () => {
      alive = false;
    };
  }, [contractId, investor, refreshKey]);

  if (!contractId || !investor) return null;
  if (state.status !== "ready" || !state.position) return null;

  const position = state.position;
  if (!position.contribution || position.contribution <= 0n) return null;

  const fmt = (minor) => money.format(minor, currency, { locale, maxFractionDigits: MAX_FRACTION_DIGITS });

  let payout = null;
  try {
    payout = expectedPayout({
      amount: stroopsToDisplay(position.contribution),
      yieldBps: position.yieldBps,
      currency,
    });
  } catch {
    payout = null;
  }

  const claimDate =
    position.claimNotBefore > 0
      ? formatDate(new Date(position.claimNotBefore * 1000).toISOString(), locale)
      : null;

  return (
    <section className="position-card" aria-labelledby={titleId}>
      <h3 id={titleId} className="position-card-heading">
        {t("position.heading")}
      </h3>
      <div className="kv position-card-grid">
        <div>
          <span className="k">{t("position.contribution")}</span>
          {fmt(position.contribution)}
        </div>
        <div>
          <span className="k">{t("position.share")}</span>
          {bpsToPercent(position.shareBps, locale)}
        </div>
        <div>
          <span className="k">{t("position.yield")}</span>
          {bpsToPercent(position.yieldBps, locale)}
        </div>
        <div>
          <span className="k">{t("position.payout")}</span>
          {payout === null ? "—" : fmt(payout)}
        </div>
        <div>
          <span className="k">{t("position.claimFrom")}</span>
          {claimDate ?? t("position.claimUnlocked")}
        </div>
      </div>
    </section>
  );
}

/**
 * YieldCalculator — live payout / annualized-rate projection for an invoice.
 *
 * Mounted in app/marketplace/[id]/InvoiceDetail.jsx. The amount is prefilled
 * from the fund form and stays in sync with it; edits here are local and never
 * touch the funding form itself.
 *
 * Props:
 *   amount       string  - current fund-form amount ("" when empty)
 *   yieldBps     number  - invoice base yield in basis points
 *   tierYieldBps number  - optional: chosen tier's yield bps (overrides yieldBps for projection)
 *   dueDate      string  - invoice due date (ISO date)
 *   currency     string  - invoice currency (defaults to USDC)
 *   nowMs        number  - optional clock override for tests
 *   invoiceId string  - invoice identifier for server quote requests
 *   amount       string  - current fund-form amount ("" when empty)
 *   yieldBps     number  - invoice base yield in basis points
 *   tierYieldBps number  - optional: chosen tier's yield bps (overrides yieldBps for projection)
 *   dueDate      string  - invoice due date (ISO date)
 *   currency     string  - invoice currency (defaults to USDC)
 *   nowMs        number  - optional clock override for tests
 */
"use client";

import { useEffect, useId, useState } from "react";
import { getQuote } from "@/lib/api";
import { bpsToPercent } from "@/lib/format";
import { useT } from "@/lib/i18n/I18nProvider";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import * as money from "@/lib/money";
import { annualizedRate, daysToDue, expectedPayout } from "@/lib/yield";
import { useLocale } from "@/lib/i18n/I18nProvider";
const DEBOUNCE_MS = 300;
const QUOTE_ERROR_CODES = new Set([
  "INVALID_AMOUNT",
  "EXCEEDS_CAPACITY",
  "INVOICE_MATURED",
  "INVOICE_NOT_OPEN",
]);

function project({ value, currency, yieldBps, days, performanceFeeBps }) {
  const trimmed = value.trim();
  if (!trimmed) return { kind: "empty" };

  let principal;
  try {
    principal = money.parse(trimmed, currency);
  } catch {
    return { kind: "invalid" };
  }
  if (principal <= 0n) return { kind: "zero" };

  if (performanceFeeBps !== null && performanceFeeBps !== undefined) {
    const { gross, fee, net } = expectedPayout({ amount: trimmed, yieldBps, performanceFeeBps, currency });
    const profit = money.sub(net, principal, { clamp: true });
    return { kind: "ok", payout: net, gross, fee, net, profit, days, apr: annualizedRate({ yieldBps, days }) };
  }

  const payout = expectedPayout({ amount: trimmed, yieldBps, currency });
  const profit = money.sub(payout, principal, { clamp: true });
  return { kind: "ok", payout, gross: payout, fee: null, net: null, profit, days, apr: annualizedRate({ yieldBps, days }) };
}

export default function YieldCalculator({ amount = "", yieldBps, tierYieldBps, dueDate, currency = "USDC", nowMs }) {
/**
 * @param {object} props
 * @param {string} [props.amount] - current fund-form amount ("" when empty)
 * @param {number} props.yieldBps - invoice yield in basis points
 * @param {string} props.dueDate - invoice due date (ISO date)
 * @param {import("@/lib/types").Currency} [props.currency] - invoice currency (defaults to USDC)
 * @param {number} [props.nowMs] - optional clock override for tests
 */
export default function YieldCalculator({ amount = "", yieldBps, dueDate, currency = "USDC", nowMs = undefined }) {
function parseServerQuote(res, { currency, fallbackDays }) {
  const q = res?.data ?? res;
  if (!q || q.principal == null || q.coupon == null) return null;
  const principal = money.parse(String(q.principal), currency);
  const profit = money.parse(String(q.coupon), currency);
  const payout = money.add(principal, profit);
  const days = q.daysToDue ?? q.days ?? fallbackDays;
  const simpleBps = Number(q.simpleAnnualisedBps);
  const effectiveBps = Number(q.effectiveAnnualisedBps);
  return {
    kind: "ok",
    payout,
    profit,
    days,
    apr: Number.isFinite(simpleBps) ? simpleBps / 100 : null,
    effectiveApr: Number.isFinite(effectiveBps) ? effectiveBps / 100 : null,
    source: "server",
  };
}

  const t = useT();
  const locale = useLocale();
  const locale = useLocale();
  const percentFormatter = new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
export default function YieldCalculator({ invoiceId, amount = "", yieldBps, dueDate, currency = "USDC", nowMs }) {
  const t = useT();
export default function YieldCalculator({ amount = "", yieldBps, dueDate, currency = "USDC", fees = null, feeError = null, nowMs }) {
  const t = useT();
  const [value, setValue] = useState(amount ?? "");
  const [quoteState, setQuoteState] = useState({ status: "idle", quote: null, errorCode: null });
  const titleId = useId();
  const inputId = useId();
  const hintId = useId();
  const resultId = useId();

  // Follow the fund form's amount without lifting its state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Sync calculator input with parent form amount
    setValue(amount ?? "");
  }, [amount]);

  const performanceFeeBps = fees?.performanceFeeBps ?? null;
  const days = daysToDue(dueDate, nowMs);
  const effectiveBps = tierYieldBps != null ? tierYieldBps : yieldBps;
  const result = project({ value, currency, yieldBps: effectiveBps, days });
  const localResult = project({ value, currency, yieldBps, days });
  const trimmed = value.trim();

  useEffect(() => {
    if (!invoiceId || localResult.kind !== "ok") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset server quote state when input is not quotable
      setQuoteState({ status: "idle", quote: null, errorCode: null });
      return undefined;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      getQuote(invoiceId, trimmed, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          const parsed = parseServerQuote(res, { currency, fallbackDays: days });
          if (parsed) {
            setQuoteState({ status: "server", quote: parsed, errorCode: null });
          } else {
            setQuoteState({ status: "fallback", quote: null, errorCode: null });
          }
        })
        .catch((err) => {
          if (controller.signal.aborted || err?.name === "AbortError") return;
          const code = err?.code || err?.message;
          if (QUOTE_ERROR_CODES.has(code)) {
            setQuoteState({ status: "error", quote: null, errorCode: code });
          } else {
            // Network error / offline or 5xx -> fall back to local estimate
            setQuoteState({ status: "fallback", quote: null, errorCode: null });
          }
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [invoiceId, trimmed, localResult.kind, currency, days]);

  const activeResult = quoteState.status === "server" && quoteState.quote ? quoteState.quote : localResult;
  const isEstimate = quoteState.status === "fallback";
  const result = project({ value, currency, yieldBps, days, performanceFeeBps });

  const percentFormatter = new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return (
    <section className="card yield-calculator" aria-labelledby={titleId}>
      <h3 id={titleId}>{t("yield.title")}</h3>
      <p className="muted" style={{ fontSize: "0.88rem", marginTop: 4 }}>
        {t("yield.lead")}
      </p>
      <div className="form" style={{ marginTop: 14 }}>
        <div className="field">
          <label htmlFor={inputId}>{t("yield.amountLabel", { currency })}</label>
          <input
            id={inputId}
            className="focus-ring"
            type="text"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="0"
            aria-describedby={hintId}
          />
          <span className="hint" id={hintId}>
            Yield {bpsToPercent(effectiveBps)} at maturity.
            {tierYieldBps != null && tierYieldBps !== yieldBps && (
              <> (locked tier; base {bpsToPercent(yieldBps)})</>
            )}
            {t("yield.hint", { percent: bpsToPercent(yieldBps, locale) })}
            Yield {bpsToPercent(yieldBps, locale)} at maturity.
          </span>
        </div>
      </div>
      <div
        id={resultId}
        className="yield-calculator-result"
        aria-live="polite"
        aria-atomic="true"
        style={{ marginTop: 14 }}
      >
        {quoteState.status === "error" && quoteState.errorCode ? (
          <p className="error" role="alert" style={{ fontSize: "0.88rem" }}>
            {t(`yield.error.${quoteState.errorCode}`)}
          </p>
        ) : activeResult.kind === "ok" ? (
          <>
            {isEstimate && (
              <p className="muted yield-estimate" style={{ fontSize: "0.8rem", marginBottom: 8 }}>
                {t("yield.estimate")}
              </p>
            )}
            <div className="kv">
                <span className="k">{t("yield.projectedPayout")}</span>
                {money.format(result.payout, currency, { maxFractionDigits: 7, locale })}
                {money.format(result.payout, currency, { maxFractionDigits: 7, locale })}
                {money.format(activeResult.payout, currency, { maxFractionDigits: 7 })}
              {result.net !== null ? (
                <>
                  <div data-testid="calc-gross-payout">
                    <span className="k">{t("fees.grossPayout")}</span>
                    {money.format(result.gross, currency, { maxFractionDigits: 7 })}
                  </div>
                  <div data-testid="calc-performance-fee">
                    <span className="k">{t("fees.performanceFee")} ({bpsToPercent(performanceFeeBps)})</span>
                    -{money.format(result.fee, currency, { maxFractionDigits: 7 })}
                  </div>
                  <div data-testid="calc-net-payout">
                    <span className="k">{t("fees.netPayout")}</span>
                    {money.format(result.net, currency, { maxFractionDigits: 7 })}
                  </div>
                </>
              ) : (
                <div data-testid="calc-gross-payout">
                  <span className="k">{feeError ? t("fees.grossPayout") : "Projected payout"}</span>
                  {money.format(result.payout, currency, { maxFractionDigits: 7 })}
                </div>
              )}
              <div>
                <span className="k">{t("yield.profit")}</span>
                {money.format(result.profit, currency, { maxFractionDigits: 7, locale })}
                {money.format(result.profit, currency, { maxFractionDigits: 7, locale })}
                {money.format(activeResult.profit, currency, { maxFractionDigits: 7 })}
              </div>
              <div>
                <span className="k">{t("yield.daysToDue")}</span>
                {activeResult.days}
              </div>
              <div>
                <span className="k">{t("yield.annualizedRate")}</span>
                {result.apr === null ? t("yield.notAvailable") : percentFormatter.format(result.apr / 100)}
                {activeResult.apr === null ? "Not available" : percentFormatter.format(activeResult.apr / 100)}
              </div>
              {activeResult.effectiveApr != null && (
                <div>
                  <span className="k">{t("yield.effectiveRate")}</span>
                  {percentFormatter.format(activeResult.effectiveApr / 100)}
                </div>
              )}
            </div>
            {feeError && result.net === null && (
              <p className="muted" role="status" data-testid="calc-fee-error" style={{ fontSize: "0.85rem", marginTop: 10 }}>
                {t("fees.loadError")}
              </p>
            )}
            {activeResult.apr === null && (
              <p className="muted" style={{ fontSize: "0.85rem", marginTop: 10 }}>
                {t("yield.pastDue")}
              </p>
            )}
          </>
        ) : (
          <p className="muted" style={{ fontSize: "0.88rem" }}>
            {activeResult.kind === "zero"
              ? t("yield.zero")
              : activeResult.kind === "invalid"
                ? t("yield.invalid")
                : t("yield.empty")}
          </p>
        )}
      </div>
    </section>
  );
}

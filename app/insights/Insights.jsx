"use client";

import { useEffect, useMemo, useState, useId } from "react";
import { listInvoices } from "@/lib/api";
import { format as formatMinor, DECIMALS } from "@/lib/money";
import { capacityByCurrency, maturityLadder, riskMix, yieldHistogram } from "@/lib/insights";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";

const YIELD_BUCKETS = [500, 750, 1000, 1500, 2000];
const STATUS_ORDER = ["open", "funded", "settled", "cancelled", "withdrawn", "unknown"];
const STATUS_COLORS = ["var(--brand)", "var(--brand-2)", "var(--ok)", "var(--warn)", "var(--danger)", "var(--muted)"];

function formatCapacity(minor, currency, locale) {
  if (Object.prototype.hasOwnProperty.call(DECIMALS, currency)) {
    return formatMinor(minor, currency, { locale, maxFractionDigits: DECIMALS[currency] });
  }
  const scale = 100n;
  const whole = minor / scale;
  const fraction = (minor % scale).toString().padStart(2, "0").replace(/0+$/, "");
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(whole);
  const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === "decimal")?.value || ".";
  return `${fraction ? `${amount}${decimal}${fraction}` : amount} ${currency}`;
}

function ChartFrame({ title, summary, children }) {
  const id = useId();
  return (
    <figure className="insights-chart">
      <svg
        className="insights-svg"
        viewBox="0 0 640 250"
        role="img"
        aria-labelledby={`${id}-title ${id}-description`}
      >
        <title id={`${id}-title`}>{title}</title>
        <desc id={`${id}-description`}>{summary}</desc>
        {children}
      </svg>
    </figure>
  );
}

function Bars({ rows, valueFor, labelFor, color = "var(--brand)" }) {
  const max = Math.max(1, ...rows.map(valueFor));
  const slot = 600 / Math.max(1, rows.length);
  return (
    <>
      <line x1="24" y1="205" x2="624" y2="205" className="insights-axis" />
      {rows.map((row, index) => {
        const value = valueFor(row);
        const height = (value / max) * 155;
        const x = 30 + index * slot;
        return (
          <g key={labelFor(row)}>
            <rect x={x + slot * 0.2} y={205 - height} width={slot * 0.6} height={Math.max(height, 1)} rx="4" fill={color} />
            <text x={x + slot / 2} y="224" textAnchor="middle" className="insights-axis-label">{labelFor(row)}</text>
            <text x={x + slot / 2} y={Math.max(14, 195 - height)} textAnchor="middle" className="insights-value">{value}</text>
          </g>
        );
      })}
    </>
  );
}

function CapacityBars({ rows, statuses }) {
  const max = rows.reduce((largest, row) => row.total > largest ? row.total : largest, 0n);
  const slot = 600 / Math.max(1, rows.length);
  return (
    <>
      <line x1="24" y1="205" x2="624" y2="205" className="insights-axis" />
      {rows.map((row, index) => {
        const x = 30 + index * slot;
        let y = 205;
        return (
          <g key={row.currency}>
            {statuses.map((status) => {
              const value = row.byStatus[status] || 0n;
              if (value === 0n || max === 0n) return null;
              const height = Number((value * 15500n) / max) / 100;
              y -= height;
              return (
                <rect
                  key={status}
                  x={x + slot * 0.2}
                  y={y}
                  width={slot * 0.6}
                  height={height}
                  fill={STATUS_COLORS[STATUS_ORDER.indexOf(status) >= 0 ? STATUS_ORDER.indexOf(status) : 5]}
                />
              );
            })}
            <text x={x + slot / 2} y="224" textAnchor="middle" className="insights-axis-label">{row.currency}</text>
          </g>
        );
      })}
    </>
  );
}

function DataTable({ caption, columns, rows, rowKey }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>{columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={rowKey ? rowKey(row) : index}>
            {columns.map((column) => (
              column.rowHeader
                ? <th key={column.key} scope="row">{column.render(row)}</th>
                : <td key={column.key}>{column.render(row)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function statusKey(status) {
  return `invoice.status.${status}`;
}

export default function Insights() {
  const t = useT();
  const locale = useLocale();
  const [state, setState] = useState({ loading: true, error: false, invoices: [], offline: false });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setState((current) => ({ ...current, loading: true, error: false }));
    Promise.resolve()
      .then(() => listInvoices())
      .then((result) => {
        if (active) {
          setState({
            loading: false,
            error: false,
            invoices: Array.isArray(result?.data) ? result.data : [],
            offline: Boolean(result?.offline),
          });
        }
      })
      .catch(() => {
        if (active) setState((current) => ({ ...current, loading: false, error: true }));
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const insights = useMemo(() => ({
    yields: yieldHistogram(state.invoices, YIELD_BUCKETS),
    maturities: maturityLadder(state.invoices, Date.now()),
    capacity: capacityByCurrency(state.invoices),
    risks: riskMix(state.invoices, Date.now()),
  }), [state.invoices]);

  const labelStatus = (status) => {
    const key = statusKey(status);
    const translated = t(key);
    return translated === key ? status : translated;
  };
  const labelMonth = (month) => {
    if (month === "overdue") return t("insights.maturity.overdue");
    const [year, monthNumber] = month.split("-").map(Number);
    return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" })
      .format(new Date(Date.UTC(year, monthNumber - 1, 1)));
  };
  const labelYield = ({ minBps, maxBps }) => maxBps === null
    ? t("insights.yield.atLeast", { value: (minBps / 100).toFixed(2) })
    : t("insights.yield.range", { min: (minBps / 100).toFixed(2), max: (maxBps / 100).toFixed(2) });

  let body;
  if (state.loading) {
    body = <div className="skeleton" role="status" aria-label={t("insights.loading")} />;
  } else if (state.error) {
    body = (
      <div className="notice notice-err" role="alert">
        <p>{t("insights.error")}</p>
        <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((key) => key + 1)}>
          {t("insights.retry")}
        </button>
      </div>
    );
  } else {
    const yieldTotal = insights.yields.reduce((sum, bucket) => sum + bucket.count, 0);
    const maturityTotal = insights.maturities.reduce((sum, bucket) => sum + bucket.count, 0);
    const capacityStatuses = [...new Set(insights.capacity.flatMap((row) => Object.keys(row.byStatus)))]
      .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b));
    body = (
      <>
        {state.offline && <p className="notice notice-warn" role="status">{t("insights.offline")}</p>}
        {state.invoices.length === 0 && <p className="muted">{t("insights.empty")}</p>}
        <div className="insights-grid">
          <section className="card insights-panel" aria-labelledby="insights-yield-heading">
            <h2 id="insights-yield-heading">{t("insights.yield.title")}</h2>
            <p className="muted">{t("insights.yield.summary", { count: yieldTotal })}</p>
            <ChartFrame title={t("insights.yield.chart")} summary={t("insights.yield.summary", { count: yieldTotal })}>
              <Bars rows={insights.yields} valueFor={(row) => row.count} labelFor={labelYield} />
            </ChartFrame>
            <DataTable
              caption={t("insights.yield.table")}
              rows={insights.yields}
              columns={[
                { key: "bucket", label: t("insights.table.bucket"), rowHeader: true, render: labelYield },
                { key: "count", label: t("insights.table.count"), render: (row) => row.count },
              ]}
            />
          </section>

          <section className="card insights-panel" aria-labelledby="insights-maturity-heading">
            <h2 id="insights-maturity-heading">{t("insights.maturity.title")}</h2>
            <p className="muted">{t("insights.maturity.summary", { count: maturityTotal })}</p>
            <ChartFrame title={t("insights.maturity.chart")} summary={t("insights.maturity.summary", { count: maturityTotal })}>
              <Bars rows={insights.maturities} valueFor={(row) => row.count} labelFor={(row) => labelMonth(row.month)} />
            </ChartFrame>
            <DataTable
              caption={t("insights.maturity.table")}
              rows={insights.maturities}
              columns={[
                { key: "month", label: t("insights.table.month"), rowHeader: true, render: (row) => labelMonth(row.month) },
                { key: "count", label: t("insights.table.count"), render: (row) => row.count },
              ]}
            />
          </section>

          <section className="card insights-panel" aria-labelledby="insights-capacity-heading">
            <h2 id="insights-capacity-heading">{t("insights.capacity.title")}</h2>
            <p className="muted">{t("insights.capacity.summary", { count: insights.capacity.length })}</p>
            <ChartFrame title={t("insights.capacity.chart")} summary={t("insights.capacity.summary", { count: insights.capacity.length })}>
              <CapacityBars rows={insights.capacity} statuses={capacityStatuses} />
            </ChartFrame>
            <ul className="insights-legend" aria-label={t("insights.capacity.legend")}>
              {capacityStatuses.map((status) => {
                const colorIndex = STATUS_ORDER.indexOf(status);
                return (
                  <li key={status}>
                    <span className="insights-swatch" style={{ background: STATUS_COLORS[colorIndex >= 0 ? colorIndex : 5] }} aria-hidden="true" />
                    {labelStatus(status)}
                  </li>
                );
              })}
            </ul>
            <DataTable
              caption={t("insights.capacity.table")}
              rows={insights.capacity}
              rowKey={(row) => row.currency}
              columns={[
                { key: "currency", label: t("insights.table.currency"), rowHeader: true, render: (row) => row.currency },
                ...capacityStatuses.map((status) => ({
                  key: status,
                  label: labelStatus(status),
                  render: (row) => formatCapacity(row.byStatus[status] || 0n, row.currency, locale),
                })),
                { key: "total", label: t("insights.table.total"), render: (row) => formatCapacity(row.total, row.currency, locale) },
              ]}
            />
          </section>

          <section className="card insights-panel" aria-labelledby="insights-risk-heading">
            <h2 id="insights-risk-heading">{t("insights.risk.title")}</h2>
            <p className="muted">{t("insights.risk.summary", { count: insights.risks.reduce((sum, row) => sum + row.count, 0) })}</p>
            <ChartFrame title={t("insights.risk.chart")} summary={t("insights.risk.summary", { count: insights.risks.reduce((sum, row) => sum + row.count, 0) })}>
              <Bars rows={insights.risks} valueFor={(row) => row.count} labelFor={(row) => t(`insights.risk.band.${row.band.toLowerCase()}`)} />
            </ChartFrame>
            <DataTable
              caption={t("insights.risk.table")}
              rows={insights.risks}
              columns={[
                { key: "band", label: t("insights.table.band"), rowHeader: true, render: (row) => t(`insights.risk.band.${row.band.toLowerCase()}`) },
                { key: "count", label: t("insights.table.count"), render: (row) => row.count },
              ]}
            />
          </section>
        </div>
      </>
    );
  }

  return (
    <main className="container page insights-page">
      <header className="page-head">
        <h1>{t("insights.title")}</h1>
        <p className="muted">{t("insights.description")}</p>
      </header>
      {body}
    </main>
  );
}

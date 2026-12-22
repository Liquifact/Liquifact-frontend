"use client";

import { useCallback, useEffect, useState } from "react";
import { getHealth, listInvoices } from "@/lib/api";
import { computeStats, primaryCurrency } from "@/lib/stats";
import { bpsToPercent, formatAmount } from "@/lib/format";
import { useLocale } from "@/lib/i18n/I18nProvider";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";

export default function LiveStats() {
  const locale = useLocale();
  const t = useT();
  const locale = useLocale();
  const [stats, setStats] = useState(null);
  const [offline, setOffline] = useState(null); // null until first fetch settles
  const [health, setHealth] = useState(null); // null = checking, true/false after
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tipOpen, setTipOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset stats state on refresh mount
    setError(false);
    setTipOpen(false);
    Promise.allSettled([listInvoices(), getHealth()]).then(([listResult, healthResult]) => {
      if (!alive) return;
      const listOk = listResult.status === "fulfilled";
      const healthOk = healthResult.status === "fulfilled";
      if (listOk) {
        const { data, offline: isOffline } = listResult.value;
        setStats(computeStats(data));
        setOffline(isOffline);
      } else {
        // listInvoices() has an offline fallback and normally never rejects;
        // treat a rejection as total failure.
        setStats(null);
        setOffline(true);
      }
      setHealth(healthOk);
      if (!listOk && !healthOk) setError(true);
    });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const loading = stats === null && !error;
  const bothFailed = error;

  // Status derived from both calls: online = list+health ok, degraded = exactly
  // one ok, unreachable = both failed.
  const oneFailed = (offline === true) || health === false;
  const status = bothFailed ? "unreachable" : oneFailed ? "degraded" : "online";

  const codes = stats ? Object.keys(stats.byCurrency) : [];
  const primary = stats ? primaryCurrency(stats.byCurrency) : null;
  const labels = {
    invoicesListed: t("home.stats.invoicesListed"),
    openFunding: t("home.stats.openFunding"),
    faceValue: t("home.stats.faceValue"),
    weightedYield: t("home.stats.weightedYield"),
  };

  let tiles;
  if (bothFailed) {
    tiles = (
      <div className="notice notice-err" role="alert">
        <strong>{t("home.stats.unavailable")}</strong>{" "}
        {t("home.stats.unavailableDetails")}{" "}
        <button type="button" className="btn btn-primary" style={{ marginTop: 10 }} onClick={retry}>
          {t("home.stats.retry")}
        </button>
      </div>
    );
  } else if (loading) {
    tiles = (
      <div className="grid grid-4">
        {Object.values(labels).map((label) => (
          <div className="card" key={label}>
            <div className="skeleton" style={{ minHeight: 42, marginBottom: 10 }} aria-hidden="true" />
            <div className="stat-label">{label}</div>
          </div>
        ))}
      </div>
    );
  } else {
    tiles = (
      <div className="grid grid-4">
        <div className="card">
          <div className="stat">{stats.count.toLocaleString(locale)}</div>
          <div className="stat-label">{labels.invoicesListed}</div>
        </div>
        <div className="card">
          <div className="stat">{stats.open.toLocaleString(locale)}</div>
          <div className="stat-label">{labels.openFunding}</div>
        </div>
        <div className="card">
          <div className="stat">
            {codes.length === 0
              ? "—"
              : codes.map((code) => (
                  <div key={code}>{formatAmount(stats.byCurrency[code].faceValue, code, locale)}</div>
                ))}
          </div>
          <div className="stat-label">{labels.faceValue}</div>
          {codes.length > 0 && (
            <p className="muted" style={{ margin: "6px 0 0", fontSize: "0.8rem" }}>
              {codes.map((code) => formatAmount(stats.byCurrency[code].funded, code, locale)).join(" · ")}
              {t("home.stats.funded")}{" "}
              {codes.map((code) => formatAmount(stats.byCurrency[code].funded, code, locale)).join(" · ")}
            </p>
          )}
        </div>
        <div className="card">
          <div className="stat">
            {primary ? bpsToPercent(stats.byCurrency[primary].weightedYieldBps, locale) : "—"}
          </div>
          <div className="stat-label">
            {labels.weightedYield}{primary ? ` (${primary})` : ""}
            <button
              type="button"
              className="tip-btn"
              aria-label={t("home.stats.yieldTipLabel")}
              aria-expanded={tipOpen}
              aria-describedby={tipOpen ? "yield-tip" : undefined}
              onClick={() => setTipOpen((o) => !o)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && tipOpen) {
                  e.stopPropagation();
                  setTipOpen(false);
                }
              }}
            >
              ⓘ
            </button>
            {tipOpen && (
              <span className="tip" id="yield-tip" role="tooltip">
                {t("home.stats.yieldTip")}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div role="region" aria-label={t("home.stats.region")} aria-busy={loading}>
      {offline === true && !bothFailed && (
        <div className="notice notice-warn" style={{ marginBottom: 16 }}>
          {t("home.stats.demoData")}
        </div>
      )}
      {tiles}
      <p
        className="muted"
        role="status"
        aria-live="polite"
        style={{ marginTop: 14, fontSize: "0.88rem" }}
      >
        {t("home.stats.apiStatus")}{" "}
        {loading && !bothFailed ? (
          t("home.stats.checking")
        ) : (
          <strong>
            <span className={`status-dot status-dot-${status}`} aria-hidden="true" />
            {t(`home.stats.status.${status}`)}
          </strong>
        )}
      </p>
    </div>
  );
}

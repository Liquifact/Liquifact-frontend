"use client";

import RiskBadge from "./RiskBadge";
import { useT } from "../lib/i18n/I18nProvider.jsx";

function translateOrFallback(t, key, fallback, vars) {
  const translated = t(key, vars);
  return translated === key ? fallback : translated;
}

export default function RiskFactorsCard({ risk, className = "" }) {
  const t = useT();
  if (!risk || !risk.band) return null;

  const { band, score, factors = [] } = risk;

  return (
    <div className={`card risk-factors-card ${className}`.trim()}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <div>
          <h3 style={{ margin: 0 }}>{t("risk.factorsHeading")}</h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: "0.88rem" }}>
            {t("risk.deterministicScoreLabel")} <strong>{score}</strong> / 100
          </p>
        </div>
        <RiskBadge band={band} score={score} factors={factors} />
      </div>

      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table className="table" aria-label={t("risk.tableAria")} style={{ minWidth: 420 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: "30%" }}>{t("risk.col.factor")}</th>
              <th scope="col" style={{ width: "18%", textAlign: "right", whiteSpace: "nowrap" }}>{t("risk.col.impact")}</th>
              <th scope="col">{t("risk.col.details")}</th>
            </tr>
          </thead>
          <tbody>
            {factors.map((f) => {
              const pts = Number(f.points) || 0;
              const sign = pts > 0 ? `+${pts}` : `${pts}`;
              const impactClass = pts > 0 ? "risk-pts-pos" : pts < 0 ? "risk-pts-neg" : "risk-pts-zero";
              const factorLabel = f.id
                ? translateOrFallback(t, `risk.factor.${f.id}`, f.label)
                : f.label;
              const factorDetail = f.detailKey
                ? translateOrFallback(t, `risk.detail.${f.detailKey}`, f.detail, f.detailVars)
                : f.detail;

              return (
                <tr key={f.id}>
                  <td style={{ fontWeight: 600 }}>{factorLabel}</td>
                  <td style={{ textAlign: "right" }}>
                    <span className={`risk-pts ${impactClass}`}>{t("risk.points", { points: sign })}</span>
                  </td>
                  <td className="muted">{factorDetail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ fontSize: "0.82rem", marginTop: 16, marginBottom: 0 }}>
        <strong>{t("risk.methodologyTitle")}</strong> {t("risk.methodologyBody")}
      </p>
    </div>
  );
}

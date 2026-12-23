"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useT } from "@/lib/i18n/I18nProvider";
import { escrowFor } from "@/lib/escrow/registry";
import { CopyButton } from "@/components/CopyButton";
import { loadGovernance, governanceAlerts } from "@/lib/escrow/governance";
import { simulateContractCall } from "@/lib/stellar/soroban";
import { rich } from "@/lib/i18n/rich";
import { shortAddress } from "@/lib/format";
import { explorerContractUrl } from "@/lib/config";

const GETTERS = [
  "get_version",
  "get_pending_admin",
  "get_pending_upgrade",
  "get_treasury",
  "get_pauser",
  "get_pending_fee_schedule",
];

/**
 * Resolve the contract ID for the given invoice and load governance data.
 *
 * @param {string} id - Invoice ID
 * @returns {{ contractId: string | null, governance: any, loading: boolean, error: string | null }}
 */
async function resolveGovernance(id) {
  const invoice = await fetch(`/api/invoice/${id}`).then((r) => r.json()).catch(() => null);
  if (!invoice) return { contractId: null, governance: null, loading: false, error: "Invoice not found" };

  const { contractId } = escrowFor(invoice);
  if (!contractId) return { contractId, governance: null, loading: false, error: "No escrow contract registered" };

  try {
    const governance = await loadGovernance({ contractId, call: simulateContractCall });
    return { contractId, governance, loading: false, error: null };
  } catch (err) {
    return { contractId, governance: null, loading: false, error: err.message || "Failed to read governance" };
  }
}

export default function EscrowGovernance({ params }) {
  const id = params.id;
  const t = useT();
  const [contractId, setContractId] = useState(null);
  const [governance, setGovernance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    let alive = true;
    resolveGovernance(id).then((r) => {
      if (!alive) return;
      setContractId(r.contractId);
      setGovernance(r.governance);
      setError(r.error);

      if (r.governance) {
        // Compute alerts using current time (approx. nowSeconds)
        // We use Date.now() / 1000 as a rough approximation; in production
        // you'd want a proper epoch seconds source.
        const nowSeconds = Math.floor(Date.now() / 1000);
        setAlerts(governanceAlerts(r.governance, nowSeconds));
      } else {
        setAlerts([]);
      }
    });
    return () => { alive = false; };
  }, [id]);

  if (loading || !contractId) {
    return (
      <div className="card">
        <div className="muted">Loading governance data…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="notice notice-warn">
        {error}
      </div>
    );
  }

  // Render warning banner if there are alerts
  const warningBanner = alerts.length > 0 ? (
    <div className="notice notice-warn" style={{ marginBottom: 16, padding: 12, borderRadius: 4 }}>
      <strong>{t("governance.title")}:</strong> {rich(t(`governance.${alerts[0].type}`), {
        ...(alerts[0].detail && { detail: t(alerts[0].detail) }),
      })}</strong>
    </div>
  ) : null;

  return (
    <div className="card">
      <h3>{t("governance.title")}</h3>

      {/* Version */}
      {governance.version !== undefined && governance.version !== null ? (
        <div className="kv" style={{ marginTop: 8 }}>
          <span className="k">{t("governance.version")}:</span>
          <span className="mono">{governance.version}</span>
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>Version: unavailable</div>
      )}

      {/* Treasury */}
      {governance.treasury !== undefined && governance.treasury !== null ? (
        <div className="kv" style={{ marginTop: 8 }}>
          <span className="k">{t("governance.treasury")}:</span>
          <CopyButton
            value={governance.treasury}
            ariaLabel={t("governance.treasury", { address: governance.treasury })}
          />
          <a
            className="btn btn-ghost small"
            href={explorerContractUrl(governance.treasury, "testnet")}
            target="_blank"
            rel="noopener noreferrer"
          >
            stellar.expert ↗
          </a>
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>Treasury: unavailable</div>
      )}

      {/* Pauser */}
      {governance.pauser !== undefined && governance.pauser !== null ? (
        <div className="kv" style={{ marginTop: 8 }}>
          <span className="k">{t("governance.pauser")}:</span>
          <CopyButton
            value={governance.pauser}
            ariaLabel={t("governance.pauser", { address: governance.pauser })}
          />
          <a
            className="btn btn-ghost small"
            href={explorerContractUrl(governance.pauser, "testnet")}
            target="_blank"
            rel="noopener noreferrer"
          >
            stellar.expert ↗
          </a>
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>Pauser: unavailable</div>
      )}

      {/* Pending admin */}
      {governance.pendingAdmin !== undefined && governance.pendingAdmin !== null && governance.pendingAdmin !== "" ? (
        <div className="kv" style={{ marginTop: 8, color: "var(--foreground-error)" }}>
          <span className="k">{t("governance.pendingAdmin")}:</span>
          <span className="mono">{governance.pendingAdmin}</span>
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>No pending admin transfer</div>
      )}

      {/* Pending upgrade */}
      {governance.pendingUpgrade !== undefined ? (
        <div className="kv" style={{ marginTop: 8, color: "var(--foreground-error)" }}>
          <span className="k">{t("governance.pendingUpgrade")}:</span>
          <span className="mono">{governance.pendingUpgrade}</span>
          {governance.pendingUpgradeETA !== undefined && `${"in ~" + Math.ceil(governance.pendingUpgradeETA)}s` !== "in ~0s" && (
            <span style={{ marginLeft: 8, color: "inherit" }}>({t("governance.upgradeETA", { eta: "~" + Math.ceil(governance.pendingUpgradeETA) }))}</span>
          )}
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>No pending upgrade</div>
      )}

      {/* Pending fee schedule */}
      {governance.pendingFeeSchedule !== undefined && governance.pendingFeeSchedule !== null && governance.pendingFeeSchedule !== "" ? (
        <div className="kv" style={{ marginTop: 8, color: "var(--foreground-error)" }}>
          <span className="k">{t("governance.pendingFeeSchedule")}:</span>
          <span className="mono">{governance.pendingFeeSchedule}</span>
        </div>
      ) : (
        <div className="muted" style={{ marginTop: 8 }}>No pending fee schedule</div>
      )}

      {warningBanner}

      {/* Explorer link */}
      <div style={{ marginTop: 16 }}>
        <a
          className="btn btn-ghost"
          href={explorerContractUrl(contractId, "testnet")}
          target="_blank"
          rel="noopener noreferrer"
        >
          View on stellar.expert ↗
        </a>
      </div>
    </div>
  );
}
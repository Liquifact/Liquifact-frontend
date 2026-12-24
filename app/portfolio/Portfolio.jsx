"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { listInvoices } from "@/lib/api";
import { escrowFor } from "@/lib/escrow/registry";
import { format as formatMinor } from "@/lib/money";
import { READ_CONCURRENCY, buildMultiPortfolio, mapWithConcurrency } from "@/lib/portfolio";
import {
  MAX_ADDRESSES,
  addAddress,
  listAddressBook,
  removeAddress,
} from "@/lib/addressBook";
import { LOCAL_DATA_CHANGED_EVENT } from "@/lib/localData";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter.js";
import { readContributionFor, readIsRefundedFor } from "@/lib/stellar/rpc";
import { loadClaimState, deriveClaimUi } from "@/lib/escrow/claim";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import { useOptionalWallet } from "@/components/wallet/WalletProvider";
import StatusBadge from "@/components/StatusBadge";

/**
 * Read one invoice's on-chain position. Resolves `null` when the invoice has no
 * resolvable escrow (nothing on-chain to read) and stores an Error on failure so
 * the row renders an error state instead of a misleading zero.
 */
async function readPosition(invoice, address, { resolveEscrow, readContribution, readRefunded }) {
  const escrow = resolveEscrow(invoice);
  if (!escrow?.contractId) return { contribution: null, refunded: false, claim: null };
  try {
    const contribution = await readContribution(escrow.contractId, address);
    let refunded = false;
    if (invoice.status === "cancelled" && contribution > 0n) {
      refunded = await readRefunded(escrow.contractId, address);
    }
    // Claim state is only meaningful for settled/withdrawn positions with capital at stake.
    let claim = null;
    if ((invoice.status === "settled" || invoice.status === "withdrawn") && contribution > 0n) {
      const claimState = await loadClaimState({ contractId: escrow.contractId, investor: address });
      claim = deriveClaimUi(claimState).mode; // "claim" | "locked" | "claimed" | "none"
    }
    return { contribution, refunded, claim };
  } catch (error) {
    return { contribution: error instanceof Error ? error : new Error(String(error)), refunded: false, claim: null };
  }
}

function shortAddress(address) {
  if (typeof address !== "string") return "";
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

export default function Portfolio({
  getAddress = null,
  loadInvoices = listInvoices,
  resolveEscrow = escrowFor,
  readContribution = readContributionFor,
  readRefunded = readIsRefundedFor,
  listBook = listAddressBook,
  addBookEntry = addAddress,
  removeBookEntry = removeAddress,
}) {
  const t = useT();
  const locale = useLocale();
  const wallet = useOptionalWallet();
  const hasWallet = Boolean(wallet);
  const walletAddress = wallet?.address ?? null;

  const resolvedGetAddress = getAddress ?? wallet?.getAddress ?? freighterAdapter.getAddress;
  const [address, setAddress] = useState(undefined); // undefined = checking, null = not connected
  const [book, setBook] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [readings, setReadings] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [state, setState] = useState({ loadedKey: null, error: false, invoices: [], contributions: {}, refunded: {} });
  const [reloadKey, setReloadKey] = useState(0);
  const [filter, setFilter] = useState("all");
  const [draftAddress, setDraftAddress] = useState("");
  const [draftLabel, setDraftLabel] = useState("");
  const [bookError, setBookError] = useState(null);

  const loadBook = useCallback(() => {
    try {
      setBook(listBook());
    } catch {
      setBook([]);
    }
  }, [listBook]);

  const connect = useCallback(() => {
    if (wallet?.openPicker) {
      wallet.openPicker();
      return;
    }
    setAddress(undefined);
    Promise.resolve(resolvedGetAddress())
      .then((a) => setAddress(a || null))
      .catch(() => setAddress(null));
  }, [wallet, getAddress]);

  useEffect(() => {
    if (hasWallet) {
      setAddress(walletAddress);
      return undefined;
    }
    let active = true;
    setAddress(undefined);
    Promise.resolve(getAddress())
      .then((a) => { if (active) setAddress(a || null); })
      .catch(() => { if (active) setAddress(null); });
    return () => { active = false; };
  }, [hasWallet, walletAddress, getAddress]);
    let active = true;
    Promise.resolve(getAddress())
      .then((a) => {
        if (active) setAddress(a || null);
      })
      .catch(() => {
        if (active) setAddress(null);
      });
    return () => {
      active = false;
    };
  }, [resolvedGetAddress]);

  const requestKey = address ? `${address}:${reloadKey}` : null;

  useEffect(() => {
    loadBook();
    const onChange = () => loadBook();
    window.addEventListener(LOCAL_DATA_CHANGED_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(LOCAL_DATA_CHANGED_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [loadBook]);

  const trackedEntries = useMemo(() => {
    const seen = new Set();
    const list = [];
    if (address) {
      seen.add(address);
      list.push({ address, label: "", connected: true });
    }
    for (const item of book) {
      if (seen.has(item.address)) continue;
      seen.add(item.address);
      list.push({ address: item.address, label: item.label, connected: false });
    }
    return list;
  }, [address, book]);

  useEffect(() => {
    if (trackedEntries.length === 0) {
      setInvoices([]);
      setReadings({});
      setLoading(false);
      setError(false);
      return undefined;
    }
    if (!address || !requestKey) return undefined;
    let active = true;
    setLoading(true);
    setError(false);

    (async () => {
      try {
        const res = await loadInvoices();
        const list = Array.isArray(res?.data) ? res.data : [];
        if (!active) return;
        const pairs = [];
        for (const entry of trackedEntries) {
          for (const inv of list) pairs.push([entry.address, inv]);
        }
        const results = await mapWithConcurrency(pairs, READ_CONCURRENCY, ([addr, inv]) =>
          readPosition(inv, addr, { resolveEscrow, readContribution, readRefunded })
        );
        if (!active) return;
        const nextReadings = {};
        for (const entry of trackedEntries) {
          nextReadings[entry.address] = { contributions: {}, refunded: {}, claims: {} };
        }
        pairs.forEach(([addr, inv], i) => {
          if (!inv?.id || !nextReadings[addr]) return;
          nextReadings[addr].contributions[inv.id] = results[i].contribution;
          nextReadings[addr].refunded[inv.id] = results[i].refunded;
          nextReadings[addr].claims[inv.id] = results[i].claim;
        });
        setInvoices(list);
        setReadings(nextReadings);
        setLoading(false);
        setState({ loadedKey: requestKey, error: false, invoices, contributions, refunded });
      } catch {
        if (active) {
          setLoading(false);
          setError(true);
          setInvoices([]);
          setReadings({});
        }
        if (active) setState({ loadedKey: requestKey, error: true, invoices: [], contributions: {}, refunded: {} });
      }
    })();

    return () => {
      active = false;
    };
  }, [trackedEntries, loadInvoices, resolveEscrow, readContribution, readRefunded, reloadKey]);
  }, [address, requestKey, loadInvoices, resolveEscrow, readContribution, readRefunded]);

  const isLoading = Boolean(address) && state.loadedKey !== requestKey;

  const { rows, perAddress, totals } = useMemo(
    () => buildMultiPortfolio({ invoices, addresses: trackedEntries, readings }),
    [invoices, trackedEntries, readings]
  );

  useEffect(() => {
    if (filter !== "all" && !trackedEntries.some((entry) => entry.address === filter)) {
      setFilter("all");
    }
  }, [filter, trackedEntries]);

  const visibleRows = filter === "all" ? rows : rows.filter((row) => row.address === filter);
  const visibleTotals =
    filter === "all"
      ? totals
      : perAddress.find((entry) => entry.address === filter)?.totals ?? [];

  const money = (minor, currency) => formatMinor(minor, currency, { locale });
  const statusLabel = (status) => {
    const key = `invoice.status.${status}`;
    const translated = t(key);
    return translated === key ? status : translated;
  };
  const entryLabel = (entry) =>
    entry.connected ? t("portfolio.addressBook.connected") : entry.label || shortAddress(entry.address);
  const errorMessage = (code) => {
    const key = `portfolio.addressBook.error.${String(code || "storage").toLowerCase()}`;
    const translated = t(key);
    return translated === key ? t("portfolio.addressBook.error.storage") : translated;
  };

  const handleAdd = (event) => {
    event.preventDefault();
    let result;
    try {
      result = addBookEntry(draftAddress, draftLabel);
    } catch {
      result = { ok: false, error: "STORAGE", items: book };
    }
    if (!result?.ok) {
      setBookError(result?.error || "STORAGE");
      return;
    }
    setBook(result.items);
    setDraftAddress("");
    setDraftLabel("");
    setBookError(null);
  };

  const handleRemove = (target) => {
    let result;
    try {
      result = removeBookEntry(target);
    } catch {
      result = { ok: false, error: "STORAGE" };
    }
    if (result?.ok) {
      setBook(result.items);
      setBookError(null);
    } else {
      setBookError(result?.error || "STORAGE");
    }
  };

  const hasAnyAddress = trackedEntries.length > 0;

  let body;
  if (address === undefined) {
  if (address === undefined || isLoading) {
    body = (
      <div aria-busy="true" role="status" aria-live="polite">
        <span className="sr-only">{t("portfolio.loading")}</span>
        <div className="skeleton" style={{ minHeight: 160 }} />
      </div>
    );
  } else if (!hasAnyAddress) {
    body = (
      <div className="card empty-state" style={{ padding: 32, textAlign: "center" }}>
        <h2>{t("portfolio.notConnected.title")}</h2>
        <p className="muted" style={{ marginBottom: 20 }}>{t("portfolio.notConnected.body")}</p>
        <button type="button" className="btn btn-primary" onClick={connect}>
          {t("portfolio.notConnected.cta")}
        </button>
      </div>
    );
  } else if (loading) {
    body = (
      <div aria-busy="true" role="status" aria-live="polite">
        <span className="sr-only">{t("portfolio.loading")}</span>
        <div className="skeleton" style={{ minHeight: 160 }} />
      </div>
    );
  } else if (error) {
    body = (
      <div className="notice notice-err" role="alert">
        <p style={{ margin: "0 0 10px" }}>{t("portfolio.error")}</p>
        <button type="button" className="btn btn-secondary" onClick={() => setReloadKey((k) => k + 1)}>
          {t("portfolio.retry")}
        </button>
      </div>
    );
  } else if (visibleRows.length === 0) {
    body = (
      <div className="card empty-state" style={{ padding: 32, textAlign: "center" }}>
        <h2>{t("portfolio.empty.title")}</h2>
        <p className="muted" style={{ marginBottom: 20 }}>{t("portfolio.empty.body")}</p>
        <Link href="/marketplace" className="btn btn-primary">
          {t("portfolio.empty.cta")}
        </Link>
      </div>
    );
  } else {
    body = (
      <>
        {visibleTotals.length > 0 && (
          <ul className="grid grid-3" aria-label={t("portfolio.totals.label")} style={{ listStyle: "none", padding: 0, marginBottom: 20 }}>
            {visibleTotals.map((total) => (
              <li key={total.currency} className="card">
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  {t("portfolio.totals.contributed", { currency: total.currency })}
                </div>
                <div style={{ fontWeight: 700, fontSize: "1.2rem" }}>{money(total.contributed, total.currency)}</div>
                <div className="muted" style={{ fontSize: "0.85rem" }}>
                  {t("portfolio.totals.outstanding", { amount: money(total.outstanding, total.currency) })}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">{t("portfolio.table.caption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("portfolio.table.invoice")}</th>
                <th scope="col">{t("portfolio.table.address")}</th>
                <th scope="col">{t("portfolio.table.status")}</th>
                <th scope="col">{t("portfolio.table.contributed")}</th>
                <th scope="col">{t("portfolio.table.exit")}</th>
                <th scope="col">{t("portfolio.table.claim")}</th>
                <th scope="col"><span className="sr-only">{t("portfolio.table.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={`${row.address}:${row.id}`}>
                  <th scope="row" className="mono">{row.id}</th>
                  <td>
                    <span className="pill" title={row.address}>
                      {entryLabel({ address: row.address, label: row.label, connected: row.connected })}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={row.status} label={statusLabel(row.status)} />
                  </td>
                  <td className="mono">
                    {row.error ? (
                      <span role="status" className="muted">{t("portfolio.rowError")}</span>
                    ) : (
                      money(row.contributed, row.currency)
                    )}
                  </td>
                  <td>{row.error ? "—" : t(`portfolio.exit.${row.exitStatus}`)}</td>
                  <td className="mono">
                    {row.error ? (
                      <span role="status" className="muted">{t("portfolio.rowError")}</span>
                    ) : row.exitStatus === "settled" && row.claimStatus !== "none" ? (
                      <span className="muted">{t(`portfolio.claim.${row.claimStatus}`)}</span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    <Link href={`/marketplace/${encodeURIComponent(row.id)}`} aria-label={t("portfolio.viewInvoiceAria", { id: row.id })}>
                      {t("portfolio.viewInvoice")}
                    </Link>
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
    <section className="section">
      <div className="container">
        <div className="page-head">
          <div>
            <p className="eyebrow">{t("portfolio.eyebrow")}</p>
            <h1>{t("portfolio.heading")}</h1>
            <p className="lead">{t("portfolio.lead")}</p>
          </div>
          {visibleRows.length > 0 && (
              {t("portfolio.count", { count: visibleRows.length })}
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            {rows.length > 0 && (
              <span className="pill" aria-live="polite">
                {t("portfolio.count", { count: rows.length })}
              </span>
            )}
            <Link href="/portfolio/statement" className="btn btn-secondary">
              {t("portfolio.statementLink")}
            </Link>
          </div>
        </div>

        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={{ margin: 0, fontSize: "1.1rem" }}>{t("portfolio.addressBook.heading")}</h2>
          <p className="muted" style={{ margin: "4px 0 12px", fontSize: "0.85rem" }}>
            {t("portfolio.addressBook.lead")}
          </p>

          {hasAnyAddress && (
            <ul style={{ listStyle: "none", padding: 0, margin: "0 0 16px", display: "grid", gap: 8 }}>
              {trackedEntries.map((entry) => (
                <li key={entry.address} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span className="pill" title={entry.address}>{entryLabel(entry)}</span>
                  <span className="mono muted" style={{ fontSize: "0.78rem" }}>{shortAddress(entry.address)}</span>
                  <span className="muted" style={{ fontSize: "0.75rem" }}>
                    {entry.connected ? t("portfolio.addressBook.connected") : t("portfolio.addressBook.watchOnly")}
                  </span>
                  {!entry.connected && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={t("portfolio.addressBook.removeAria", { address: entry.address })}
                      onClick={() => handleRemove(entry.address)}
                    >
                      {t("portfolio.addressBook.remove")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form
            onSubmit={handleAdd}
            aria-label={t("portfolio.addressBook.addLabel")}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <label style={{ flex: "1 1 260px", display: "grid", gap: 4 }}>
              <span className="muted" style={{ fontSize: "0.8rem" }}>{t("portfolio.addressBook.addressLabel")}</span>
              <input
                type="text"
                className="input"
                value={draftAddress}
                onChange={(event) => setDraftAddress(event.target.value)}
                placeholder={t("portfolio.addressBook.addressPlaceholder")}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label style={{ flex: "1 1 180px", display: "grid", gap: 4 }}>
              <span className="muted" style={{ fontSize: "0.8rem" }}>{t("portfolio.addressBook.labelPlaceholder")}</span>
              <input
                type="text"
                className="input"
                value={draftLabel}
                onChange={(event) => setDraftLabel(event.target.value)}
                placeholder={t("portfolio.addressBook.labelPlaceholder")}
                maxLength={40}
              />
            </label>
            <button type="submit" className="btn btn-primary">
              {t("portfolio.addressBook.add")}
            </button>
          </form>

          {bookError && (
            <p className="notice notice-err" role="alert" style={{ marginTop: 10 }}>
              {errorMessage(bookError)}
            </p>
          )}

          <p className="muted" style={{ margin: "10px 0 0", fontSize: "0.78rem" }}>
            {t("portfolio.addressBook.limit", { max: MAX_ADDRESSES })} {t("portfolio.addressBook.helper")}
          </p>

          {trackedEntries.length > 1 && (
            <label style={{ display: "inline-flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: "0.85rem" }}>
              <span className="muted">{t("portfolio.addressBook.filterLabel")}</span>
              <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="all">{t("portfolio.addressBook.filterAll")}</option>
                {trackedEntries.map((entry) => (
                  <option key={entry.address} value={entry.address}>
                    {entryLabel(entry)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {body}
      </div>
    </section>
  );
}

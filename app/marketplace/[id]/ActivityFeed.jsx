"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
import { listEscrowEvents } from "@/lib/api";
import { escrowFor } from "@/lib/escrow/registry";
import { NETWORK } from "@/lib/config";
import { CONTRACT_ID, NETWORK, explorerTxUrl } from "@/lib/config";
import { getRpcEndpoints, withFailover } from "@/lib/stellar/rpc";
import { useLocale, useT } from "@/lib/i18n/I18nProvider";
import {
  createActivityPoller,
  eventMatchesInvoice,
  fetchEscrowActivity,
  latestLedger,
  mergeActivity,
} from "@/lib/escrow-activity";

const POLL_INTERVAL_MS = 15000;
const INITIAL_LEDGER_WINDOW = 1000;
const ACTIVITY_ERROR_CODES = new Set(["network", "http", "invalidResponse", "rpc", "invalidLedger"]);
const BACKEND_PAGE_LIMIT = 50;

function displayValue(value) {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item); }
  catch { return String(value); }
}

export default function ActivityFeed({ invoiceId, contractId }) {
export default function ActivityFeed({ invoiceId, contractId }) {
  const locale = useLocale();
  const t = useT();
  const resolvedContractId = contractId || escrowFor({ id: invoiceId })?.contractId || null;
  const [events, setEvents] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [backendCursor, setBackendCursor] = useState(null);
  const [rpcExhausted, setRpcExhausted] = useState(false);
  const [backendDone, setBackendDone] = useState(false);
  const [historySource, setHistorySource] = useState(null);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const [busyOlder, setBusyOlder] = useState(false);
  const pollerRef = useRef(null);
  const cursorRef = useRef(null);
  const backendCursorRef = useRef(null);
  const rpcExhaustedRef = useRef(false);
  const fallbackTriggeredRef = useRef(false);
  const loadedRef = useRef(false);
  const translateRef = useRef(t);
  translateRef.current = t;

  const fetchPage = useCallback(async ({ cursor: pageCursor }) => {
    if (!contractId) throw new Error("No escrow contract registered for this invoice.");
    const endpoints = getRpcEndpoints();
    const startLedger = pageCursor
      ? undefined
      : Math.max(1, (await withFailover("rpc", (rpcUrl) => latestLedger(rpcUrl), { endpoints })) - INITIAL_LEDGER_WINDOW);
    const page = await withFailover("rpc", (rpcUrl) => fetchEscrowActivity({
      rpcUrl,
      contractId: resolvedContractId,
      contractId,
      cursor: pageCursor,
      startLedger,
    }), { endpoints });
    cursorRef.current = page.cursor || pageCursor || null;
    if (!page.cursor) {
      rpcExhaustedRef.current = true;
      setRpcExhausted(true);
    }
    return {
      events: page.events.filter((event) => eventMatchesInvoice(event, invoiceId)),
      cursor: page.cursor,
    };
  }, [resolvedContractId, invoiceId]);

  const loadBackendPage = useCallback(async ({ degraded = false } = {}) => {
    if (!resolvedContractId) return 0;
    const page = await listEscrowEvents({
      contractId: resolvedContractId,
      after: backendCursorRef.current || undefined,
      limit: BACKEND_PAGE_LIMIT,
    });
    const raw = Array.isArray(page?.data) ? page.data : Array.isArray(page?.events) ? page.events : [];
    const matching = mergeActivity([], raw).filter((event) => eventMatchesInvoice(event, invoiceId));
    backendCursorRef.current = page?.nextCursor ?? null;
    setBackendCursor(backendCursorRef.current);
    setBackendDone(!backendCursorRef.current);
    if (matching.length) setEvents((current) => mergeActivity(current, matching));
    setHistorySource(degraded ? "degraded" : "backend");
    return matching.length;
  }, [resolvedContractId, invoiceId]);
  }, [invoiceId, contractId]);

    backendCursorRef.current = null;
    rpcExhaustedRef.current = false;
    fallbackTriggeredRef.current = false;
  const [prevInvoiceId, setPrevInvoiceId] = useState(invoiceId);
  if (prevInvoiceId !== invoiceId) {
    setPrevInvoiceId(invoiceId);
    setEvents([]);
    setCursor(null);
    setBackendCursor(null);
    setRpcExhausted(false);
    setBackendDone(false);
    setHistorySource(null);
    setLastUpdated(null);
    setAnnouncement("");
    if (!contractId) {
      setError("No escrow contract registered for this invoice.");
      setStatus("error");
      return undefined;
    }
    setError(null);
    setStatus("loading");
  }

  useEffect(() => {
    loadedRef.current = false;
    cursorRef.current = null;

    const poller = createActivityPoller({
      // @ts-expect-error createActivityPoller accepts fetchPage in its options at runtime
      fetchPage,
      intervalMs: POLL_INTERVAL_MS,
      onEvents: (fresh) => {
        if (loadedRef.current) {
          setAnnouncement(translateRef.current("activity.announcement", { count: fresh.length }));
        }
        loadedRef.current = true;
        setEvents((current) => mergeActivity(fresh, current));
      },
      onStatus: ({ cursor: nextCursor, lastUpdated: stamp }) => {
        if (nextCursor) {
          cursorRef.current = nextCursor;
          setCursor(nextCursor);
        }
        setLastUpdated(stamp);
        setError(null);
        setStatus("ready");
      },
      onError: (err) => {
        setError(err);
        setStatus("error");
        if (!rpcExhaustedRef.current) {
          rpcExhaustedRef.current = true;
          setRpcExhausted(true);
        }
        if (!fallbackTriggeredRef.current) {
          fallbackTriggeredRef.current = true;
          loadBackendPage({ degraded: true }).catch(() => {});
        }
      },
    });
    pollerRef.current = poller;
    poller.start();
    return () => {
      poller.stop();
      pollerRef.current = null;
    };
  }, [fetchPage, loadBackendPage]);
  }, [fetchPage, contractId]);

  async function loadOlder() {
    if (busyOlder) return;
    if (busyOlder || !cursorRef.current || !contractId) return;
    setBusyOlder(true);
    try {
      // @ts-expect-error startLedger is optional when cursor is provided
      let degraded = false;
      if (!rpcExhaustedRef.current && cursorRef.current) {
        const endpoints = getRpcEndpoints();
        try {
          const page = await withFailover("rpc", (rpcUrl) => fetchEscrowActivity({
            rpcUrl,
            contractId: resolvedContractId,
            cursor: cursorRef.current,
          }), { endpoints });
          const matching = page.events.filter((event) => eventMatchesInvoice(event, invoiceId));
          if (matching.length) setEvents((current) => mergeActivity(current, matching));
          if (page.events.length > 0 && page.cursor) {
            cursorRef.current = page.cursor;
            setCursor(page.cursor);
            return;
          }
          rpcExhaustedRef.current = true;
          setRpcExhausted(true);
          cursorRef.current = null;
          setCursor(null);
        } catch {
          rpcExhaustedRef.current = true;
          setRpcExhausted(true);
          cursorRef.current = null;
          setCursor(null);
          degraded = true;
        }
        contractId,
      }
      await loadBackendPage({ degraded });
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusyOlder(false);
    }
  }

  function retry() {
    setStatus("loading");
    setError(null);
    pollerRef.current?.pollNow();
  }

  const canLoadOlder = Boolean(cursor || backendCursor || (rpcExhausted && !backendDone));

  return (
    <section className="card" aria-labelledby="invoice-activity-title">
      <h2 id="invoice-activity-title">{t("activity.title")}</h2>
      <p className="muted">{t("activity.description", { network: NETWORK })}</p>
      <div aria-live="polite" role="status" className="sr-only">{announcement}</div>
      {status === "loading" && events.length === 0 ? <p role="status">{t("activity.loading")}</p> : null}
      {error ? (
        <div role="alert" className="notice notice-warn">
          {t(`activity.error.${ACTIVITY_ERROR_CODES.has(error.code) ? error.code : "load"}`)}{" "}
          <button className="btn btn-ghost" onClick={retry} disabled={status === "loading"}>{t("activity.retry")}</button>
        </div>
      ) : null}
      {lastUpdated ? (
        <p className="muted" style={{ fontSize: "0.85rem" }}>
          {t("activity.lastUpdated", { time: new Date(lastUpdated).toLocaleTimeString(locale) })}
        </p>
      ) : null}
      {status === "ready" && events.length === 0 ? <p className="muted">{t("activity.empty")}</p> : null}
      {events.length > 0 ? (
        <ol style={{ paddingLeft: 22 }}>
          {events.map((event) => (
            <li key={event.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
              <strong>{t(`activity.events.${event.type || "unknown"}`, event.vars)}</strong>
              <div className="muted">{t("activity.ledger", {
                ledger: event.ledger,
                time: new Date(event.timestamp).toLocaleString(locale),
              })}</div>
              <dl className="kv" style={{ marginTop: 8 }}>
                {Object.entries(event.fields).map(([name, value]) => (
                  <div key={name}><dt className="k">{name}</dt><dd className="mono">{displayValue(value)}</dd></div>
                ))}
              </dl>
              <a href={explorerTxUrl(event.txHash, NETWORK)} target="_blank" rel="noreferrer">View transaction</a>
              <a href={`https://stellar.expert/explorer/${NETWORK}/tx/${event.txHash}`} target="_blank" rel="noreferrer">{t("activity.viewTransaction")}</a>
            </li>
          ))}
        </ol>
      ) : null}
      {historySource === "degraded" ? (
        <p role="status" className="notice notice-warn" data-activity-source="backend-degraded">
          Degraded source: live RPC is unavailable; showing archived history from the backend indexer.
        </p>
      ) : historySource === "backend" ? (
        <p className="muted" data-activity-source="backend">
          Older activity loaded from the backend archive.
        </p>
      ) : null}
      {canLoadOlder && <button className="btn btn-ghost" onClick={loadOlder} disabled={busyOlder}>{busyOlder ? "Loading…" : "Load older activity"}</button>}
      {cursor && <button className="btn btn-ghost" onClick={loadOlder} disabled={busyOlder}>
        {busyOlder ? t("activity.loadingOlder") : t("activity.loadOlder")}
      </button>}
    </section>
  );
}

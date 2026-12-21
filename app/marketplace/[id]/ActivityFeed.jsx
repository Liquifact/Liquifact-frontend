"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
import { listEscrowEvents } from "@/lib/api";
import { escrowFor } from "@/lib/escrow/registry";
import { getRpcEndpoints, withFailover } from "@/lib/stellar/rpc";
import { useLocale } from "@/lib/i18n/I18nProvider";
import {
  createActivityPoller,
  eventMatchesInvoice,
  fetchEscrowActivity,
  latestLedger,
  mergeActivity,
} from "@/lib/escrow-activity";

const POLL_INTERVAL_MS = 15000;
const INITIAL_LEDGER_WINDOW = 1000;
const BACKEND_PAGE_LIMIT = 50;

function displayValue(value) {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, (_, item) => typeof item === "bigint" ? item.toString() : item); }
  catch { return String(value); }
}

export default function ActivityFeed({ invoiceId, contractId }) {
  const locale = useLocale();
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

  const fetchPage = useCallback(async ({ cursor: pageCursor }) => {
    const endpoints = getRpcEndpoints();
    const startLedger = pageCursor
      ? undefined
      : Math.max(1, (await withFailover("rpc", (rpcUrl) => latestLedger(rpcUrl), { endpoints })) - INITIAL_LEDGER_WINDOW);
    const page = await withFailover("rpc", (rpcUrl) => fetchEscrowActivity({
      rpcUrl,
      contractId: resolvedContractId,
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

  useEffect(() => {
    loadedRef.current = false;
    cursorRef.current = null;
    backendCursorRef.current = null;
    rpcExhaustedRef.current = false;
    fallbackTriggeredRef.current = false;
    setEvents([]);
    setCursor(null);
    setBackendCursor(null);
    setRpcExhausted(false);
    setBackendDone(false);
    setHistorySource(null);
    setError(null);
    setLastUpdated(null);
    setAnnouncement("");
    setStatus("loading");

    const poller = createActivityPoller({
      fetchPage,
      intervalMs: POLL_INTERVAL_MS,
      onEvents: (fresh) => {
        if (loadedRef.current) {
          setAnnouncement(fresh.length === 1 ? "1 new on-chain event" : `${fresh.length} new on-chain events`);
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
        setError(err?.message || "Could not load on-chain activity");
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

  async function loadOlder() {
    if (busyOlder) return;
    setBusyOlder(true);
    try {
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
      }
      await loadBackendPage({ degraded });
      setError(null);
    } catch (err) {
      setError(err?.message || "Could not load on-chain activity");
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
      <h2 id="invoice-activity-title">On-chain activity</h2>
      <p className="muted">Verified events for this invoice on Stellar {NETWORK}.</p>
      <div aria-live="polite" role="status" className="sr-only">{announcement}</div>
      {status === "loading" && events.length === 0 ? <p role="status">Loading on-chain activity…</p> : null}
      {error ? (
        <div role="alert" className="notice notice-warn">
          {error}. <button className="btn btn-ghost" onClick={retry} disabled={status === "loading"}>Retry</button>
        </div>
      ) : null}
      {lastUpdated ? (
        <p className="muted" style={{ fontSize: "0.85rem" }}>
          Live · last updated {new Date(lastUpdated).toLocaleTimeString(locale)}
        </p>
      ) : null}
      {status === "ready" && events.length === 0 ? <p className="muted">No on-chain activity found for this invoice yet.</p> : null}
      {events.length > 0 ? (
        <ol style={{ paddingLeft: 22 }}>
          {events.map((event) => (
            <li key={event.id} style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
              <strong>{event.name}</strong>
              <div className="muted">Ledger {event.ledger} · {new Date(event.timestamp).toLocaleString(locale)}</div>
              <dl className="kv" style={{ marginTop: 8 }}>
                {Object.entries(event.fields).map(([name, value]) => (
                  <div key={name}><dt className="k">{name}</dt><dd className="mono">{displayValue(value)}</dd></div>
                ))}
              </dl>
              <a href={`https://stellar.expert/explorer/${NETWORK}/tx/${event.txHash}`} target="_blank" rel="noreferrer">View transaction</a>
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
    </section>
  );
}

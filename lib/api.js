import { API_URL } from "./config.js";
import { DEMO_INVOICES } from "./demo.js";
import { applyQuery, toApiParams } from "./marketplaceQuery.js";

const RETRY_DELAYS_MS = [300, 900];
const MAX_RETRY_AFTER_MS = 2000;
const RETRYABLE_STATUSES = new Set([502, 503, 504, 429]);

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jitter(ms, random = Math.random) {
  return Math.round(ms * (0.8 + random() * 0.4));
}

function parseRetryAfter(value) {
  if (value == null) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}

async function attempt(path, options, includeCacheMetadata) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
  }
  const onExternalAbort = () => controller.abort(externalSignal.reason);
  externalSignal?.addEventListener?.("abort", onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${API_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error || `Request failed (${res.status})`);
      // @ts-expect-error pre-existing lib type error (out of scope)
      err.status = res.status;
      err.code = body.code || body.error;
      // @ts-expect-error pre-existing lib type error (out of scope)
      err.details = body.details;
      // @ts-expect-error pre-existing lib type error (out of scope)
      err.retryAfterMs = parseRetryAfter(res.headers?.get?.("retry-after"));
      throw err;
    }
    if (!includeCacheMetadata) return body;
    const stale = res.headers.get("x-liquifact-cache") === "stale";
    return { ...body, offline: stale, stale, cachedAt: res.headers.get("x-liquifact-cached-at") };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener?.("abort", onExternalAbort);
  }
}

function isRetryable(err, { retry4xx = true } = {}) {
  if (err.status === undefined) return true; // network error / abort
  if (!retry4xx && err.status >= 400 && err.status < 500) return false;
  return RETRYABLE_STATUSES.has(err.status);
}

async function request(path, options = {}, includeCacheMetadata = false, retry = {}) {
  const method = (options.method || "GET").toUpperCase();
  const isGet = method === "GET";
  const retries = isGet ? (retry.retries ?? 2) : 0;
  const sleep = retry.sleep ?? defaultSleep;
  const random = retry.random ?? Math.random;
  const delays = retry.delays ?? RETRY_DELAYS_MS;
  const retry4xx = retry.retry4xx ?? true;

  for (let i = 0; ; i++) {
    try {
      return await attempt(path, options, includeCacheMetadata);
    } catch (err) {
      if (options.signal?.aborted || i >= retries || !isRetryable(err, { retry4xx })) throw err;
      let waitMs;
      if (err.status === 429 && err.retryAfterMs != null) {
        waitMs = Math.min(err.retryAfterMs, MAX_RETRY_AFTER_MS);
      } else {
        waitMs = jitter(delays[Math.min(i, delays.length - 1)], random);
      }
      await sleep(waitMs);
    }
  }
}

export async function listInvoices(status) {
  try {
    const q = status ? `?status=${encodeURIComponent(status)}` : "";
    return await request(`/api/invoices${q}`, {}, true);
  } catch {
    const data = status ? DEMO_INVOICES.filter((i) => i.status === status) : DEMO_INVOICES;
    return { data, offline: true };
  }
}

/**
 * Server-side marketplace query. Translates the marketplace filter state into
 * `GET /api/invoices` params (status, currency, minYieldBps, dueBefore,
 * dueAfter, sort, limit, cursor) and returns the next page cursor.
 *
 * When the API is unreachable the same filters are applied client-side over the
 * demo/cached invoices and `offline: true` is returned so the caller can show
 * the offline notice.
 *
 * @param {object} state normalised marketplace state (see parseQuery)
 * @param {{ cursor?: string, limit?: number }} [options]
 * @returns {Promise<{ data: object[], nextCursor: string | null, offline: boolean,
 *                     stale?: boolean, cachedAt?: string | null }>}
 */
export async function queryInvoices(state, { cursor, limit } = {}) {
  const params = toApiParams(state);
  if (limit != null) params.limit = limit;
  if (cursor != null) params.cursor = cursor;
  const qs = new URLSearchParams(params).toString();

  try {
    const body = await request(`/api/invoices${qs ? `?${qs}` : ""}`, {}, true);
    return {
      data: body.data || [],
      nextCursor: body.nextCursor ?? null,
      offline: Boolean(body.offline),
      stale: body.stale,
      cachedAt: body.cachedAt ?? null,
    };
  } catch {
    // Offline: apply the same filters client-side over the demo invoices.
    const { items } = applyQuery(DEMO_INVOICES, {
      ...state,
      page: 1,
      pageSize: Math.max(1, DEMO_INVOICES.length),
    });
    return { data: items, nextCursor: null, offline: true };
  }
}

export async function getInvoice(id) {
  try {
    return await request(`/api/invoices/${encodeURIComponent(id)}`, {}, true);
  } catch (err) {
    if (err.status === 404) return { data: null, offline: false };
    return { data: DEMO_INVOICES.find((i) => i.id === id) || null, offline: true };
  }
}

export const getStats = () => request("/api/stats");
export const getHealth = () => request("/health");
export const getEscrowLive = () => request("/api/escrow/live");
export function listEscrowEvents({ contractId, fromLedger, after, limit } = {}) {
  const params = [];
  if (contractId) params.push(`contractId=${encodeURIComponent(contractId)}`);
  if (fromLedger !== undefined && fromLedger !== null) params.push(`fromLedger=${encodeURIComponent(fromLedger)}`);
  if (after) params.push(`after=${encodeURIComponent(after)}`);
  if (limit !== undefined && limit !== null) params.push(`limit=${encodeURIComponent(limit)}`);
  const query = params.length ? `?${params.join("&")}` : "";
  return request(`/api/escrow/events${query}`);
}
// @ts-expect-error pre-existing lib type error (out of scope)
export const createInvoice = (payload, { idempotencyKey } = {}) =>
  request("/api/invoices", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
  });
export const fundInvoice = (id, amount) =>
  request(`/api/invoices/${encodeURIComponent(id)}/fund`, { method: "POST", body: JSON.stringify({ amount }) });
export const getQuote = (id, amount, { signal } = {}) =>
  request(
    `/api/invoices/${encodeURIComponent(id)}/quote?amount=${encodeURIComponent(String(amount))}`,
    { signal },
    false,
    { retry4xx: false },
  );

export async function listContributions(id, { limit, cursor } = {}) {
  const params = new URLSearchParams();
  if (limit != null) params.set("limit", String(limit));
  if (cursor != null && cursor !== "") params.set("cursor", String(cursor));
  const q = params.toString();
  const path = `/api/invoices/${encodeURIComponent(id)}/contributions${q ? `?${q}` : ""}`;
  const body = await request(path, {}, true);
  const data = Array.isArray(body?.data) ? body.data : [];
  const nextCursor = body?.nextCursor ?? body?.meta?.nextCursor ?? body?.pagination?.nextCursor ?? null;
  return {
    ...body,
    data,
    nextCursor,
    offline: Boolean(body?.offline),
  };
}

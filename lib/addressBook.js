/**
 * Watch-only address book for the portfolio (#1614).
 *
 * Persists up to MAX_ADDRESSES public keys with optional labels in
 * localStorage. A versioned payload guards future migrations; everything read
 * back from storage is treated as untrusted and re-validated through
 * isValidPublicKey(), dropping malformed or duplicate entries.
 *
 * Framework-free; storage is injectable so the module runs under node:test.
 */
import { isValidPublicKey } from "./stellar/address.js";
import { ADDRESS_BOOK_STORAGE_KEY } from "./localData.js";

export const STORAGE_KEY = ADDRESS_BOOK_STORAGE_KEY;
export const STORE_VERSION = 1;
export const MAX_ADDRESSES = 10;
export const MAX_LABEL_LENGTH = 40;

export const ERRORS = Object.freeze({
  INVALID_ADDRESS: "INVALID_ADDRESS",
  DUPLICATE: "DUPLICATE",
  LIMIT: "LIMIT",
  NOT_FOUND: "NOT_FOUND",
  STORAGE: "STORAGE",
});

function defaultStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeLabel(label) {
  if (typeof label !== "string") return "";
  return label.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH).trim();
}

function normalizeAddress(address) {
  if (typeof address !== "string") return "";
  const trimmed = address.trim();
  return isValidPublicKey(trimmed) ? trimmed : "";
}

function sanitizeItems(rawItems) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const items = [];
  for (const raw of rawItems) {
    if (items.length >= MAX_ADDRESSES) break;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const address = normalizeAddress(raw.address);
    if (!address || seen.has(address)) continue;
    seen.add(address);
    items.push({ address, label: normalizeLabel(raw.label) });
  }
  return items;
}

function read(storage) {
  if (!storage) return [];
  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object" || parsed.version !== STORE_VERSION) return [];
  return sanitizeItems(parsed.items);
}

function write(storage, items) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: STORE_VERSION, items }));
    return true;
  } catch {
    return false;
  }
}

const fail = (error, items) => ({ ok: false, error, items });

export function listAddressBook({ storage = defaultStorage() } = {}) {
  return read(storage);
}

export function addAddress(address, label = "", { storage = defaultStorage() } = {}) {
  const items = read(storage);
  const normalized = normalizeAddress(address);
  if (!normalized) return fail(ERRORS.INVALID_ADDRESS, items);
  if (items.some((item) => item.address === normalized)) return fail(ERRORS.DUPLICATE, items);
  if (items.length >= MAX_ADDRESSES) return fail(ERRORS.LIMIT, items);
  const item = { address: normalized, label: normalizeLabel(label) };
  const next = [...items, item];
  if (!write(storage, next)) return fail(ERRORS.STORAGE, items);
  return { ok: true, item, items: next };
}

export function setAddressLabel(address, label, { storage = defaultStorage() } = {}) {
  const items = read(storage);
  const normalized = normalizeAddress(address);
  const target = normalized && items.find((item) => item.address === normalized);
  if (!target) return fail(ERRORS.NOT_FOUND, items);
  const item = { ...target, label: normalizeLabel(label) };
  const next = items.map((it) => (it.address === normalized ? item : it));
  if (!write(storage, next)) return fail(ERRORS.STORAGE, items);
  return { ok: true, item, items: next };
}

export function removeAddress(address, { storage = defaultStorage() } = {}) {
  const items = read(storage);
  const normalized = normalizeAddress(address);
  if (!normalized || !items.some((item) => item.address === normalized)) {
    return fail(ERRORS.NOT_FOUND, items);
  }
  const next = items.filter((item) => item.address !== normalized);
  if (!write(storage, next)) return fail(ERRORS.STORAGE, items);
  return { ok: true, items: next };
}

export function clearAddressBook({ storage = defaultStorage() } = {}) {
  const items = read(storage);
  if (!write(storage, [])) return fail(ERRORS.STORAGE, items);
  return { ok: true, items: [] };
}

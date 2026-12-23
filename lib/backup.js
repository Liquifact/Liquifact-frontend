// Export and import a JSON backup of local preferences (#1657).
//
// Only an allowlist of preference keys is ever exported — transaction
// history, the submit draft and wallet identifiers are never included.
// Import validates the file shape, size and each store's schema before any
// write, so a malformed or foreign file changes nothing.
//
// Framework-free; the storage is injectable so the module runs under node:test.
import { THEME_KEY } from "./theme.js";
import { BROWSER_NOTIFICATIONS_KEY } from "./localData.js";
import { DEFAULT_KEY as NOTIFICATIONS_KEY, MAX_EVENTS as NOTIFICATIONS_MAX_EVENTS, VERSION as NOTIFICATIONS_VERSION } from "./notifications/store.js";
import {
  STORAGE_KEY as SAVED_SEARCHES_KEY,
  STORE_VERSION as SAVED_SEARCHES_VERSION,
  MAX_SAVED_SEARCHES,
  sanitizeItems,
  listSavedSearches,
} from "./savedSearches.js";

export const BACKUP_APP = "liquifact";
export const BACKUP_VERSION = 1;
/** Hard cap on the backup file size (256 KB). */
export const BACKUP_MAX_BYTES = 256 * 1024;

/** Preference keys that may appear in a backup. Everything else is ignored on import and never exported. */
export const BACKUP_KEYS = Object.freeze([
  THEME_KEY,
  NOTIFICATIONS_KEY,
  SAVED_SEARCHES_KEY,
  BROWSER_NOTIFICATIONS_KEY,
]);

const THEME_VALUES = ["light", "dark", "system"];
const BOOLEAN_VALUES = ["true", "false"];
const MERGE_KEYS = new Set([NOTIFICATIONS_KEY, SAVED_SEARCHES_KEY]);

/** Error codes returned by inspectBackup / importBackup. */
export const BACKUP_ERRORS = Object.freeze({
  INVALID: "INVALID",
  TOO_LARGE: "TOO_LARGE",
  INVALID_JSON: "INVALID_JSON",
  INVALID_SHAPE: "INVALID_SHAPE",
  WRONG_APP: "WRONG_APP",
  UNSUPPORTED_VERSION: "UNSUPPORTED_VERSION",
});

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function byteLength(text) {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 2;
  }
}

// ---------------------------------------------------------------------------
// Per-store schema validation. Each normalizer returns the canonical raw
// string to persist, or null when the payload does not match the store schema.
// ---------------------------------------------------------------------------

function normalizeNotifications(parsed) {
  if (!isPlainObject(parsed) || parsed.version !== NOTIFICATIONS_VERSION) return null;
  if (!isPlainObject(parsed.snapshot)) return null;
  if (!Array.isArray(parsed.events)) return null;
  if (!Array.isArray(parsed.followedIds)) return null;
  if (!isPlainObject(parsed.chainCursors)) return null;
  return {
    version: NOTIFICATIONS_VERSION,
    snapshot: parsed.snapshot,
    events: parsed.events.filter(isPlainObject),
    followedIds: parsed.followedIds.filter((id) => typeof id === "string"),
    chainCursors: parsed.chainCursors,
  };
}

function normalizeSavedSearches(parsed) {
  if (!isPlainObject(parsed) || parsed.version !== SAVED_SEARCHES_VERSION) return null;
  if (!Array.isArray(parsed.items)) return null;
  return { version: SAVED_SEARCHES_VERSION, items: sanitizeItems(parsed.items) };
}

/**
 * Validate one stored raw value and return the canonical string to write,
 * or null when the value does not match the store's schema.
 * @param {string} key
 * @param {unknown} raw
 * @returns {string | null}
 */
function canonicalize(key, raw) {
  if (typeof raw !== "string") return null;
  if (key === THEME_KEY) return THEME_VALUES.includes(raw) ? raw : null;
  if (key === BROWSER_NOTIFICATIONS_KEY) return BOOLEAN_VALUES.includes(raw) ? raw : null;
  if (key === NOTIFICATIONS_KEY || key === SAVED_SEARCHES_KEY) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    const normalized = key === NOTIFICATIONS_KEY ? normalizeNotifications(parsed) : normalizeSavedSearches(parsed);
    return normalized ? JSON.stringify(normalized) : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Merge helpers (mode: "merge"). Scalars take the incoming value; collections
// union with the existing data so nothing already on the device is lost.
// ---------------------------------------------------------------------------

function safeParseNotifications(raw) {
  try {
    const normalized = normalizeNotifications(JSON.parse(raw));
    if (normalized) return normalized;
  } catch {
    // fall through to the empty state
  }
  return { version: NOTIFICATIONS_VERSION, snapshot: {}, events: [], followedIds: [], chainCursors: {} };
}

const eventDedupeKey = (event) =>
  JSON.stringify({ ...event, read: undefined, receivedAt: undefined });

function mergeNotifications(currentRaw, incomingRaw) {
  const current = safeParseNotifications(currentRaw);
  const incoming = safeParseNotifications(incomingRaw);

  const followedIds = [...current.followedIds];
  const seenFollowed = new Set(followedIds);
  for (const id of incoming.followedIds) {
    if (!seenFollowed.has(id)) {
      seenFollowed.add(id);
      followedIds.push(id);
    }
  }

  const seenEvents = new Set(current.events.map(eventDedupeKey));
  const addedEvents = [];
  for (const event of incoming.events) {
    const dedupe = eventDedupeKey(event);
    if (seenEvents.has(dedupe)) continue;
    seenEvents.add(dedupe);
    addedEvents.push(event);
  }
  const events = [...current.events, ...addedEvents]
    .sort((a, b) => (Date.parse(b?.receivedAt) || 0) - (Date.parse(a?.receivedAt) || 0))
    .slice(0, NOTIFICATIONS_MAX_EVENTS);

  return JSON.stringify({
    version: NOTIFICATIONS_VERSION,
    snapshot: { ...incoming.snapshot, ...current.snapshot },
    events,
    followedIds,
    chainCursors: { ...incoming.chainCursors, ...current.chainCursors },
  });
}

const searchNameKey = (name) => String(name).toLocaleLowerCase();

function mergeSavedSearches(storage, incomingRaw) {
  let current = [];
  try {
    current = listSavedSearches({ storage });
  } catch {
    current = [];
  }
  let incoming = [];
  try {
    incoming = sanitizeItems(JSON.parse(incomingRaw)?.items);
  } catch {
    incoming = [];
  }

  const seenIds = new Set(current.map((item) => item.id));
  const seenNames = new Set(current.map((item) => searchNameKey(item.name)));
  const merged = [...current];
  let added = 0;
  for (const item of incoming) {
    if (merged.length >= MAX_SAVED_SEARCHES) break;
    const nameKey = searchNameKey(item.name);
    if (seenIds.has(item.id) || seenNames.has(nameKey)) continue;
    seenIds.add(item.id);
    seenNames.add(nameKey);
    merged.push(item);
    added += 1;
  }
  return { raw: JSON.stringify({ version: SAVED_SEARCHES_VERSION, items: merged }), added };
}

/**
 * Compute the raw value to write for one allowlisted key under the given mode.
 * @returns {{ value: string, added?: number, addedFollowed?: number, addedEvents?: number }}
 */
function mergedValue(storage, key, canonicalRaw, mode) {
  if (mode !== "merge" || !MERGE_KEYS.has(key)) return { value: canonicalRaw };
  if (key === SAVED_SEARCHES_KEY) {
    const { raw, added } = mergeSavedSearches(storage, canonicalRaw);
    return { value: raw, added };
  }
  // NOTIFICATIONS_KEY
  let currentRaw = null;
  try {
    currentRaw = storage?.getItem?.(NOTIFICATIONS_KEY) ?? null;
  } catch {
    currentRaw = null;
  }
  const current = safeParseNotifications(currentRaw);
  const incoming = safeParseNotifications(canonicalRaw);
  const beforeFollowed = current.followedIds.length;
  const beforeEvents = new Set(current.events.map(eventDedupeKey));
  const merged = JSON.parse(mergeNotifications(currentRaw, canonicalRaw));
  const addedFollowed = merged.followedIds.length - beforeFollowed;
  const addedEvents = merged.events.filter((e) => !beforeEvents.has(eventDedupeKey(e))).length;
  return { value: JSON.stringify(merged), addedFollowed, addedEvents };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a backup object containing only allowlisted preference keys.
 * @param {Storage | null | undefined} storage
 * @param {{ now?: Date | string | number }} [opts]
 * @returns {{ app: string, version: number, createdAt: string, data: Record<string, string> }}
 */
export function exportBackup(storage, { now = new Date() } = {}) {
  /** @type {Record<string, string>} */
  const data = {};
  for (const key of BACKUP_KEYS) {
    try {
      const value = storage?.getItem?.(key);
      if (typeof value === "string") data[key] = value;
    } catch {
      // Unreadable key: skip it rather than fail the whole export.
    }
  }
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    createdAt: new Date(now).toISOString(),
    data,
  };
}

/**
 * Parse and validate a backup file without touching storage.
 * @param {string | object} json - raw file text or an already-parsed backup object
 * @returns {{ ok: boolean, backup?: object, error?: string }}
 */
export function inspectBackup(json) {
  const isString = typeof json === "string";
  if (!isString && !isPlainObject(json)) return { ok: false, error: BACKUP_ERRORS.INVALID };

  const text = isString ? json : JSON.stringify(json);
  if (byteLength(text) > BACKUP_MAX_BYTES) return { ok: false, error: BACKUP_ERRORS.TOO_LARGE };

  let parsed;
  try {
    parsed = isString ? JSON.parse(text) : json;
  } catch {
    return { ok: false, error: BACKUP_ERRORS.INVALID_JSON };
  }
  if (!isPlainObject(parsed)) return { ok: false, error: BACKUP_ERRORS.INVALID_SHAPE };
  if (parsed.app !== BACKUP_APP) return { ok: false, error: BACKUP_ERRORS.WRONG_APP };
  if (parsed.version !== BACKUP_VERSION) return { ok: false, error: BACKUP_ERRORS.UNSUPPORTED_VERSION };
  if (!isPlainObject(parsed.data)) return { ok: false, error: BACKUP_ERRORS.INVALID_SHAPE };

  return {
    ok: true,
    backup: {
      app: parsed.app,
      version: parsed.version,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : "",
      data: parsed.data,
    },
  };
}

/**
 * Validate every entry of a backup against its store schema and compute the
 * value each key would receive. Performs no writes.
 * @param {Storage | null | undefined} storage - needed for merge mode
 * @param {object} backup - a backup object (from exportBackup or inspectBackup)
 * @param {{ mode?: "merge" | "replace" }} [opts]
 * @returns {{ mode: string, entries: Array<object> }}
 *   entries: { key, action: "set" | "merge" | "skip", reason?, value?, added?, addedFollowed?, addedEvents? }
 */
export function planBackupImport(storage, backup, { mode = "merge" } = {}) {
  const resolvedMode = mode === "replace" ? "replace" : "merge";
  const data = isPlainObject(backup?.data) ? backup.data : {};
  /** @type {Array<object>} */
  const entries = [];

  for (const [key, raw] of Object.entries(data)) {
    if (!BACKUP_KEYS.includes(key)) {
      entries.push({ key, action: "skip", reason: "unknown-key" });
      continue;
    }
    const canonical = canonicalize(key, raw);
    if (canonical === null) {
      entries.push({ key, action: "skip", reason: "invalid" });
      continue;
    }
    const merged = mergedValue(storage, key, canonical, resolvedMode);
    const action = resolvedMode === "merge" && MERGE_KEYS.has(key) ? "merge" : "set";
    entries.push({ key, action, ...merged });
  }

  return { mode: resolvedMode, entries };
}

/**
 * Validate then write a backup into storage.
 * @param {Storage | null | undefined} storage
 * @param {string | object} json - raw file text or a parsed backup object
 * @param {{ mode?: "merge" | "replace" }} [opts]
 * @returns {{ ok: boolean, mode?: string, error?: string, imported?: string[], results?: Array<object> }}
 */
export function importBackup(storage, json, { mode = "merge" } = {}) {
  const inspected = inspectBackup(json);
  if (!inspected.ok) return { ok: false, error: inspected.error, imported: [], results: [] };

  const plan = planBackupImport(storage, inspected.backup, { mode });
  /** @type {Array<object>} */
  const results = [];
  /** @type {string[]} */
  const imported = [];
  let failed = 0;

  for (const entry of plan.entries) {
    if (entry.action === "skip") {
      results.push({ key: entry.key, status: "skipped", reason: entry.reason });
      continue;
    }
    try {
      if (!storage) throw new Error("unavailable");
      storage.setItem(entry.key, entry.value);
      results.push({ key: entry.key, status: "imported" });
      imported.push(entry.key);
    } catch {
      failed += 1;
      results.push({ key: entry.key, status: "failed" });
    }
  }

  return {
    ok: failed === 0,
    mode: plan.mode,
    error: failed > 0 ? "WRITE_FAILED" : undefined,
    imported,
    results,
  };
}

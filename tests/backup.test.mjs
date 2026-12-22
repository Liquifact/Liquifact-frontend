import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_APP,
  BACKUP_KEYS,
  BACKUP_MAX_BYTES,
  BACKUP_VERSION,
  exportBackup,
  importBackup,
  inspectBackup,
  planBackupImport,
} from "../lib/backup.js";
import { THEME_KEY } from "../lib/theme.js";
import { BROWSER_NOTIFICATIONS_KEY } from "../lib/localData.js";
import { DEFAULT_KEY as NOTIFICATIONS_KEY } from "../lib/notifications/store.js";
import { STORAGE_KEY as SEARCHES_KEY, MAX_SAVED_SEARCHES, STORE_VERSION } from "../lib/savedSearches.js";

function memStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

const search = (id, name, query = "status=open") => ({ id, name, query, createdAt: 1700000000000 });
const searchesRaw = (items) => JSON.stringify({ version: STORE_VERSION, items });
const notificationsRaw = (overrides = {}) =>
  JSON.stringify({
    version: 1,
    snapshot: {},
    events: [],
    followedIds: [],
    chainCursors: {},
    ...overrides,
  });

function makeBackup(data, overrides = {}) {
  return { app: BACKUP_APP, version: BACKUP_VERSION, createdAt: "2026-01-01T00:00:00.000Z", data, ...overrides };
}

// ── exportBackup ────────────────────────────────────────────────────────────

test("exportBackup contains only allowlisted preference keys", () => {
  const storage = memStorage({
    [THEME_KEY]: "dark",
    [NOTIFICATIONS_KEY]: notificationsRaw({ followedIds: ["INV_1"] }),
    [SEARCHES_KEY]: searchesRaw([search("s1", "Open deals")]),
    [BROWSER_NOTIFICATIONS_KEY]: "true",
    "liquifact-txs": JSON.stringify([{ hash: "secret-tx" }]),
    "liquifact-submit-draft": JSON.stringify({ sme: "Draft SME" }),
    "wallet-account-id": "GSECRET",
    "other-app": "keep",
  });
  const backup = exportBackup(storage, { now: "2026-06-01T12:00:00Z" });

  assert.equal(backup.app, "liquifact");
  assert.equal(backup.version, BACKUP_VERSION);
  assert.equal(backup.createdAt, "2026-06-01T12:00:00.000Z");
  assert.deepEqual(Object.keys(backup.data).sort(), [...BACKUP_KEYS].sort());
  assert.equal(backup.data[THEME_KEY], "dark");
  assert.equal(backup.data[BROWSER_NOTIFICATIONS_KEY], "true");
  const serialized = JSON.stringify(backup);
  assert.ok(!serialized.includes("secret-tx"));
  assert.ok(!serialized.includes("Draft SME"));
  assert.ok(!serialized.includes("GSECRET"));
});

test("exportBackup omits missing keys and tolerates storage failures", () => {
  const storage = memStorage({ [THEME_KEY]: "light" });
  const backup = exportBackup(storage);
  assert.deepEqual(Object.keys(backup.data), [THEME_KEY]);

  const throwing = { getItem() { throw new Error("blocked"); } };
  assert.deepEqual(exportBackup(throwing).data, {});
  assert.deepEqual(exportBackup(null).data, {});
});

// ── inspectBackup ───────────────────────────────────────────────────────────

test("inspectBackup accepts a valid file", () => {
  const text = JSON.stringify(makeBackup({ [THEME_KEY]: "dark" }));
  const result = inspectBackup(text);
  assert.equal(result.ok, true);
  assert.equal(result.backup.data[THEME_KEY], "dark");
});

test("inspectBackup rejects malformed, oversize, wrong-app and wrong-version files", () => {
  assert.equal(inspectBackup("not json{").error, "INVALID_JSON");
  assert.equal(inspectBackup(42).error, "INVALID");
  assert.equal(inspectBackup("[]").error, "INVALID_SHAPE");
  assert.equal(inspectBackup(JSON.stringify({ app: "other", version: 1, data: {} })).error, "WRONG_APP");
  assert.equal(inspectBackup(JSON.stringify(makeBackup({}, { version: 99 }))).error, "UNSUPPORTED_VERSION");
  assert.equal(inspectBackup(JSON.stringify({ app: "liquifact", version: 1 })).error, "INVALID_SHAPE");
  assert.equal(inspectBackup("x".repeat(BACKUP_MAX_BYTES + 1)).error, "TOO_LARGE");
});

// ── importBackup ────────────────────────────────────────────────────────────

test("importBackup writes validated keys and reports each one", () => {
  const storage = memStorage();
  const backup = makeBackup({
    [THEME_KEY]: "dark",
    [BROWSER_NOTIFICATIONS_KEY]: "true",
    [SEARCHES_KEY]: searchesRaw([search("s1", "Open deals")]),
    "liquifact-txs": "should-never-write",
    "unknown-key": "should-never-write",
  });
  const result = importBackup(storage, JSON.stringify(backup), { mode: "replace" });

  assert.equal(result.ok, true);
  assert.equal(storage.getItem(THEME_KEY), "dark");
  assert.equal(storage.getItem(BROWSER_NOTIFICATIONS_KEY), "true");
  assert.ok(storage.getItem(SEARCHES_KEY).includes("Open deals"));
  assert.equal(storage.getItem("liquifact-txs"), null);
  assert.equal(storage.getItem("unknown-key"), null);
  const byKey = Object.fromEntries(result.results.map((r) => [r.key, r.status]));
  assert.equal(byKey[THEME_KEY], "imported");
  assert.equal(byKey["liquifact-txs"], "skipped");
  assert.equal(byKey["unknown-key"], "skipped");
});

test("malformed files are rejected without writing anything", () => {
  const storage = memStorage({ [THEME_KEY]: "light" });
  for (const bad of [
    "garbage{",
    JSON.stringify({ app: "other", version: 1, data: { [THEME_KEY]: "dark" } }),
    JSON.stringify(makeBackup({ [THEME_KEY]: "dark" }, { version: 2 })),
    JSON.stringify({ app: "liquifact", version: 1, data: "nope" }),
  ]) {
    const result = importBackup(storage, bad);
    assert.equal(result.ok, false);
  }
  assert.equal(storage.getItem(THEME_KEY), "light");
});

test("an invalid store value is skipped while valid keys still import", () => {
  const storage = memStorage();
  const result = importBackup(storage, makeBackup({
    [THEME_KEY]: "dark",
    [SEARCHES_KEY]: "{not json",
    [NOTIFICATIONS_KEY]: "also not json",
  }));
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(THEME_KEY), "dark");
  assert.equal(storage.getItem(SEARCHES_KEY), null);
  assert.equal(storage.getItem(NOTIFICATIONS_KEY), null);
  const skipped = result.results.filter((r) => r.status === "skipped").map((r) => r.key);
  assert.deepEqual(skipped.sort(), [NOTIFICATIONS_KEY, SEARCHES_KEY].sort());
});

test("merge keeps existing saved searches and adds new ones up to the limit", () => {
  const existing = Array.from({ length: MAX_SAVED_SEARCHES - 2 }, (_, i) => search(`old${i}`, `Old ${i}`));
  existing.push(search("dup", "Duplicate")); // 9 items, one slot remains
  const storage = memStorage({ [SEARCHES_KEY]: searchesRaw(existing) });

  const incoming = [
    search("dup", "duplicate"), // same name, different case -> skipped
    search("new1", "Brand new"),
    search("new2", "Another new"),
  ];
  const backup = makeBackup({ [SEARCHES_KEY]: searchesRaw(incoming) });
  const result = importBackup(storage, backup, { mode: "merge" });

  assert.equal(result.ok, true);
  const stored = JSON.parse(storage.getItem(SEARCHES_KEY));
  assert.equal(stored.items.length, MAX_SAVED_SEARCHES); // 9 old + dup-slot? -> capped at 10
  const names = stored.items.map((i) => i.name);
  assert.ok(names.includes("Old 0"));
  assert.ok(names.includes("Duplicate")); // existing kept, incoming dup skipped
  assert.ok(names.includes("Brand new")); // one slot remained -> added
  assert.ok(!names.includes("Another new")); // limit reached
});

test("replace mode overwrites saved searches with the backup", () => {
  const storage = memStorage({ [SEARCHES_KEY]: searchesRaw([search("old", "Old search")]) });
  const backup = makeBackup({ [SEARCHES_KEY]: searchesRaw([search("new", "New search")]) });
  const result = importBackup(storage, backup, { mode: "replace" });
  assert.equal(result.ok, true);
  const stored = JSON.parse(storage.getItem(SEARCHES_KEY));
  assert.deepEqual(stored.items.map((i) => i.name), ["New search"]);
});

test("merge unions followed invoices and dedupes notification events", () => {
  const eventA = { type: "status", invoiceId: "INV_1", at: "2026-01-01T00:00:00Z", receivedAt: "2026-01-01T00:00:01Z", read: false };
  const eventB = { type: "funded", invoiceId: "INV_2", at: "2026-01-02T00:00:00Z", receivedAt: "2026-01-02T00:00:01Z", read: true };
  const storage = memStorage({
    [NOTIFICATIONS_KEY]: notificationsRaw({ followedIds: ["INV_1"], events: [eventA] }),
  });
  const backup = makeBackup({
    [NOTIFICATIONS_KEY]: notificationsRaw({ followedIds: ["INV_1", "INV_2"], events: [eventA, eventB] }),
  });
  const result = importBackup(storage, backup, { mode: "merge" });
  assert.equal(result.ok, true);

  const stored = JSON.parse(storage.getItem(NOTIFICATIONS_KEY));
  assert.deepEqual(stored.followedIds.sort(), ["INV_1", "INV_2"]);
  // eventA deduped, eventB added -> 2 events
  assert.equal(stored.events.length, 2);
  const plan = planBackupImport(storage, makeBackup(backup.data), { mode: "merge" });
  const notif = plan.entries.find((e) => e.key === NOTIFICATIONS_KEY);
  assert.equal(notif.action, "merge");
});

test("planBackupImport performs no writes", () => {
  const storage = memStorage();
  const backup = makeBackup({ [THEME_KEY]: "dark" });
  const plan = planBackupImport(storage, backup, { mode: "merge" });
  assert.equal(plan.entries[0].action, "set");
  assert.equal(plan.entries[0].value, "dark");
  assert.equal(storage.getItem(THEME_KEY), null);
});

test("importBackup reports write failures without throwing", () => {
  const storage = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  const result = importBackup(storage, makeBackup({ [THEME_KEY]: "dark" }));
  assert.equal(result.ok, false);
  assert.equal(result.error, "WRITE_FAILED");
  assert.equal(result.results[0].status, "failed");
});

import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import {
  STORAGE_KEY,
  STORE_VERSION,
  MAX_ADDRESSES,
  ERRORS,
  addAddress,
  clearAddressBook,
  listAddressBook,
  normalizeLabel,
  removeAddress,
  setAddressLabel,
} from "../lib/addressBook.js";
import {
  ADDRESS_BOOK_STORAGE_KEY,
  STORAGE_KEYS,
  clearLocalData,
  describeLocalData,
} from "../lib/localData.js";

const key = (n) => Keypair.fromRawEd25519Seed(Buffer.alloc(32, n)).publicKey();

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };
}

test("rejects invalid public keys with a typed error", () => {
  const storage = memoryStorage();
  for (const bad of ["", "   ", "not-a-key", "SABC", "GABC", null, 42, {}]) {
    const result = addAddress(bad, "x", { storage });
    assert.equal(result.ok, false);
    assert.equal(result.error, ERRORS.INVALID_ADDRESS);
  }
  assert.deepEqual(listAddressBook({ storage }), []);
});

test("accepts a valid key, trims input and normalizes the label", () => {
  const storage = memoryStorage();
  const address = key(1);
  const result = addAddress(`  ${address}  `, "  Treasury   wallet  ", { storage });
  assert.equal(result.ok, true);
  assert.deepEqual(result.item, { address, label: "Treasury wallet" });
  assert.deepEqual(result.items, [{ address, label: "Treasury wallet" }]);
  assert.equal(normalizeLabel("a".repeat(80)).length, 40);
});

test("rejects duplicate keys", () => {
  const storage = memoryStorage();
  const address = key(2);
  assert.equal(addAddress(address, "one", { storage }).ok, true);
  const duplicate = addAddress(` ${address} `, "two", { storage });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.error, ERRORS.DUPLICATE);
  assert.equal(listAddressBook({ storage }).length, 1);
});

test("enforces the maximum address book size", () => {
  const storage = memoryStorage();
  for (let i = 1; i <= MAX_ADDRESSES; i += 1) {
    assert.equal(addAddress(key(i), `wallet-${i}`, { storage }).ok, true);
  }
  const overflow = addAddress(key(MAX_ADDRESSES + 1), "overflow", { storage });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.error, ERRORS.LIMIT);
  assert.equal(listAddressBook({ storage }).length, MAX_ADDRESSES);
});

test("persists a versioned payload and lists entries in insertion order", () => {
  const storage = memoryStorage();
  const a = key(3);
  const b = key(4);
  addAddress(a, "A", { storage });
  addAddress(b, "", { storage });
  const raw = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(raw.version, STORE_VERSION);
  assert.deepEqual(raw.items, [
    { address: a, label: "A" },
    { address: b, label: "" },
  ]);
  assert.deepEqual(listAddressBook({ storage }).map((item) => item.address), [a, b]);
});

test("updates labels and removes entries with NOT_FOUND for unknown keys", () => {
  const storage = memoryStorage();
  const a = key(5);
  addAddress(a, "old", { storage });
  const renamed = setAddressLabel(a, "new", { storage });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.item.label, "new");
  assert.equal(setAddressLabel(key(6), "x", { storage }).error, ERRORS.NOT_FOUND);

  const removed = removeAddress(a, { storage });
  assert.equal(removed.ok, true);
  assert.deepEqual(removed.items, []);
  assert.equal(removeAddress(a, { storage }).error, ERRORS.NOT_FOUND);
});

test("drops malformed and duplicate stored entries and tolerates corrupt storage", () => {
  const a = key(7);
  const storage = memoryStorage({
    [STORAGE_KEY]: JSON.stringify({
      version: STORE_VERSION,
      items: [
        null,
        { address: "not-a-key", label: "bad" },
        { address: a, label: "keep" },
        { address: a, label: "dupe" },
        "junk",
      ],
    }),
  });
  assert.deepEqual(listAddressBook({ storage }), [{ address: a, label: "keep" }]);

  const corrupt = memoryStorage({ [STORAGE_KEY]: "{not json" });
  assert.deepEqual(listAddressBook({ storage: corrupt }), []);

  const wrongVersion = memoryStorage({
    [STORAGE_KEY]: JSON.stringify({ version: STORE_VERSION + 1, items: [{ address: a, label: "" }] }),
  });
  assert.deepEqual(listAddressBook({ storage: wrongVersion }), []);

  const throwing = { getItem() { throw new Error("blocked"); } };
  assert.deepEqual(listAddressBook({ storage: throwing }), []);
  assert.equal(addAddress(a, "x", { storage: { setItem() { throw new Error("full"); } } }).error, ERRORS.STORAGE);
});

test("clearAddressBook empties the list", () => {
  const storage = memoryStorage();
  addAddress(key(8), "x", { storage });
  assert.deepEqual(clearAddressBook({ storage }), { ok: true, items: [] });
  assert.deepEqual(listAddressBook({ storage }), []);
});

test("address book key is registered in local data settings and cleared there", () => {
  assert.ok(STORAGE_KEYS.includes(ADDRESS_BOOK_STORAGE_KEY));
  const storage = memoryStorage();
  addAddress(key(9), "wallet", { storage });
  assert.equal(describeLocalData(storage).count, 1);
  const result = clearLocalData(storage);
  assert.equal(result.success, true);
  assert.ok(result.removed.includes(ADDRESS_BOOK_STORAGE_KEY));
  assert.deepEqual(listAddressBook({ storage }), []);
});

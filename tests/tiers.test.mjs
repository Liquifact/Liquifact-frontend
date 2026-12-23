import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadYieldTiers, previewTier } from "../lib/escrow/tiers.js";

// ── loadYieldTiers ──────────────────────────────────────────────────────────

describe("loadYieldTiers", () => {
  test("returns empty array when get_yield_tiers returns empty array", async () => {
    const call = async () => [];
    assert.deepEqual(await loadYieldTiers({ call }), []);
  });

  test("returns empty array when get_yield_tiers throws", async () => {
    const call = async () => { throw new Error("contract error"); };
    assert.deepEqual(await loadYieldTiers({ call }), []);
  });

  test("returns empty array when get_yield_tiers returns non-array", async () => {
    for (const val of [null, undefined, 42, "string", {}]) {
      const call = async () => val;
      assert.deepEqual(await loadYieldTiers({ call }), []);
    }
  });

  test("normalises snake_case field names from the contract", async () => {
    const call = async () => [{ lock_secs: 2592000, yield_bps: 1200 }];
    const tiers = await loadYieldTiers({ call });
    assert.equal(tiers.length, 1);
    assert.equal(tiers[0].lockSecs, 2592000);
    assert.equal(tiers[0].yieldBps, 1200);
  });

  test("normalises camelCase field names", async () => {
    const call = async () => [{ lockSecs: 86400, yieldBps: 900 }];
    const tiers = await loadYieldTiers({ call });
    assert.equal(tiers.length, 1);
    assert.equal(tiers[0].lockSecs, 86400);
    assert.equal(tiers[0].yieldBps, 900);
  });

  test("sorts tiers by lockSecs ascending", async () => {
    const call = async () => [
      { lock_secs: 7776000, yield_bps: 1500 },
      { lock_secs: 86400,   yield_bps: 900  },
      { lock_secs: 2592000, yield_bps: 1200 },
    ];
    const tiers = await loadYieldTiers({ call });
    assert.deepEqual(tiers.map((t) => t.lockSecs), [86400, 2592000, 7776000]);
  });

  test("filters out entries with lockSecs <= 0", async () => {
    const call = async () => [
      { lock_secs: 0,     yield_bps: 500  },
      { lock_secs: -1,    yield_bps: 600  },
      { lock_secs: 86400, yield_bps: 900  },
    ];
    const tiers = await loadYieldTiers({ call });
    assert.equal(tiers.length, 1);
    assert.equal(tiers[0].lockSecs, 86400);
  });

  test("passes contractId to the call helper", async () => {
    let seenContract;
    const call = async ({ contractId }) => { seenContract = contractId; return []; };
    await loadYieldTiers({ contractId: "CTEST1234", call });
    assert.equal(seenContract, "CTEST1234");
  });

  test("passes get_yield_tiers as the method", async () => {
    let seenMethod;
    const call = async ({ method }) => { seenMethod = method; return []; };
    await loadYieldTiers({ call });
    assert.equal(seenMethod, "get_yield_tiers");
  });

  test("passes empty args array to the call helper", async () => {
    let seenArgs;
    const call = async ({ args }) => { seenArgs = args; return []; };
    await loadYieldTiers({ call });
    assert.deepEqual(seenArgs, []);
  });
});

// ── previewTier ─────────────────────────────────────────────────────────────

describe("previewTier", () => {
  test("returns yieldBps from contract result", async () => {
    const call = async () => 1200;
    const result = await previewTier({ amountStroops: 100000000n, lockSecs: 2592000, call });
    assert.equal(result, 1200);
  });

  test("returns null when the call throws", async () => {
    const call = async () => { throw new Error("no tier"); };
    assert.equal(await previewTier({ amountStroops: 1n, lockSecs: 86400, call }), null);
  });

  test("returns null when result is non-finite", async () => {
    for (const val of [undefined, NaN, Infinity, "abc"]) {
      const call = async () => val;
      assert.equal(await previewTier({ amountStroops: 1n, lockSecs: 86400, call }), null);
    }
  });

  test("returns null when result is negative", async () => {
    const call = async () => -1;
    assert.equal(await previewTier({ amountStroops: 1n, lockSecs: 86400, call }), null);
  });

  test("returns null when contract returns null", async () => {
    const call = async () => null;
    assert.equal(await previewTier({ amountStroops: 1n, lockSecs: 86400, call }), null);
  });

  test("returns 0 for a zero yieldBps result (valid)", async () => {
    const call = async () => 0;
    assert.equal(await previewTier({ amountStroops: 1n, lockSecs: 86400, call }), 0);
  });

  test("calls preview_yield_tier with i128 amount and u64 lockSecs args", async () => {
    let seenMethod, seenArgs;
    const call = async ({ method, args }) => { seenMethod = method; seenArgs = args; return 900; };
    await previewTier({ amountStroops: 125000000n, lockSecs: 2592000, call });
    assert.equal(seenMethod, "preview_yield_tier");
    assert.equal(seenArgs.length, 2);
    // First arg is an i128 ScVal — verify its type tag
    assert.equal(seenArgs[0].type, "scvI128");
    // Second arg is a u64 ScVal — verify its type tag
    assert.equal(seenArgs[1].type, "scvU64");
  });
});

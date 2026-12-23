// Unit tests for lib/escrow/collateral.js (#1648)
// Run with: node --test tests/collateral.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadCollateral } from "../lib/escrow/collateral.js";

describe("loadCollateral", () => {
  it("returns null when the contract returns None (null)", async () => {
    const call = async () => null;
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.strictEqual(result, null);
  });

  it("returns null when the contract returns undefined", async () => {
    const call = async () => undefined;
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.strictEqual(result, null);
  });

  it("returns null for other falsy values", async () => {
    const call = async () => 0;
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.strictEqual(result, null);
  });

  it("normalises a struct with snake_case fields", async () => {
    const call = async () => ({ amount: 50000000n, asset: "USDC", recorded_at: 1700000000 });
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.deepStrictEqual(result, { amount: "50000000", asset: "USDC", recordedAt: 1700000000 });
  });

  it("normalises a struct with camelCase fields", async () => {
    const call = async () => ({ amount: "25000000", asset: "XLM", recordedAt: 1710000000 });
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.deepStrictEqual(result, { amount: "25000000", asset: "XLM", recordedAt: 1710000000 });
  });

  it("returns null when both amount and asset are missing", async () => {
    const call = async () => ({});
    const result = await loadCollateral({ contractId: "CTEST", call });
    assert.strictEqual(result, null);
  });

  it("propagates errors thrown by the call helper", async () => {
    const call = async () => { throw new Error("RPC error"); };
    await assert.rejects(() => loadCollateral({ contractId: "CTEST", call }), /RPC error/);
  });
});

/**
 * tests/fees.test.mjs
 *
 * Unit tests for lib/escrow/fees.js using node:test.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as money from "../lib/money.js";
import { loadFees, netPayout } from "../lib/escrow/fees.js";

describe("loadFees", () => {
  test("reads performance fee, protocol fee, and active fee schedule in parallel", async () => {
    const calls = [];
    const call = async ({ contractId, method, args }) => {
      calls.push({ contractId, method, args });
      if (method === "get_performance_fee_bps") return 1000;
      if (method === "get_protocol_fee_bps") return 250;
      if (method === "get_active_fee_schedule") return { id: 1, performance_fee_bps: 1000, protocol_fee_bps: 250 };
      throw new Error(`unexpected method: ${method}`);
    };

    const result = await loadFees({ contractId: "CTEST123", call });
    assert.deepEqual(result, {
      performanceFeeBps: 1000,
      protocolFeeBps: 250,
      schedule: { id: 1, performance_fee_bps: 1000, protocol_fee_bps: 250 },
    });
    assert.equal(calls.length, 3);
    assert.ok(calls.every((c) => c.contractId === "CTEST123" && Array.isArray(c.args) && c.args.length === 0));
  });

  test("falls back to null schedule when get_active_fee_schedule is unavailable", async () => {
    const call = async ({ method }) => {
      if (method === "get_performance_fee_bps") return 500;
      if (method === "get_protocol_fee_bps") return 100;
      throw new Error("missing method");
    };

    const result = await loadFees({ contractId: "CTEST123", call });
    assert.deepEqual(result, {
      performanceFeeBps: 500,
      protocolFeeBps: 100,
      schedule: null,
    });
  });

  test("rejects when get_performance_fee_bps fails", async () => {
    const call = async ({ method }) => {
      if (method === "get_performance_fee_bps") throw new Error("RPC down");
      return 0;
    };

    await assert.rejects(() => loadFees({ contractId: "CTEST123", call }), /RPC down/);
  });

  test("rejects out-of-range basis points from contract", async () => {
    const call = async ({ method }) => {
      if (method === "get_performance_fee_bps") return 15000;
      return 0;
    };

    await assert.rejects(() => loadFees({ contractId: "CTEST123", call }), RangeError);
  });
});

describe("netPayout", () => {
  test("computes exact gross, fee, and net in BigInt minor units", () => {
    // 1000 USDC at 800 bps (8%) -> 80 USDC gross interest -> 1000 bps (10%) fee = 8 USDC -> 1072 USDC net
    const res = netPayout({ amount: "1000", yieldBps: 800, performanceFeeBps: 1000, currency: "USDC" });
    assert.equal(res.gross, money.parse("1080", "USDC"));
    assert.equal(res.fee, money.parse("8", "USDC"));
    assert.equal(res.net, money.parse("1072", "USDC"));
  });

  test("zero performance fee leaves net equal to gross", () => {
    const res = netPayout({ amount: "500", yieldBps: 600, performanceFeeBps: 0, currency: "XLM" });
    assert.equal(res.gross, money.parse("530", "XLM"));
    assert.equal(res.fee, 0n);
    assert.equal(res.net, res.gross);
  });

  test("is exact to 7 decimals with half-up rounding and no float drift", () => {
    // 1234.5678901 USDC at 1234 bps:
    // principal = 12345678901n
    // grossInterest = (12345678901n * 1234n + 5000n) / 10000n = 1523456776n
    // gross = 13869135677n
    // fee at 1500 bps (15%) = (1523456776n * 1500n + 5000n) / 10000n = 228518516n
    // net = 13869135677n - 228518516n = 13640617161n
    const res = netPayout({ amount: "1234.5678901", yieldBps: 1234, performanceFeeBps: 1500, currency: "USDC" });
    assert.equal(res.gross, 13869135677n);
    assert.equal(res.fee, 228518516n);
    assert.equal(res.net, 13640617161n);
    assert.equal(money.format(res.net, "USDC", { maxFractionDigits: 7 }), "1,364.0617161 USDC");
  });

  test("rounds fee half-up at the smallest stroop", () => {
    // 1 stroop at 10000 bps -> 1 stroop interest; 5000 bps fee -> 0.5 stroop -> rounds up to 1 stroop
    const up = netPayout({ amount: "0.0000001", yieldBps: 10000, performanceFeeBps: 5000, currency: "XLM" });
    assert.equal(up.gross, 2n);
    assert.equal(up.fee, 1n);
    assert.equal(up.net, 1n);

    // 4999 bps fee -> 0.4999 stroop -> rounds down to 0
    const down = netPayout({ amount: "0.0000001", yieldBps: 10000, performanceFeeBps: 4999, currency: "XLM" });
    assert.equal(down.gross, 2n);
    assert.equal(down.fee, 0n);
    assert.equal(down.net, 2n);
  });

  test("rejects invalid performanceFeeBps", () => {
    for (const performanceFeeBps of [-1, 10001, 50.5, NaN, Infinity, "abc"]) {
      assert.throws(
        () => netPayout({ amount: "100", yieldBps: 800, performanceFeeBps, currency: "USDC" }),
        RangeError,
      );
    }
  });
});

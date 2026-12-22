import test from "node:test";
import assert from "node:assert/strict";
import { loadPosition } from "../lib/escrow/position.js";

const CONTRACT = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const INVESTOR = "GCSYKWAREGGDA7RN4UWNUUSFV3D56PXID7WOWXA5B6V4OVGR3KVTH62T";

/** Build an injected `call` from a method -> value | Error | function map. */
function makeCall(handlers = {}) {
  const calls = [];
  const call = async ({ contractId, method, args }) => {
    calls.push({ contractId, method, args });
    const handler = handlers[method];
    if (handler === undefined) return null;
    if (handler instanceof Error) throw handler;
    return typeof handler === "function" ? handler({ contractId, method, args }) : handler;
  };
  return { call, calls };
}

const COMPOSITE = {
  investor: INVESTOR,
  contribution: 25_000_000n,
  effective_yield_bps: 750,
  claim_not_before: 1_800_000_000,
  claimed: false,
  refunded: false,
  claimable_payout: 26_875_000n,
};

test("loadPosition normalises the composite InvestorPosition plus share and yield bps", async () => {
  const { call, calls } = makeCall({
    get_investor_position: COMPOSITE,
    get_investor_share_bps: 2500,
    get_investor_yield_bps: 800,
  });
  const p = await loadPosition({ contractId: CONTRACT, investor: INVESTOR, call });

  assert.equal(p.contribution, 25_000_000n);
  assert.equal(typeof p.contribution, "bigint");
  assert.equal(p.shareBps, 2500);
  assert.equal(typeof p.shareBps, "number");
  assert.equal(p.yieldBps, 800);
  assert.equal(p.claimNotBefore, 1_800_000_000);
  assert.equal(p.claimed, false);
  assert.equal(p.refunded, false);
  assert.equal(p.claimablePayout, 26_875_000n);
  assert.deepEqual(p.errors, []);
  // Composite path: no per-scalar fallback reads.
  assert.deepEqual(
    calls.map((c) => c.method).sort(),
    ["get_investor_position", "get_investor_share_bps", "get_investor_yield_bps"],
  );
  assert.ok(calls.every((c) => c.contractId === CONTRACT));
});

test("loadPosition falls back to individual getters when get_investor_position fails", async () => {
  const { call, calls } = makeCall({
    get_investor_position: new Error("unknown entrypoint"),
    get_investor_share_bps: 4000,
    get_investor_yield_bps: 900,
    get_contribution: "10000000",
    get_investor_claim_not_before: 1_700_000_000,
    is_investor_claimed: false,
    is_investor_refunded: true,
    get_claimable_payout: 0n,
  });
  const p = await loadPosition({ contractId: CONTRACT, investor: INVESTOR, call });

  assert.equal(p.contribution, 10_000_000n);
  assert.equal(p.shareBps, 4000);
  assert.equal(p.yieldBps, 900);
  assert.equal(p.claimNotBefore, 1_700_000_000);
  assert.equal(p.claimed, false);
  assert.equal(p.refunded, true);
  assert.equal(p.claimablePayout, 0n);
  assert.equal(p.errors.length, 1);
  assert.equal(p.errors[0].method, "get_investor_position");

  const methods = calls.map((c) => c.method);
  for (const m of ["get_contribution", "get_investor_claim_not_before", "is_investor_claimed", "is_investor_refunded", "get_claimable_payout"]) {
    assert.ok(methods.includes(m), `expected fallback read ${m}`);
  }
});

test("loadPosition tolerates a single failed read and keeps the rest", async () => {
  const { call } = makeCall({
    get_investor_position: COMPOSITE,
    get_investor_share_bps: new Error("HostError: boom"),
    get_investor_yield_bps: 800,
  });
  const p = await loadPosition({ contractId: CONTRACT, investor: INVESTOR, call });

  assert.equal(p.contribution, 25_000_000n);
  assert.equal(p.shareBps, 0);
  assert.equal(p.yieldBps, 800);
  assert.equal(p.errors.length, 1);
  assert.equal(p.errors[0].method, "get_investor_share_bps");
});

test("loadPosition uses the composite yield when the dedicated getter fails", async () => {
  const { call } = makeCall({
    get_investor_position: COMPOSITE,
    get_investor_share_bps: 2500,
    get_investor_yield_bps: new Error("unknown entrypoint"),
  });
  const p = await loadPosition({ contractId: CONTRACT, investor: INVESTOR, call });
  assert.equal(p.yieldBps, 750); // effective_yield_bps from InvestorPosition
  assert.equal(p.errors.length, 1);
  assert.equal(p.errors[0].method, "get_investor_yield_bps");
});

test("loadPosition returns null without an investor", async () => {
  const { call, calls } = makeCall({});
  assert.equal(await loadPosition({ contractId: CONTRACT, call }), null);
  assert.equal(calls.length, 0);
});

test("loadPosition coerces string amounts and missing fields to safe defaults", async () => {
  const { call } = makeCall({
    get_investor_position: { contribution: "5000000", effective_yield_bps: "600" },
    get_investor_share_bps: null,
    get_investor_yield_bps: 600,
  });
  const p = await loadPosition({ contractId: CONTRACT, investor: INVESTOR, call });
  assert.equal(p.contribution, 5_000_000n);
  assert.equal(p.shareBps, 0);
  assert.equal(p.yieldBps, 600);
  assert.equal(p.claimNotBefore, 0);
  assert.equal(p.claimed, false);
  assert.equal(p.claimablePayout, 0n);
});

import test from "node:test";
import assert from "node:assert/strict";
import { loadClaimState, deriveClaimUi } from "../lib/escrow/claim.js";

const CONTRACT = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const INVESTOR = "GCSYKWAREGGDA7RN4UWNUUSFV3D56PXID7WOWXA5B6V4OVGR3KVTH62T";

/** Build an injected `call` from a method -> value | Error map. */
function makeCall(handlers = {}) {
  const calls = [];
  const call = async ({ contractId, method, args }) => {
    calls.push({ contractId, method, args: args.map(String) });
    const handler = handlers[method];
    if (handler === undefined) return null;
    if (handler instanceof Error) throw handler;
    return typeof handler === "function" ? handler({ contractId, method, args }) : handler;
  };
  return { call, calls };
}

const CLAIM_STATE = {
  claimablePayout: 26_875_000n,
  principal: 25_000_000n,
  yield: 1_875_000n,
  claimed: false,
  claimableAt: 0,
};

// ── loadClaimState ──────────────────────────────────────────────────────────

test("loadClaimState reads all claim getters in parallel", async () => {
  const { call, calls } = makeCall({
    get_claimable_payout: 26_875_000n,
    preview_claim_split: { principal: 25_000_000n, yield: 1_875_000n },
    is_investor_claimed: false,
    get_investor_claim_not_before: 0,
  });
  const state = await loadClaimState({ contractId: CONTRACT, investor: INVESTOR, call });

  assert.equal(state.claimablePayout, 26_875_000n);
  assert.equal(typeof state.claimablePayout, "bigint");
  assert.equal(state.principal, 25_000_000n);
  assert.equal(state.yield, 1_875_000n);
  assert.equal(state.claimed, false);
  assert.equal(state.claimableAt, 0);
  assert.deepEqual(state.errors, []);

  // All four getters invoked on the right contract with the investor arg.
  assert.deepEqual(
    calls.map((c) => c.method).sort(),
    ["get_claimable_payout", "get_investor_claim_not_before", "is_investor_claimed", "preview_claim_split"],
  );
  assert.ok(calls.every((c) => c.contractId === CONTRACT));
});

test("loadClaimState returns null when investor or contract is missing", async () => {
  const { call } = makeCall({ get_claimable_payout: 1n });
  assert.equal(await loadClaimState({ investor: INVESTOR, call }), null);
  assert.equal(await loadClaimState({ contractId: CONTRACT, call }), null);
  assert.equal(await loadClaimState({ call }), null);
});

test("loadClaimState reports failed reads without throwing", async () => {
  const { call, calls } = makeCall({
    get_claimable_payout: new Error("rpc down"),
    preview_claim_split: { principal: 25_000_000n, yield: 1_875_000n },
    is_investor_claimed: false,
    get_investor_claim_not_before: 0,
  });
  const state = await loadClaimState({ contractId: CONTRACT, investor: INVESTOR, call });

  assert.equal(state.claimablePayout, 0n);
  assert.equal(state.principal, 25_000_000n);
  assert.equal(state.yield, 1_875_000n);
  assert.equal(state.claimed, false);
  assert.equal(state.errors.length, 1);
  assert.equal(state.errors[0].method, "get_claimable_payout");
  assert.ok(state.errors[0].message.includes("rpc down"));
  // The other getters were still attempted.
  assert.ok(calls.some((c) => c.method === "preview_claim_split"));
  assert.ok(calls.some((c) => c.method === "is_investor_claimed"));
});

test("loadClaimState normalises preview_claim_split principal and yield", async () => {
  const { call } = makeCall({
    get_claimable_payout: 26_875_000n,
    preview_claim_split: { principal: "10000000", yield: "5000000" },
    is_investor_claimed: false,
    get_investor_claim_not_before: 0,
  });
  const state = await loadClaimState({ contractId: CONTRACT, investor: INVESTOR, call });
  assert.equal(state.principal, 10_000_000n);
  assert.equal(state.yield, 5_000_000n);
});

// ── deriveClaimUi ───────────────────────────────────────────────────────────

test("deriveClaimUi: claimed position -> claimed mode", () => {
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimed: true }, 2_000_000_000);
  assert.equal(ui.mode, "claimed");
  assert.equal(ui.claimed, true);
  assert.equal(ui.claimablePayout, 26_875_000n);
});

test("deriveClaimUi: locked when now < claimableAt, with seconds remaining", () => {
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimableAt: 2_000_000_100 }, 2_000_000_000);
  assert.equal(ui.mode, "locked");
  assert.equal(ui.claimed, false);
  assert.equal(ui.secondsRemaining, 100);
  assert.equal(ui.claimableAt, 2_000_000_100);
});

test("deriveClaimUi: claimable payout unlocked -> claim mode", () => {
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimableAt: 0 }, 2_000_000_000);
  assert.equal(ui.mode, "claim");
  assert.equal(ui.claimed, false);
  assert.equal(ui.secondsRemaining, undefined);
});

test("deriveClaimUi: no claimable payout -> none mode", () => {
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimablePayout: 0n, principal: 0n, yield: 0n }, 2_000_000_000);
  assert.equal(ui.mode, "none");
  assert.equal(ui.claimed, false);
});

test("deriveClaimUi: claimed takes precedence over lock", () => {
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimed: true, claimableAt: 2_000_000_100 }, 2_000_000_000);
  assert.equal(ui.mode, "claimed");
});

test("deriveClaimUi: defaults nowSeconds to current time", () => {
  const before = Math.floor(Date.now() / 1000);
  const ui = deriveClaimUi({ ...CLAIM_STATE, claimableAt: before + 60 });
  assert.equal(ui.mode, "locked");
  assert.ok(ui.secondsRemaining > 0);
  assert.ok(ui.secondsRemaining <= 60);
});

import assert from "node:assert/strict";
import test from "node:test";
import { calculateNetWithdrawal, deriveSmeActions } from "../lib/smeActions.js";

const SME = "GSME";
const other = "GOTHER";
const readiness = {
  ready_now: true,
  funded: true,
  maturity_reached: true,
  no_legal_hold: true,
};

function derive(status, overrides = {}, connected = SME) {
  return deriveSmeActions({
    escrow: { sme_address: SME, status },
    readiness: { ...readiness, ...overrides },
    connected,
  });
}

test("deriveSmeActions hides actions from non-SME wallets using exact strkey matching", () => {
  assert.equal(derive(1, {}, other).isSme, false);
  assert.equal(derive(1, {}, `${SME} `).isSme, false);
});

test("withdraw is enabled only for the SME while escrow is funded", () => {
  assert.equal(derive(0).withdraw.enabled, false);
  assert.equal(derive(0).withdraw.reasonCode, "notFunded");
  assert.equal(derive(1).withdraw.enabled, true);
  assert.equal(derive(1).withdraw.reasonCode, null);
  assert.equal(derive(2).withdraw.enabled, false);
  assert.equal(derive(2).withdraw.reasonCode, "notFunded");
  assert.equal(derive(3).withdraw.enabled, false);
  assert.equal(derive(3).withdraw.reasonCode, "notFunded");
  assert.equal(derive(1, {}, other).withdraw.reasonCode, "notSme");
});

test("settle readiness reports every failed prerequisite", () => {
  const notFunded = derive(1, { funded: false }).settle;
  assert.deepEqual(notFunded.reason, "Invoice is not funded.");
  assert.equal(notFunded.reasonCode, "notFunded");
  assert.deepEqual(notFunded.reasonCodes, ["notFunded"]);

  const notMature = derive(1, { maturity_reached: false }).settle;
  assert.deepEqual(notMature.reason, "Maturity has not been reached.");
  assert.equal(notMature.reasonCode, "maturityNotReached");
  assert.deepEqual(notMature.reasonCodes, ["maturityNotReached"]);

  const legalHold = derive(1, { no_legal_hold: false }).settle;
  assert.deepEqual(legalHold.reason, "A legal hold is active.");
  assert.equal(legalHold.reasonCode, "legalHold");
  assert.deepEqual(legalHold.reasonCodes, ["legalHold"]);

  const multi = derive(1, { maturity_reached: false, no_legal_hold: false }).settle;
  assert.equal(multi.reasonCode, "maturityNotReached");
  assert.deepEqual(multi.reasonCodes, ["maturityNotReached", "legalHold"]);

  assert.equal(
    derive(1, { legal_hold: true, no_legal_hold: undefined }).settle.enabled,
    false,
  );
  const unavailable = derive(1, { ready_now: false }).settle;
  assert.equal(unavailable.enabled, false);
  assert.equal(unavailable.reasonCode, "readinessUnavailable");
  assert.deepEqual(unavailable.reasonCodes, ["readinessUnavailable"]);

  const notSme = derive(1, {}, other).settle;
  assert.equal(notSme.enabled, false);
  assert.equal(notSme.reasonCode, "notSme");
  assert.deepEqual(notSme.reasonCodes, ["notSme"]);

  const ready = derive(1).settle;
  assert.equal(ready.enabled, true);
  assert.equal(ready.reasonCode, null);
  assert.deepEqual(ready.reasonCodes, []);
});

test("net withdrawal uses floor rounding across protocol fee rates", () => {
  assert.equal(calculateNetWithdrawal(10_001n, 0), 10_001n);
  assert.equal(calculateNetWithdrawal(10_001n, 100), 9_900n);
  assert.equal(calculateNetWithdrawal(10_001n, 10_000), 0n);
});

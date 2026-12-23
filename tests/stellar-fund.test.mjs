import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Address, Keypair, Networks, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_ID } from "../lib/config.js";
import { toStroops, remainingStroops, formatStroops, MAX_I128 } from "../lib/stellar/amount.js";
import { buildFundTx, submitFund, prepareFund, signAndSubmit } from "../lib/stellar/fund.js";
import { SignatureCancelled, walletError } from "../lib/stellar/freighter.js";

for (const [input, expected] of [["1", 10000000n], ["0.0000001", 1n], ["12.50", 125000000n]]) {
  test(`toStroops converts ${input} exactly`, () => assert.equal(toStroops(input), expected));
}
for (const input of ["0.00000001", "-1", "1e3", "", "NaN", "1.2.3", " 1", 1, "9".repeat(40)]) {
  test(`toStroops rejects ${JSON.stringify(input)}`, () => assert.throws(() => toStroops(input)));
}
test("remaining capacity uses integer subtraction", () => {
  assert.equal(remainingStroops({ amount: "0.3", fundedAmount: "0.2" }), 1000000n);
});

const key = Keypair.random();
const investor = key.publicKey();
function fixture(overrides = {}) {
  let time = 0;
  const calls = { signatures: 0, sends: 0, polls: 0, phases: [] };
  const server = {
    getAccount: async (address) => { assert.equal(address, investor); return new Account(address, "42"); },
    prepareTransaction: async (tx) => tx,
    sendTransaction: async (tx) => { calls.sends++; return { status: "PENDING", hash: tx.hash().toString("hex") }; },
    getTransaction: async () => { calls.polls++; return { status: "SUCCESS" }; },
    ...overrides,
  };
  const sign = async (xdr, opts) => {
    calls.signatures++;
    assert.deepEqual(opts, { networkPassphrase: Networks.TESTNET, address: investor });
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    tx.sign(key);
    return { signedTxXdr: tx.toXDR(), signerAddress: investor };
  };
  return {
    calls, options: {
      investor, amountStroops: toStroops("12.50"), server, sign,
      sleep: async (ms) => { time += ms; }, now: () => time,
      onStatus: (phase) => calls.phases.push(phase)
    }
  };
}

test("fund XDR targets configured contract, investor and exact i128 amount", async () => {
  const { options } = fixture();
  const tx = await buildFundTx(options);
  const decoded = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET);
  // stellar-sdk 17 decodes XDR into plain typed objects (no accessor methods).
  const func = decoded.operations[0].func;
  assert.equal(func.type, "hostFunctionTypeInvokeContract");
  const invoke = func.invokeContract;
  assert.equal(Address.fromScAddress(invoke.contractAddress).toString(), CONTRACT_ID);
  assert.equal(invoke.functionName.toString(), "fund");
  assert.equal(scValToNative(invoke.args[0]), investor);
  assert.equal(invoke.args[1].type, "scvI128");
  assert.equal(scValToNative(invoke.args[1]), 125000000n);
});
test("builder rejects floats, zero, negative and overflow before RPC", async () => {
  for (const amountStroops of [1, 0n, -1n, MAX_I128 + 1n]) {
    await assert.rejects(buildFundTx({ investor, amountStroops, server: { getAccount: () => assert.fail("RPC") } }));
  }
});
test("simulation error is surfaced before signing", async () => {
  const { calls, options } = fixture({ prepareTransaction: async () => { throw new Error("simulation: Error(Contract, #101)"); } });
  await assert.rejects(submitFund(options), /Error\(Contract, #101\)/);
  assert.equal(calls.signatures, 0);
  assert.equal(calls.sends, 0);
});
test("user rejection stays a neutral cancellation and never submits", async () => {
  const { calls, options } = fixture();
  options.sign = async () => { throw walletError({ code: -4, message: "User declined access" }); };
  await assert.rejects(submitFund(options), SignatureCancelled);
  assert.equal(calls.sends, 0);
});
test("sendTransaction ERROR fails without polling", async () => {
  const { calls, options } = fixture({ sendTransaction: async () => ({ status: "ERROR" }) });
  await assert.rejects(submitFund(options), /submission failed/);
  assert.equal(calls.polls, 0);
});

function resultXdr(code) {
  return xdr.TransactionResult.fromXdrObject({ feeCharged: 100n, result: { code }, ext: { v: 0 } });
}

test("tx_bad_seq rebuilds with a fresh account and re-signs exactly once", async () => {
  let sequence = 42;
  const { calls, options } = fixture({
    getAccount: async (address) => { assert.equal(address, investor); return new Account(address, String(sequence)); },
    sendTransaction: async (tx) => {
      calls.sends++;
      if (calls.sends === 1) {
        sequence++;
        return { status: "ERROR", errorResult: resultXdr(-5) };
      }
      return { status: "PENDING", hash: tx.hash().toString("hex") };
    },
  });

  assert.equal((await submitFund(options)).status, "SUCCESS");
  assert.equal(calls.signatures, 2);
  assert.equal(calls.sends, 2);
  assert.equal(calls.phases.filter((phase) => phase === "Retrying with updated account…").length, 1);
});

test("non-sequence send errors and repeat bad sequences are not retried", async () => {
  let otherSends = 0;
  const other = fixture({ sendTransaction: async () => {
    otherSends++;
    return { status: "ERROR", errorResult: resultXdr(-6) };
  } });
  await assert.rejects(submitFund(other.options), /submission failed/);
  assert.equal(other.calls.signatures, 1);
  assert.equal(otherSends, 1);
  assert.equal(other.calls.phases.includes("Retrying with updated account…"), false);

  let sends = 0;
  const twice = fixture({ sendTransaction: async () => {
    sends++;
    return sends === 1 ? { status: "ERROR", errorResult: resultXdr(-5) } : { status: "ERROR", errorResult: resultXdr(-5) };
  } });
  await assert.rejects(submitFund(twice.options), /submission failed/);
  assert.equal(twice.calls.signatures, 2);
  assert.equal(sends, 2);
  assert.equal(twice.calls.phases.filter((phase) => phase === "Retrying with updated account…").length, 1);
});
for (const status of ["FAILED", "SUCCESS"]) {
  test(`poll resolves ${status} with transaction hash`, async () => {
    const { calls, options } = fixture({ getTransaction: async () => ({ status }) });
    const result = await submitFund(options);
    assert.equal(result.status, status);
    assert.match(result.hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(calls.phases, ["Preparing", "Waiting for signature", "Submitting"]);
  });
}
test("pending transaction times out after 30 seconds", async () => {
  let polls = 0;
  const { options } = fixture({ getTransaction: async () => { polls++; return { status: "NOT_FOUND" }; } });
  const result = await submitFund(options);
  assert.equal(result.status, "TIMEOUT");
  assert.equal(polls, 20);
});
test("account changes abort before submission", async () => {
  const { calls, options } = fixture();
  const sign = options.sign;
  options.sign = async (...args) => ({ ...await sign(...args), signerAddress: Keypair.random().publicKey() });
  await assert.rejects(submitFund(options), /account changed/);
  assert.equal(calls.sends, 0);
});
test("a different signed transaction cannot be submitted", async () => {
  const { calls, options } = fixture();
  options.sign = async () => ({ signerAddress: investor, signedTxXdr: (await buildFundTx({ ...options, amountStroops: 1n })).toXDR() });
  await assert.rejects(submitFund(options), /differs from/);
  assert.equal(calls.sends, 0);
});

test("lost submission acknowledgement preserves hash without retrying", async () => {
  const { options } = fixture({ sendTransaction: async () => { throw new Error("connection lost"); } });
  const result = await submitFund(options);
  assert.equal(result.status, "TIMEOUT");
  assert.match(result.hash, /^[0-9a-f]{64}$/);
});
test("temporary polling failure can still confirm", async () => {
  let polls = 0;
  const { options } = fixture({
    getTransaction: async () => {
      if (++polls === 1) throw new Error("RPC unavailable");
      return { status: "SUCCESS" };
    }
  });
  assert.equal((await submitFund(options)).status, "SUCCESS");
  assert.equal(polls, 2);
});

test("an RPC poll that never resolves cannot outlive the confirmation deadline", async () => {
  const { options } = fixture({ getTransaction: () => new Promise(() => { }) });
  let time = 0;
  options.now = () => time;
  options.sleep = async () => { time += 30_000; };
  assert.equal((await submitFund(options)).status, "TIMEOUT");
});

test("prepareFund returns { prepared, fee, minResourceFee, hash } without signing", async () => {
  const { calls, options } = fixture();
  const res = await prepareFund(options);
  assert.equal(calls.signatures, 0);
  assert.equal(calls.sends, 0);
  assert(res.prepared);
  assert(res.fee);
  assert(res.minResourceFee);
  assert.match(res.hash, /^[0-9a-f]{64}$/);
});

test("signAndSubmit signs and submits the prepared transaction", async () => {
  const { calls, options } = fixture();
  const { prepared } = await prepareFund(options);
  const result = await signAndSubmit({
    prepared,
    investor,
    sign: options.sign,
    server: options.server,
    sleep: options.sleep,
    now: options.now,
    onStatus: options.onStatus,
  });
  assert.equal(calls.signatures, 1);
  assert.equal(calls.sends, 1);
  assert.equal(result.status, "SUCCESS");
});

test("fee formatting with formatStroops displays XLM properly", () => {
  assert.equal(formatStroops("100", "XLM"), "0.00001 XLM");
  assert.equal(formatStroops("10000000", "XLM"), "1 XLM");
  assert.equal(formatStroops(100n, "XLM"), "0.00001 XLM");
});


// ── fund_with_commitment ─────────────────────────────────────────────────────

test("buildFundTx without commitmentLockSecs calls fund(investor, amount)", async () => {
  const { options } = fixture();
  const tx = await buildFundTx(options);
  const decoded = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET);
  const invoke = decoded.operations[0].func.invokeContract;
  assert.equal(invoke.functionName.toString(), "fund");
  assert.equal(invoke.args.length, 2);
});

test("buildFundTx with commitmentLockSecs calls fund_with_commitment(investor, amount, lockSecs)", async () => {
  const { options } = fixture();
  const LOCK_SECS = 2592000; // 30 days
  const tx = await buildFundTx({ ...options, commitmentLockSecs: LOCK_SECS });
  const decoded = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET);
  const invoke = decoded.operations[0].func.invokeContract;
  assert.equal(invoke.functionName.toString(), "fund_with_commitment");
  assert.equal(invoke.args.length, 3);
  // Third arg is the lock duration as u64
  assert.equal(invoke.args[2].type, "scvU64");
  assert.equal(scValToNative(invoke.args[2]), BigInt(LOCK_SECS));
});

test("prepareFund with commitmentLockSecs builds a fund_with_commitment transaction", async () => {
  const { options } = fixture();
  const LOCK_SECS = 86400; // 1 day
  const res = await prepareFund({ ...options, commitmentLockSecs: LOCK_SECS });
  assert(res.prepared);
  const decoded = TransactionBuilder.fromXDR(res.prepared.toXDR(), Networks.TESTNET);
  const invoke = decoded.operations[0].func.invokeContract;
  assert.equal(invoke.functionName.toString(), "fund_with_commitment");
  assert.equal(scValToNative(invoke.args[2]), BigInt(LOCK_SECS));
});

test("prepareFund without commitmentLockSecs still calls fund", async () => {
  const { options } = fixture();
  const res = await prepareFund(options);
  const decoded = TransactionBuilder.fromXDR(res.prepared.toXDR(), Networks.TESTNET);
  const invoke = decoded.operations[0].func.invokeContract;
  assert.equal(invoke.functionName.toString(), "fund");
  assert.equal(invoke.args.length, 2);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  Account,
  Keypair,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  rpc as SorobanRpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  calculateNetWithdrawal,
  deriveSmeActions,
  validateRepayAmount,
} from "../lib/smeActions.js";
import {
  readSmeEscrow,
  submitRepay,
  submitSmeAction,
} from "../lib/stellar/soroban.js";
import { SignatureCancelled } from "../lib/stellar/wallet/adapter.js";
import { createAdapterSigner } from "../lib/stellar/wallet/signer.js";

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

const smeKey = Keypair.random();
const smeAddress = smeKey.publicKey();
const SIMULATED_RESOURCE_FEE = "50000";

function makeSimResponse() {
  return {
    id: "sim-1",
    latestLedger: 1000,
    minResourceFee: SIMULATED_RESOURCE_FEE,
    transactionData: new SorobanDataBuilder().setResourceFee(SIMULATED_RESOURCE_FEE).build().toXDR("base64"),
    results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }],
    events: [],
  };
}

function makeSmeServer({ sendTransaction, getTransaction } = {}) {
  const calls = { sentTx: null, polls: 0 };
  const server = {
    getAccount: async (address) => {
      assert.equal(address, smeAddress);
      return new Account(address, "10");
    },
    simulateTransaction: async () => makeSimResponse(),
    sendTransaction: async (tx) => {
      calls.sentTx = tx;
      if (sendTransaction) return sendTransaction(tx);
      return { status: "PENDING", hash: Buffer.from(tx.hash()).toString("hex") };
    },
    getTransaction: async (hash) => {
      calls.polls++;
      if (getTransaction) return getTransaction(hash);
      return { status: SorobanRpc.Api.GetTransactionStatus.SUCCESS };
    },
  };
  return { calls, server };
}

function makeFakeAdapter(signTransaction, address = smeAddress) {
  return {
    id: "fake-wallet",
    name: "Fake Wallet",
    isAvailable: async () => true,
    connect: async () => address,
    getAddress: async () => address,
    getNetwork: async () => "testnet",
    signTransaction,
  };
}

test("submitSmeAction signs through the supplied adapter and normalizes object results", async () => {
  const { calls, server } = makeSmeServer();
  const adapterCalls = [];
  const adapter = makeFakeAdapter(async (xdrValue, options) => {
    adapterCalls.push({ xdrValue, options });
    const tx = TransactionBuilder.fromXDR(xdrValue, options.networkPassphrase);
    tx.sign(smeKey);
    return { signedTxXdr: tx.toXDR(), signerAddress: smeAddress };
  });

  const result = await submitSmeAction({
    contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
    source: smeAddress,
    method: "withdraw",
    networkName: "testnet",
    server,
    sign: createAdapterSigner(adapter, { address: smeAddress }),
    getNetwork: async () => "testnet",
  });

  assert.match(result.hash, /^[0-9a-f]{64}$/);
  assert.equal(adapterCalls.length, 1);
  assert.equal(adapterCalls[0].options.address, smeAddress);
  assert.ok(calls.sentTx);
  assert.equal(calls.polls, 1);
});

test("submitSmeAction rejects a mismatched adapter signerAddress before submitting", async () => {
  const { calls, server } = makeSmeServer();
  const adapter = makeFakeAdapter(async (xdrValue) => ({
    signedTxXdr: xdrValue,
    signerAddress: Keypair.random().publicKey(),
  }));

  await assert.rejects(
    submitSmeAction({
      contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
      source: smeAddress,
      method: "withdraw",
      networkName: "testnet",
      server,
      sign: createAdapterSigner(adapter, { address: smeAddress }),
      getNetwork: async () => "testnet",
    }),
    /signer mismatch|signerAddress/i,
  );
  assert.equal(calls.sentTx, null);
  assert.equal(calls.polls, 0);
});

test("submitSmeAction normalizes adapter cancellations to neutral SignatureCancelled", async () => {
  const { calls, server } = makeSmeServer();
  const adapter = makeFakeAdapter(async () => {
    throw new SignatureCancelled();
  });

  await assert.rejects(
    submitSmeAction({
      contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
      source: smeAddress,
      method: "withdraw",
      networkName: "testnet",
      server,
      sign: createAdapterSigner(adapter, { address: smeAddress }),
      getNetwork: async () => "testnet",
    }),
    (error) => {
      assert.equal(error instanceof SignatureCancelled, true);
      assert.equal(error.message, "Signature cancelled");
      return true;
    },
  );
  assert.equal(calls.sentTx, null);
  assert.equal(calls.polls, 0);
});

test("readSmeEscrow returns repaid, owed and shortfall as BigInt when getters succeed", async () => {
  const result = await readSmeEscrow({
    contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
    call: async ({ method }) => {
      if (method === "get_escrow") return { sme_address: smeAddress, status: 1, funded_amount: 1_000_000_000n };
      if (method === "get_settlement_readiness") return { ...readiness };
      if (method === "get_protocol_fee_bps") return 100;
      if (method === "get_repayment_status") return { repaid: 250_000_000n, owed: "750000000" };
      if (method === "get_settlement_shortfall") return 0;
      throw new Error(`Unexpected method ${method}`);
    },
  });

  assert.equal(typeof result.repaid, "bigint");
  assert.equal(typeof result.owed, "bigint");
  assert.equal(typeof result.shortfall, "bigint");
  assert.equal(result.repaid, 250_000_000n);
  assert.equal(result.owed, 750_000_000n);
  assert.equal(result.shortfall, 0n);
});

test("readSmeEscrow keeps failed repayment and shortfall getters non-fatal and returns null", async () => {
  const result = await readSmeEscrow({
    contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
    call: async ({ method }) => {
      if (method === "get_escrow") return { sme_address: smeAddress, status: 1 };
      if (method === "get_settlement_readiness") return { ...readiness };
      if (method === "get_protocol_fee_bps") return 100;
      if (method === "get_repayment_status") throw new Error("missing method");
      if (method === "get_settlement_shortfall") throw new Error("rpc timeout");
      return null;
    },
  });

  assert.equal(result.escrow.status, 1);
  assert.equal(result.protocolFeeBps, 100);
  assert.equal(result.repaid, null);
  assert.equal(result.owed, null);
  assert.equal(result.shortfall, null);
});

test("deriveSmeActions handles repay state and settle shortfall reason", () => {
  const short = deriveSmeActions({
    escrow: { sme_address: SME, status: 1 },
    readiness: { ...readiness, ready_now: false },
    connected: SME,
    owed: 500_000_000n,
    shortfall: 200_000_000n,
  });
  assert.equal(short.repay.enabled, true);
  assert.equal(short.repay.reasonCode, null);
  assert.equal(short.settle.enabled, false);
  assert.equal(short.settle.reasonCode, "shortfall");
  assert.deepEqual(short.settle.reasonCodes, ["shortfall"]);
  assert.equal(short.settle.reason, "Settlement pool has a shortfall.");

  const zeroShortfall = deriveSmeActions({
    escrow: { sme_address: SME, status: 1 },
    readiness: { ...readiness, ready_now: true },
    connected: SME,
    owed: 0n,
    shortfall: 0n,
  });
  assert.equal(zeroShortfall.settle.enabled, true);
  assert.deepEqual(zeroShortfall.settle.reasonCodes, []);
  assert.equal(zeroShortfall.repay.enabled, false);
  assert.equal(zeroShortfall.repay.reasonCode, "nothingOwed");
  assert.equal(zeroShortfall.repay.reason, "Nothing is owed on this escrow.");

  const nonSme = deriveSmeActions({
    escrow: { sme_address: SME, status: 1 },
    readiness,
    connected: other,
    owed: 500_000_000n,
    shortfall: 0n,
  });
  assert.equal(nonSme.repay.enabled, false);
  assert.equal(nonSme.repay.reasonCode, "notSme");
});

test("validateRepayAmount rejects >7 decimals, non-positive amounts, and amounts above owed", () => {
  assert.deepEqual(validateRepayAmount("12.3456789", 200_000_000n), {
    ok: true,
    stroops: 123_456_789n,
  });
  assert.equal(validateRepayAmount("1.12345678", 200_000_000n).errorCode, "tooManyDecimals");
  assert.equal(validateRepayAmount("25", 200_000_000n).errorCode, "exceedsOwed");
  assert.equal(validateRepayAmount("0", 200_000_000n).errorCode, "nonPositive");
  assert.equal(validateRepayAmount("", 200_000_000n).errorCode, "empty");
});

test("submitRepay builds a repay call with SME address and i128 amount", async () => {
  const { calls, server } = makeSmeServer();
  const adapter = makeFakeAdapter(async (xdrValue, options) => {
    const tx = TransactionBuilder.fromXDR(xdrValue, options.networkPassphrase);
    tx.sign(smeKey);
    return { signedTxXdr: tx.toXDR(), signerAddress: smeAddress };
  });

  const result = await submitRepay({
    contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
    source: smeAddress,
    amountStroops: 250_000_000n,
    owedStroops: 500_000_000n,
    networkName: "testnet",
    server,
    sign: createAdapterSigner(adapter, { address: smeAddress }),
    getNetwork: async () => "testnet",
    pollIntervalMs: 5,
    pollTimeoutMs: 200,
  });

  assert.equal(result.status, "confirmed");
  assert.ok(calls.sentTx);
  const op = calls.sentTx.operations[0];
  assert.equal(op.type, "invokeHostFunction");
  assert.equal(op.func.type, "hostFunctionTypeInvokeContract");
  const invokeArgs = op.func.invokeContract;
  assert.equal(invokeArgs.functionName.toString(), "repay");
  const args = invokeArgs.args;
  assert.equal(args.length, 2);
  assert.equal(args[0].type, "scvAddress");
  assert.equal(StrKey.encodeEd25519PublicKey(args[0].address.accountId.ed25519.value), smeAddress);
  assert.equal(args[1].type, "scvI128");
  assert.equal(args[1].i128.hi, 0n);
  assert.equal(args[1].i128.lo, 250_000_000n);
});

test("submitRepay rejects amounts above owedStroops before signing", async () => {
  const { calls, server } = makeSmeServer();
  let signCalled = false;
  await assert.rejects(
    submitRepay({
      contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P",
      source: smeAddress,
      amountStroops: 600_000_000n,
      owedStroops: 500_000_000n,
      networkName: "testnet",
      server,
      sign: async (xdrValue) => {
        signCalled = true;
        return xdrValue;
      },
      getNetwork: async () => "testnet",
    }),
    /exceeds the owed balance/i,
  );
  assert.equal(signCalled, false);
  assert.equal(calls.sentTx, null);
});

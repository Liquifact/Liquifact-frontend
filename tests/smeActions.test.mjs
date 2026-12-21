import assert from "node:assert/strict";
import test from "node:test";
import {
  Account,
  Keypair,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc as SorobanRpc,
  xdr,
} from "@stellar/stellar-sdk";
import { calculateNetWithdrawal, deriveSmeActions } from "../lib/smeActions.js";
import { submitSmeAction } from "../lib/stellar/soroban.js";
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
  assert.equal(derive(1).withdraw.enabled, true);
  assert.equal(derive(2).withdraw.enabled, false);
  assert.equal(derive(3).withdraw.enabled, false);
});

test("settle readiness reports every failed prerequisite", () => {
  assert.deepEqual(
    derive(1, { funded: false }).settle.reason,
    "Invoice is not funded.",
  );
  assert.deepEqual(
    derive(1, { maturity_reached: false }).settle.reason,
    "Maturity has not been reached.",
  );
  assert.deepEqual(
    derive(1, { no_legal_hold: false }).settle.reason,
    "A legal hold is active.",
  );
  assert.equal(
    derive(1, { legal_hold: true, no_legal_hold: undefined }).settle.enabled,
    false,
  );
  assert.equal(derive(1, { ready_now: false }).settle.enabled, false);
  assert.equal(derive(1).settle.enabled, true);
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
      return { status: "PENDING", hash: tx.hash().toString("hex") };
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

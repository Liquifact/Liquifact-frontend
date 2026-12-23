import assert from "node:assert/strict";
import test from "node:test";
import {
  Account,
  BASE_FEE,
  Keypair,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc as SorobanRpc,
} from "@stellar/stellar-sdk";
import { submitSmeAction } from "../lib/stellar/soroban.js";

const CONTRACT_ID = "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";
const SOURCE = Keypair.random().publicKey();
const TX_HASH = "a".repeat(64);

function makeSimulation(minResourceFee = "5000") {
  return {
    id: "sim-1",
    latestLedger: 100,
    minResourceFee,
    transactionData: new SorobanDataBuilder().build(),
    result: { auth: [], retval: nativeToScVal(null) },
  };
}

function makeStubServer(overrides = {}) {
  const captured = { simulatedTx: null, sentTx: null, getAccountCalls: 0 };
  const server = {
    async getAccount(address) {
      captured.getAccountCalls += 1;
      return new Account(address, String(10 + captured.getAccountCalls));
    },
    async simulateTransaction(tx) {
      captured.simulatedTx = tx;
      return makeSimulation("5000");
    },
    async sendTransaction(tx) {
      captured.sentTx = tx;
      return { status: "PENDING", hash: TX_HASH };
    },
    async getTransaction() {
      return { status: SorobanRpc.Api.GetTransactionStatus.SUCCESS };
    },
    ...overrides,
  };
  return { server, captured };
}

test("submitSmeAction builds with BASE_FEE, applies simulated fee, and returns confirmed", async () => {
  const { server, captured } = makeStubServer();
  let signedFee;
  const result = await submitSmeAction({
    contractId: CONTRACT_ID,
    source: SOURCE,
    method: "withdraw",
    networkName: "testnet",
    server,
    getNetwork: async () => "testnet",
    sign: async (xdr, passphrase) => {
      const tx = TransactionBuilder.fromXDR(xdr, passphrase);
      signedFee = tx.fee;
      return xdr;
    },
    pollIntervalMs: 5,
    pollTimeoutMs: 200,
  });

  assert.equal(captured.simulatedTx.fee, BASE_FEE);
  assert.equal(signedFee, String(Number(BASE_FEE) + 5000));
  assert.notEqual(signedFee, "1000000");
  assert.deepEqual(result, { hash: TX_HASH, status: "confirmed" });
});

test("submitSmeAction returns pending status on polling timeout", async () => {
  const { server } = makeStubServer({
    async getTransaction() {
      return { status: SorobanRpc.Api.GetTransactionStatus.NOT_FOUND };
    },
  });

  const result = await submitSmeAction({
    contractId: CONTRACT_ID,
    source: SOURCE,
    method: "settle",
    networkName: "testnet",
    server,
    getNetwork: async () => "testnet",
    sign: async (xdr) => xdr,
    pollIntervalMs: 5,
    pollTimeoutMs: 25,
  });

  assert.deepEqual(result, { hash: TX_HASH, status: "pending" });
});

test("submitSmeAction honours an AbortSignal during polling", async () => {
  const controller = new AbortController();
  const { server } = makeStubServer({
    async getTransaction() {
      controller.abort();
      return { status: SorobanRpc.Api.GetTransactionStatus.NOT_FOUND };
    },
  });

  await assert.rejects(
    submitSmeAction({
      contractId: CONTRACT_ID,
      source: SOURCE,
      method: "withdraw",
      networkName: "testnet",
      server,
      getNetwork: async () => "testnet",
      sign: async (xdr) => xdr,
      signal: controller.signal,
      pollIntervalMs: 50,
      pollTimeoutMs: 5_000,
    }),
    { name: "AbortError" },
  );
});

test("submitSmeAction throws on simulation contract error", async () => {
  const { server } = makeStubServer({
    async simulateTransaction() {
      return { id: "sim-err", latestLedger: 100, error: "Error(Contract, #7)" };
    },
  });

  await assert.rejects(
    submitSmeAction({
      contractId: CONTRACT_ID,
      source: SOURCE,
      method: "withdraw",
      networkName: "testnet",
      server,
      getNetwork: async () => "testnet",
      sign: async (xdr) => xdr,
    }),
    /Error\(Contract, #7\)/,
  );
});

test("submitSmeAction throws when polled transaction fails", async () => {
  const { server } = makeStubServer({
    async getTransaction() {
      return { status: SorobanRpc.Api.GetTransactionStatus.FAILED };
    },
  });

  await assert.rejects(
    submitSmeAction({
      contractId: CONTRACT_ID,
      source: SOURCE,
      method: "settle",
      networkName: "testnet",
      server,
      getNetwork: async () => "testnet",
      sign: async (xdr) => xdr,
      pollIntervalMs: 5,
      pollTimeoutMs: 200,
    }),
    /The Soroban transaction failed\./,
  );
});

test("submitSmeAction retries once on stale sequence (tx_bad_seq)", async () => {
  let sendCalls = 0;
  const { server, captured } = makeStubServer({
    async sendTransaction() {
      sendCalls += 1;
      if (sendCalls === 1) {
        return { status: "ERROR", errorResult: { code: "txBadSeq" } };
      }
      return { status: "PENDING", hash: TX_HASH };
    },
  });

  const result = await submitSmeAction({
    contractId: CONTRACT_ID,
    source: SOURCE,
    method: "withdraw",
    networkName: "testnet",
    server,
    getNetwork: async () => "testnet",
    sign: async (xdr) => xdr,
    pollIntervalMs: 5,
    pollTimeoutMs: 200,
  });

  assert.equal(sendCalls, 2);
  assert.equal(captured.getAccountCalls, 2);
  assert.deepEqual(result, { hash: TX_HASH, status: "confirmed" });
});

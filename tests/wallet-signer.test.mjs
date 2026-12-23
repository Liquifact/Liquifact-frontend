import { test } from "node:test";
import assert from "node:assert/strict";
import { SignatureCancelled } from "../lib/stellar/wallet/adapter.js";
import {
  createAdapterSigner,
  normalizeAdapterSignedResult,
  selectWalletAdapter,
} from "../lib/stellar/wallet/signer.js";

const EXPECTED = "GEXPECTEDACCOUNT";
const OTHER = "GOTHERACCOUNT";

function makeAdapter(signTransaction, overrides = {}) {
  return {
    id: "fake-wallet",
    name: "Fake Wallet",
    isAvailable: async () => true,
    connect: async () => EXPECTED,
    getAddress: async () => EXPECTED,
    getNetwork: async () => "testnet",
    signTransaction,
    ...overrides,
  };
}

test("createAdapterSigner normalizes string result and passes signing options", async () => {
  const calls = [];
  const adapter = makeAdapter(async (xdr, options) => {
    calls.push({ xdr, options });
    return "SIGNED_XDR";
  });

  const sign = createAdapterSigner(adapter, { address: EXPECTED });
  const result = await sign("RAW_XDR", "Test SDF Network ; September 2015");

  assert.equal(result, "SIGNED_XDR");
  assert.deepEqual(calls, [
    {
      xdr: "RAW_XDR",
      options: {
        networkPassphrase: "Test SDF Network ; September 2015",
        address: EXPECTED,
      },
    },
  ]);
});

test("createAdapterSigner normalizes object result and signedXdr alias", async () => {
  const adapter = makeAdapter(async () => ({
    signedTxXdr: "SIGNED_OBJECT_XDR",
    signerAddress: EXPECTED,
  }));
  const sign = createAdapterSigner(adapter, EXPECTED);
  assert.equal(await sign("RAW_XDR", "pass"), "SIGNED_OBJECT_XDR");

  assert.deepEqual(
    normalizeAdapterSignedResult(
      { signedXdr: "SIGNED_ALIAS", signerAddress: EXPECTED },
      EXPECTED,
    ),
    { signedXdr: "SIGNED_ALIAS", signedTxXdr: "SIGNED_ALIAS", signerAddress: EXPECTED },
  );
});

test("createAdapterSigner rejects a mismatched signerAddress", async () => {
  const adapter = makeAdapter(async () => ({
    signedTxXdr: "SIGNED_XDR",
    signerAddress: OTHER,
  }));
  const sign = createAdapterSigner(adapter, { address: EXPECTED });

  await assert.rejects(sign("RAW_XDR", "pass"), /signer mismatch|signerAddress/i);
});

test("createAdapterSigner rejects a result without a signed transaction", async () => {
  const adapter = makeAdapter(async () => ({ signerAddress: EXPECTED }));
  const sign = createAdapterSigner(adapter, { address: EXPECTED });

  await assert.rejects(sign("RAW_XDR", "pass"), /did not return a signed transaction/i);
});

test("createAdapterSigner normalizes cancellations to neutral SignatureCancelled", async () => {
  for (const thrown of [
    new SignatureCancelled(),
    Object.assign(new Error("User declined"), { name: "SignatureCancelled" }),
    Object.assign(new Error("Cancelled"), { userCancelled: true }),
    new Error("User rejected the request"),
  ]) {
    const adapter = makeAdapter(async () => {
      throw thrown;
    });
    const sign = createAdapterSigner(adapter, { address: EXPECTED });
    await assert.rejects(sign("RAW_XDR", "pass"), (error) => {
      assert.equal(error instanceof SignatureCancelled, true);
      assert.equal(error.message, "Signature cancelled");
      assert.equal(error.name, "SignatureCancelled");
      return true;
    });
  }
});

test("selectWalletAdapter mirrors provider adapter resolution", () => {
  const alpha = makeAdapter(async () => "A", { id: "alpha", name: "Alpha" });
  const beta = makeAdapter(async () => "B", { id: "beta", name: "Beta" });
  assert.equal(selectWalletAdapter(null), null);
  assert.equal(selectWalletAdapter({ adapters: [alpha, beta] }), alpha);
  assert.equal(selectWalletAdapter({ adapters: [alpha, beta], lastWalletId: "beta" }), beta);
  assert.equal(selectWalletAdapter({ adapters: [alpha, beta], adapter: beta }), beta);
});

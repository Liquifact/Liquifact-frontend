import {
  Address,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { KNOWN_ASSETS, NETWORK_PASSPHRASES, sacContractId } from "../lib/stellar/assets.js";
import {
  TEST_INVESTOR_ADDRESS,
  TESTNET_PASSPHRASE,
} from "./constants.mjs";

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

const TESTNET_USDC_SAC = sacContractId(KNOWN_ASSETS.testnet.USDC, NETWORK_PASSPHRASES.testnet);
const LATEST_LEDGER = 123456;
const LATEST_CLOSE_TIME = Math.floor(Date.now() / 1000);

/**
 * Build a minimal valid AccountEntry XDR for `getLedgerEntries` (used by
 * `rpc.Server.getAccount`).
 */
function buildAccountLedgerEntryXdr(address, sequence = "100") {
  const accountId = Keypair.fromPublicKey(address).xdrPublicKey();
  const entryData = xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId,
      balance: xdr.Int64.fromString("10000000000"),
      seqNum: xdr.SequenceNumber.fromString(sequence),
      numSubEntries: 1,
      inflationDest: null,
      flags: 0,
      homeDomain: "",
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: new xdr.AccountEntryExt(0),
    }),
  );
  return entryData.toXDR("base64");
}

/**
 * Build a minimal valid SorobanTransactionData XDR for `simulateTransaction`.
 */
function buildTransactionDataXdr(resourceFee = "100000") {
  const txData = new xdr.SorobanTransactionData({
    ext: new xdr.ExtensionPoint(0),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 100000,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString(resourceFee),
  });
  return txData.toXDR("base64");
}

/**
 * Extract the invoked Soroban contract function name from a transaction XDR.
 */
function extractContractFnName(txXdr) {
  try {
    const tx = TransactionBuilder.fromXDR(txXdr, TESTNET_PASSPHRASE);
    const op = tx.operations?.[0];
    const fn = op?.func;
    if (fn?.switch?.()?.name === "hostFunctionTypeInvokeContract") {
      return fn.invokeContract().functionName().toString();
    }
  } catch {
    // Fall through if XDR is not a contract invocation.
  }
  return null;
}

/**
 * Build an ScVal base64 return value for read-only escrow contract getters.
 */
function mockGetterRetval(fnName) {
  switch (fnName) {
    case "get_funding_token":
      return new Address(TESTNET_USDC_SAC).toScVal().toXDR("base64");
    case "get_escrow_summary":
      return nativeToScVal({
        escrow: {
          status: 0,
          funded_amount: 5000_0000000n,
          funding_target: 20000_0000000n,
        },
        paused: false,
        legal_hold: false,
      }).toXDR("base64");
    case "get_escrow":
      return nativeToScVal({
        status: 0,
        funded_amount: 5000_0000000n,
        funding_target: 20000_0000000n,
      }).toXDR("base64");
    case "get_min_contribution_floor":
      return nativeToScVal(10_0000000n, { type: "i128" }).toXDR("base64");
    case "get_max_per_investor_cap":
      return xdr.ScVal.scvVoid().toXDR("base64");
    case "get_remaining_funding_capacity":
      return nativeToScVal(15000_0000000n, { type: "i128" }).toXDR("base64");
    case "get_funding_deadline":
      return xdr.ScVal.scvVoid().toXDR("base64");
    case "get_contribution":
      return nativeToScVal(0n, { type: "i128" }).toXDR("base64");
    case "is_investor_refunded":
    case "get_legal_hold":
    case "is_paused":
      return nativeToScVal(false, { type: "bool" }).toXDR("base64");
    case "get_protocol_fee_bps":
      return nativeToScVal(100, { type: "u32" }).toXDR("base64");
    case "get_settlement_readiness":
      return nativeToScVal({ ready: false }).toXDR("base64");
    default:
      return xdr.ScVal.scvVoid().toXDR("base64");
  }
}

/**
 * Intercept all Stellar Soroban RPC and Horizon requests via `page.route` so
 * no request ever escapes to real Stellar infrastructure.
 *
 * @param {import("@playwright/test").Page} page
 * @param {{ investorAddress?: string, txStatus?: "SUCCESS" | "FAILED", minResourceFee?: string }} [options]
 */
export async function mockStellarRpc(page, options = {}) {
  const investorAddress = options.investorAddress || TEST_INVESTOR_ADDRESS;
  const minResourceFee = options.minResourceFee || "100000";
  const state = {
    txStatus: options.txStatus || "SUCCESS",
    calls: [],
    submittedHashes: [],
    escapedRequests: [],
  };

  // Track any external request to *.stellar.org that wasn't fulfilled by our route.
  page.on("requestfinished", (req) => {
    const url = req.url();
    if (/stellar\.org/i.test(url)) {
      const handled = state.calls.some((c) => c.url === url);
      if (!handled) {
        state.escapedRequests.push(`${req.method()} ${url}`);
      }
    }
  });

  // 1. Soroban JSON-RPC (testnet + mainnet)
  await page.route(/https:\/\/soroban-(testnet|rpc)\.stellar\.org\/?.*/, async (route) => {
    const request = route.request();
    const url = request.url();

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }

    const body = request.postDataJSON();
    const { id, method, params } = body || {};
    const respond = (result) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: CORS_HEADERS,
        body: JSON.stringify({ jsonrpc: "2.0", id, result }),
      });

    if (method === "getLedgerEntries" || method === "getAccount") {
      state.calls.push({ method, url });
      const key = params?.keys?.[0] || "";
      return respond({
        entries: [
          {
            key,
            xdr: buildAccountLedgerEntryXdr(investorAddress),
            lastModifiedLedgerSeq: LATEST_LEDGER,
            liveUntilLedgerSeq: LATEST_LEDGER + 100000,
          },
        ],
        latestLedger: LATEST_LEDGER,
      });
    }

    if (method === "simulateTransaction") {
      const fnName = extractContractFnName(params?.transaction);
      state.calls.push({ method, url, fnName });

      if (fnName === "fund") {
        return respond({
          id,
          latestLedger: LATEST_LEDGER,
          minResourceFee,
          transactionData: buildTransactionDataXdr(minResourceFee),
          results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }],
        });
      }

      return respond({
        id,
        latestLedger: LATEST_LEDGER,
        minResourceFee: "100",
        transactionData: buildTransactionDataXdr("100"),
        results: [{ auth: [], xdr: mockGetterRetval(fnName) }],
      });
    }

    if (method === "sendTransaction") {
      const tx = TransactionBuilder.fromXDR(params.transaction, TESTNET_PASSPHRASE);
      const hash = tx.hash().toString("hex");
      state.calls.push({ method, url, hash });
      state.submittedHashes.push(hash);

      return respond({
        status: "PENDING",
        hash,
        latestLedger: LATEST_LEDGER,
        latestLedgerCloseTime: String(LATEST_CLOSE_TIME),
      });
    }

    if (method === "getTransaction") {
      const hash = params?.hash;
      state.calls.push({ method, url, hash });
      return respond({
        status: state.txStatus,
        latestLedger: LATEST_LEDGER + 1,
        latestLedgerCloseTime: String(LATEST_CLOSE_TIME + 5),
        oldestLedger: LATEST_LEDGER - 1000,
        oldestLedgerCloseTime: String(LATEST_CLOSE_TIME - 5000),
        ledger: LATEST_LEDGER + 1,
        createdAt: String(LATEST_CLOSE_TIME + 2),
        applicationOrder: 1,
        feeBump: false,
      });
    }

    state.calls.push({ method: method || "unknown", url });
    return respond({});
  });

  // 2. Horizon REST API (BalanceHint account + trustline check)
  await page.route(/https:\/\/horizon(-testnet)?\.stellar\.org\/.*/, async (route) => {
    const request = route.request();
    const url = request.url();
    state.calls.push({ method: `HORIZON ${request.method()}`, url });

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: CORS_HEADERS,
      body: JSON.stringify({
        id: investorAddress,
        account_id: investorAddress,
        sequence: "100",
        subentry_count: 1,
        num_sponsoring: 0,
        num_sponsored: 0,
        balances: [
          {
            asset_type: "credit_alphanum4",
            asset_code: "USDC",
            asset_issuer: KNOWN_ASSETS.testnet.USDC.issuer,
            balance: "50000.0000000",
            limit: "1000000.0000000",
          },
          {
            asset_type: "native",
            balance: "1000.0000000",
          },
        ],
      }),
    });
  });

  return state;
}

// SME escrow reads and actions (#1372): withdraw / settle / repay via the active wallet adapter.
// Built on the shared Soroban helpers in ./rpc.js (stellar-sdk 17).
import { BASE_FEE, Contract, TransactionBuilder, rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { CONTRACT_ID, NETWORK } from "../config.js";
import { MAX_I128 } from "./amount.js";
import { addressArg, i128Arg, NETWORK_PASSPHRASES, getRpcServer, simulateCall } from "./rpc.js";
import { freighterAdapter } from "./wallet/freighter-adapter.js";
import { createAdapterSigner } from "./wallet/signer.js";
import { assertWalletNetwork } from "./networkGuard.js";
import { isBadSequence } from "./badSequence.js";
import { pollTransaction, RESULT } from "./pollTx.js";

function rpcNetwork(networkName = NETWORK) {
  return networkName === "mainnet" || networkName === "pubnet" ? "public" : networkName;
}

function toBigIntOrNull(value) {
  if (value === undefined || value === null || typeof value === "boolean") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

async function safeRead(read, method) {
  try {
    return await read(method);
  } catch {
    return null;
  }
}

function parseRepaymentStatus(status) {
  if (status === undefined || status === null) {
    return { repaid: null, owed: null };
  }
  if (Array.isArray(status)) {
    return {
      repaid: toBigIntOrNull(status[0]),
      owed: toBigIntOrNull(status[1]),
    };
  }
  if (typeof status === "object") {
    return {
      repaid: toBigIntOrNull(status.repaid ?? status.total_repaid),
      owed: toBigIntOrNull(status.owed ?? status.total_owed),
    };
  }
  return { repaid: null, owed: null };
}

/** Read-only contract call (simulation only — never signed or submitted). */
export async function simulateContractCall({ contractId = CONTRACT_ID, method, networkName = NETWORK, args = [], call = simulateCall }) {
  // @ts-expect-error pre-existing lib type error (out of scope)
  return call({ contractId, method, args, network: rpcNetwork(networkName) });
}

// @ts-expect-error pre-existing lib type error (out of scope)
export async function readSmeEscrow({ contractId = CONTRACT_ID, networkName = NETWORK, call } = {}) {
  const read = (method) => simulateContractCall({ contractId, networkName, method, call });
  const [escrow, readiness, protocolFeeBps, repaymentStatus, rawShortfall] = await Promise.all([
    read("get_escrow"),
    read("get_settlement_readiness"),
    read("get_protocol_fee_bps"),
    safeRead(read, "get_repayment_status"),
    safeRead(read, "get_settlement_shortfall"),
  ]);
  const { repaid, owed } = parseRepaymentStatus(repaymentStatus);
  const shortfall = toBigIntOrNull(rawShortfall);
  return {
    escrow,
    readiness,
    protocolFeeBps: Number(protocolFeeBps),
    repaid,
    owed,
    shortfall,
  };
}

/**
 * Build → simulate → sign with the active wallet adapter → submit → poll an
 * SME action (e.g. `withdraw`, `settle`, or `repay`) on the escrow contract.
 */
export async function submitSmeAction({
  contractId = CONTRACT_ID,
  source,
  method,
  args = [],
  networkName = NETWORK,
  server,
  sign,
  getNetwork,
  signal,
  pollIntervalMs,
  pollTimeoutMs,
}) {
  if (!source) throw new Error("A connected Stellar account is required to submit this action.");
  const signer = sign || createAdapterSigner(freighterAdapter, { address: source });
  const networkProbe = getNetwork || (() => freighterAdapter.getNetwork());
  await assertWalletNetwork({ getNetwork: networkProbe, expected: networkName });
  const network = rpcNetwork(networkName);
  // @ts-expect-error pre-existing lib type error (out of scope)
  const passphrase = NETWORK_PASSPHRASES[network] || NETWORK_PASSPHRASES.testnet;
  const rpcServer = server || getRpcServer({ network });

  for (let attempt = 0; ; attempt++) {
    const account = await rpcServer.getAccount(source);
    const transaction = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    const simulation = await rpcServer.simulateTransaction(transaction);
    if (SorobanRpc.Api.isSimulationError(simulation)) throw new Error(simulation.error);

    const prepared = SorobanRpc.assembleTransaction(transaction, simulation).build();
    const signedXdr = await signer(prepared.toXDR(), passphrase);
    const signed = TransactionBuilder.fromXDR(signedXdr, passphrase);
    const submitted = await rpcServer.sendTransaction(signed);
    if (submitted.status === "ERROR") {
      if (attempt === 0 && isBadSequence(submitted)) continue;
      throw new Error(submitted.errorResult?.toXDR?.("base64") || "Soroban rejected the transaction.");
    }

    const outcome = await pollTransaction(rpcServer, submitted.hash, {
      signal,
      intervalMs: pollIntervalMs,
      timeoutMs: pollTimeoutMs,
    });
    if (outcome === RESULT.SUCCESS) return { hash: submitted.hash, status: "confirmed" };
    if (outcome === RESULT.FAILED) throw new Error("The Soroban transaction failed.");
    return { hash: submitted.hash, status: "pending" };
  }
}

/**
 * Submit an SME escrow repayment (`repay(payer, amount)`) with `source` as the
 * payer Address and `amountStroops` as an i128 stroop amount.
 */
export async function submitRepay({
  contractId = CONTRACT_ID,
  source,
  amountStroops,
  owedStroops,
  networkName = NETWORK,
  server,
  sign,
  getNetwork,
  signal,
  pollIntervalMs,
  pollTimeoutMs,
}) {
  if (!source) throw new Error("A connected Stellar account is required to submit this action.");
  const amount = toBigIntOrNull(amountStroops);
  if (amount === null || amount <= 0n) {
    throw new Error("Repayment amount must be greater than zero.");
  }
  if (amount > MAX_I128) {
    throw new Error("Repayment amount is too large.");
  }
  if (owedStroops !== undefined && owedStroops !== null) {
    const owed = toBigIntOrNull(owedStroops);
    if (owed !== null && amount > owed) {
      throw new Error("Repayment amount exceeds the owed balance.");
    }
  }
  return submitSmeAction({
    contractId,
    source,
    method: "repay",
    args: [addressArg(source), i128Arg(amount)],
    networkName,
    server,
    sign,
    getNetwork,
    signal,
    pollIntervalMs,
    pollTimeoutMs,
  });
}

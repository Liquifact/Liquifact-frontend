// SME escrow reads and actions (#1372): withdraw / settle via the active wallet adapter.
// Built on the shared Soroban helpers in ./rpc.js (stellar-sdk 17).
import { BASE_FEE, Contract, TransactionBuilder, rpc as SorobanRpc } from "@stellar/stellar-sdk";
import { CONTRACT_ID, NETWORK } from "../config.js";
import { NETWORK_PASSPHRASES, getRpcServer, simulateCall } from "./rpc.js";
import { freighterAdapter } from "./wallet/freighter-adapter.js";
import { createAdapterSigner } from "./wallet/signer.js";
import { assertWalletNetwork } from "./networkGuard.js";
import { isBadSequence } from "./badSequence.js";
import { pollTransaction, RESULT } from "./pollTx.js";

function rpcNetwork(networkName = NETWORK) {
  return networkName === "mainnet" || networkName === "pubnet" ? "public" : networkName;
}

/** Read-only contract call (simulation only — never signed or submitted). */
export async function simulateContractCall({ contractId = CONTRACT_ID, method, networkName = NETWORK, args = [], call = simulateCall }) {
  // @ts-expect-error pre-existing lib type error (out of scope)
  return call({ contractId, method, args, network: rpcNetwork(networkName) });
}

// @ts-expect-error pre-existing lib type error (out of scope)
export async function readSmeEscrow({ contractId = CONTRACT_ID, networkName = NETWORK, call } = {}) {
  const read = (method) => simulateContractCall({ contractId, networkName, method, call });
  const [escrow, readiness, protocolFeeBps] = await Promise.all([
    read("get_escrow"),
    read("get_settlement_readiness"),
    read("get_protocol_fee_bps"),
  ]);
  return { escrow, readiness, protocolFeeBps: Number(protocolFeeBps) };
}

/**
 * Build → simulate → sign with the active wallet adapter → submit → poll an
 * SME action (e.g. `withdraw` or `settle`) on the escrow contract.
 */
export async function submitSmeAction({ contractId = CONTRACT_ID, source, method, networkName = NETWORK, server, sign, getNetwork }) {
export async function submitSmeAction({
  contractId = CONTRACT_ID,
  source,
  method,
  networkName = NETWORK,
  server,
  sign = signTransaction,
  getNetwork = getNetworkName,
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
      .addOperation(new Contract(contractId).call(method))
      .setTimeout(30)
      .build();
    const simulation = await rpcServer.simulateTransaction(transaction);
    if (SorobanRpc.Api.isSimulationError(simulation)) throw new Error(simulation.error);

  const signedXdr = await signer(prepared.toXDR(), passphrase);
    const prepared = SorobanRpc.assembleTransaction(transaction, simulation).build();
    const signedXdr = await sign(prepared.toXDR(), passphrase);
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

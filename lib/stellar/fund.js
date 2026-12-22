import { Address, BASE_FEE, Contract, nativeToScVal, TransactionBuilder } from "@stellar/stellar-sdk";
import { CONTRACT_ID } from "../config.js";
import { MAX_I128 } from "./amount.js";
import { getRpcServer, networkPassphrase } from "./rpc.js";
import { isBadSequence } from "./badSequence.js";

/** Build a u64 ScVal argument for lock duration. */
const u64Arg = (value) => nativeToScVal(BigInt(value), { type: "u64" });

// Transaction hashes are Buffers in older SDKs and Uint8Arrays in newer ones; compare as hex.
function hashHex(tx) {
  if (!tx) return "";
  if (typeof tx === "string") return tx;
  const raw = typeof tx.hash === "function" ? tx.hash() : tx;
  return Array.from(raw, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildFundTx({ contractId = CONTRACT_ID, investor, amountStroops, commitmentLockSecs, server = getRpcServer(), passphrase = networkPassphrase() }) {
  if (typeof amountStroops !== "bigint" || amountStroops <= 0n || amountStroops > MAX_I128) {
    throw new Error("Enter a positive amount within the i128 range.");
  }
  const source = await server.getAccount(investor);
  const investorVal = new Address(investor).toScVal();
  const amountVal = nativeToScVal(amountStroops, { type: "i128" });
  const op = commitmentLockSecs
    ? new Contract(contractId).call("fund_with_commitment", investorVal, amountVal, u64Arg(commitmentLockSecs))
    : new Contract(contractId).call("fund", investorVal, amountVal);
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(op)
    .setTimeout(180)
    .build();
}

/**
 * Simulate and prepare the funding transaction without opening the wallet.
 * Returns { prepared, fee, minResourceFee, hash }.
 * Pass commitmentLockSecs to invoke fund_with_commitment instead of fund.
 */
export async function prepareFund({
  contractId = CONTRACT_ID,
  investor,
  amountStroops,
  commitmentLockSecs,
  onStatus = () => { },
  server = getRpcServer(),
  passphrase = networkPassphrase(),
}) {
  onStatus("Preparing");
  const tx = await buildFundTx({ contractId, investor, amountStroops, commitmentLockSecs, server, passphrase });
  // Simulation failures propagate verbatim and must never open the signer.
  const prepared = await server.prepareTransaction(tx);
  const hash = hashHex(prepared);
  const fee = prepared.fee !== undefined ? String(prepared.fee) : "100";
  const minResourceFee = prepared.minResourceFee !== undefined ? String(prepared.minResourceFee) : fee;
  return { prepared, fee, minResourceFee, hash };
}

/**
 * Sign with wallet and submit to the Soroban RPC server, then poll for result.
 */
export async function signAndSubmit({
  prepared,
  investor,
  sign,
  onStatus = () => { },
  server = getRpcServer(),
  passphrase = networkPassphrase(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
}) {
  onStatus("Waiting for signature");
  const signed = await sign(prepared.toXDR(), { networkPassphrase: passphrase, address: investor });
  if (signed.signerAddress !== investor) throw new Error("Wallet account changed. Reconnect before funding.");
  if (!signed.signedTxXdr) throw new Error("Freighter returned no signed transaction.");
  const transaction = TransactionBuilder.fromXDR(signed.signedTxXdr, passphrase);
  if (hashHex(transaction) !== hashHex(prepared)) throw new Error("The signed transaction differs from the prepared funding transaction.");
  onStatus("Submitting");
  const hash = hashHex(transaction);
  let sent;
  try {
    sent = await server.sendTransaction(transaction);
  } catch {
    // A lost response does not prove that the network rejected the transaction.
    return { status: "TIMEOUT", hash };
  }
  if (sent.status === "ERROR") throw new Error(`Transaction submission failed${sent.errorResult ? `: ${sent.errorResult.toXDR("base64")}` : "."}`);
  if (!["PENDING", "DUPLICATE"].includes(sent.status)) throw new Error(`Transaction submission failed: ${sent.status}`);
  const deadline = now() + 30_000;
  while (now() < deadline) {
    await sleep(Math.min(1500, deadline - now()));
    let result;
    let timer;
    try {
      result = await Promise.race([
        server.getTransaction(hash),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ status: "NOT_FOUND" }), Math.max(0, deadline - now()));
        }),
      ]);
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
    if (result.status === "SUCCESS" || result.status === "FAILED") return { status: result.status, hash };
  }
  return { status: "TIMEOUT", hash };
}

/**
 * Prepare, sign and submit in one step, rebuilding once on a stale sequence number.
 */
export async function submitFund({ investor, amountStroops, sign, onStatus = () => {}, server = getRpcServer(),
  passphrase = networkPassphrase(), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now }) {
  for (let attempt = 0; ; attempt++) {
    onStatus("Preparing");
    const tx = await buildFundTx({ investor, amountStroops, server, passphrase });
    // Simulation failures propagate verbatim and must never open the signer.
    const prepared = await server.prepareTransaction(tx);
    onStatus("Waiting for signature");
    const signed = await sign(prepared.toXDR(), { networkPassphrase: passphrase, address: investor });
    if (signed.signerAddress !== investor) throw new Error("Wallet account changed. Reconnect before funding.");
    if (!signed.signedTxXdr) throw new Error("Freighter returned no signed transaction.");
    const transaction = TransactionBuilder.fromXDR(signed.signedTxXdr, passphrase);
    if (hashHex(transaction) !== hashHex(prepared)) throw new Error("The signed transaction differs from the prepared funding transaction.");
    onStatus("Submitting");
    const hash = hashHex(transaction);
    let sent;
    try { sent = await server.sendTransaction(transaction); } catch {
      // A lost response does not prove that the network rejected the transaction.
      return { status: "TIMEOUT", hash };
    }
    if (sent.status === "ERROR") {
      if (attempt === 0 && isBadSequence(sent)) {
        onStatus("Retrying with updated account…");
        continue;
      }
      const detail = sent.errorResult && typeof sent.errorResult.toXDR === "function" ? sent.errorResult.toXDR("base64") : String(sent.errorResult ?? "");
      throw new Error(`Transaction submission failed${detail ? `: ${detail}` : "."}`);
    }
    if (!["PENDING", "DUPLICATE"].includes(sent.status)) throw new Error(`Transaction submission failed: ${sent.status}`);
    const deadline = now() + 30_000;
    while (now() < deadline) {
      await sleep(Math.min(1500, deadline - now()));
      let result;
      let timer;
      try {
        result = await Promise.race([
          server.getTransaction(hash),
          new Promise((resolve) => { timer = setTimeout(() => resolve({ status: "NOT_FOUND" }), Math.max(0, deadline - now())); }),
        ]);
      } catch { continue; } finally { clearTimeout(timer); }
      if (result.status === "SUCCESS" || result.status === "FAILED") return { status: result.status, hash };
    }
    return { status: "TIMEOUT", hash };
  }
}

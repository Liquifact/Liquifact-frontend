import { isSignatureCancelled, SignatureCancelled } from "./adapter.js";

const USER_REJECTION_PATTERN = /(?:user.*(?:reject|declin|cancel)|(?:reject|declin|cancel).*user)|cancelled by user/i;

function isCancellation(error) {
  if (isSignatureCancelled(error)) return true;
  const message = typeof error === "string" ? error : error?.message;
  return typeof message === "string" && USER_REJECTION_PATTERN.test(message);
}

/**
 * Normalize any wallet cancellation into the adapter `SignatureCancelled`
 * error so every flow presents the same neutral "Signature cancelled" copy.
 *
 * @param {unknown} error
 * @returns {SignatureCancelled | null}
 */
export function normalizeAdapterCancellation(error) {
  if (!isCancellation(error)) return null;
  return new SignatureCancelled();
}

/**
 * Normalize the two supported adapter signing result shapes:
 * - a signed transaction XDR string
 * - `{ signedTxXdr, signerAddress }` (also accepts `signedXdr`)
 *
 * @param {unknown} result
 * @param {string | null} [expectedAddress]
 * @returns {{ signedTxXdr: string, signerAddress: string | null }}
 */
export function normalizeAdapterSignedResult(result, expectedAddress = null) {
  if (typeof result === "string") {
    return {
      signedTxXdr: result,
      signerAddress: expectedAddress ?? null,
    };
  }
  if (result && typeof result === "object") {
    const signedTxXdr = result.signedTxXdr ?? result.signedXdr ?? "";
    const signerAddress =
      result.signerAddress !== undefined && result.signerAddress !== null
        ? result.signerAddress
        : expectedAddress ?? null;
    return {
      ...result,
      signedTxXdr,
      signerAddress,
    };
  }
  return {
    signedTxXdr: "",
    signerAddress: expectedAddress ?? null,
  };
}

/**
 * Select the active adapter from a WalletProvider context value, mirroring
 * the provider's own resolution order when no connection is active yet.
 *
 * @param {object | null | undefined} walletContext
 */
export function selectWalletAdapter(walletContext) {
  if (!walletContext) return null;
  if (walletContext.adapter) return walletContext.adapter;
  const adapters = Array.isArray(walletContext.adapters) ? walletContext.adapters : [];
  return (
    adapters.find((item) => item.id === walletContext.walletId) ||
    adapters.find((item) => item.id === walletContext.lastWalletId) ||
    adapters[0] ||
    null
  );
}

/**
 * Turn a WalletAdapter into the `(xdr, passphrase) => Promise<string>` signer
 * expected by the Soroban/Horizon transaction helpers. The adapter result is
 * normalized to a signed XDR string and any `signerAddress` must match the
 * expected connected account.
 *
 * @param {import("./adapter.js").WalletAdapter} adapter
 * @param {{ address?: string, expectedAddress?: string } | string} [options]
 * @returns {(xdr: string, passphrase?: string) => Promise<string>}
 */
export function createAdapterSigner(adapter, options = {}) {
  if (!adapter || typeof adapter.signTransaction !== "function") {
    throw new TypeError("Wallet adapter must implement signTransaction.");
  }
  const expectedAddress =
    typeof options === "string"
      ? options
      : options?.expectedAddress ?? options?.address ?? null;
  const adapterName = adapter.name || adapter.id || "Wallet";

  return async function signWithAdapter(xdr, passphrase) {
    let result;
    try {
      result = await adapter.signTransaction(xdr, {
        ...(passphrase ? { networkPassphrase: passphrase } : {}),
        ...(expectedAddress ? { address: expectedAddress } : {}),
      });
    } catch (error) {
      const cancelled = normalizeAdapterCancellation(error);
      if (cancelled) throw cancelled;
      throw error;
    }

    const normalized = normalizeAdapterSignedResult(result, expectedAddress);
    if (
      expectedAddress &&
      normalized.signerAddress !== null &&
      normalized.signerAddress !== undefined &&
      normalized.signerAddress !== expectedAddress
    ) {
      throw new Error(
        `Wallet signer mismatch: expected ${expectedAddress}, but signerAddress ${normalized.signerAddress} signed. Wallet account changed. Reconnect and try again.`,
      );
    }
    if (typeof normalized.signedTxXdr !== "string" || !normalized.signedTxXdr) {
      throw new Error(`${adapterName} did not return a signed transaction.`);
    }
    return normalized.signedTxXdr;
  };
}

export const createWalletSigner = createAdapterSigner;
export const adapterToSigner = createAdapterSigner;
export const makeAdapterSigner = createAdapterSigner;
export const normalizeSignedResult = normalizeAdapterSignedResult;
export default createAdapterSigner;

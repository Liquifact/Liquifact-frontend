/**
 * Common Stellar wallet adapter interface.
 *
 * Every wallet integration (Freighter, Albedo, xBull, fake test adapters, etc.)
 * implements this contract so application code and hooks can connect, inspect
 * network/address state, and sign Soroban transactions without importing a
 * specific wallet SDK directly.
 *
 * @typedef {Object} SignTransactionOptions
 * @property {string} [networkPassphrase] - Stellar network passphrase for signing.
 * @property {string} [address] - Expected signer public key (G...).
 *
 * @typedef {Object} SignedTransactionResult
 * @property {string} signedTxXdr - Signed transaction envelope XDR.
 * @property {string} [signerAddress] - Public key that signed the transaction.
 *
 * @typedef {Object} WalletAdapter
 * @property {string} id - Unique lowercase wallet identifier (e.g. "freighter").
 * @property {string} name - Human-readable wallet display name (e.g. "Freighter").
 * @property {() => Promise<boolean> | boolean} isAvailable - Returns true when the wallet can be used in the current environment.
 * @property {() => Promise<string>} connect - Prompts the user to authorize access and resolves with their Stellar G-address.
 * @property {() => Promise<string | null>} getAddress - Returns the currently authorized G-address without prompting, or null.
 * @property {() => Promise<string | null>} getNetwork - Returns the active wallet network name (e.g. "testnet", "public"), or null.
 * @property {(xdr: string, options?: SignTransactionOptions) => Promise<SignedTransactionResult | string>} signTransaction - Signs a transaction XDR.
 */

export const WALLET_ADAPTER_METHODS = Object.freeze([
  "isAvailable",
  "connect",
  "getAddress",
  "getNetwork",
  "signTransaction",
]);

/**
 * Thrown when the user explicitly rejects or cancels a wallet connection or
 * transaction signing prompt. Callers should treat this as a neutral outcome
 * rather than a hard failure.
 */
export class SignatureCancelled extends Error {
  constructor(message = "Signature cancelled") {
    super(message);
    this.name = "SignatureCancelled";
  }
}

/**
 * Return true if an error represents a user-cancelled signature or access prompt.
 * Handles SignatureCancelled instances across module boundaries as well as
 * wallet errors that set `name === "SignatureCancelled"` or `userCancelled === true`.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isSignatureCancelled(error) {
  if (!error || typeof error !== "object") return false;
  return (
    error instanceof SignatureCancelled ||
    // @ts-expect-error pre-existing lib type error (out of scope)
    error.name === "SignatureCancelled" ||
    // @ts-expect-error pre-existing lib type error (out of scope)
    error.userCancelled === true
  );
}

/**
 * Validate that an object conforms to the WalletAdapter interface.
 * Throws a TypeError describing the first missing or invalid field.
 *
 * @param {unknown} adapter
 * @returns {WalletAdapter}
 */
export function validateWalletAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") {
    throw new TypeError("Wallet adapter must be an object.");
  }
  // @ts-expect-error pre-existing lib type error (out of scope)
  if (typeof adapter.id !== "string" || !adapter.id.trim()) {
    throw new TypeError("Wallet adapter must define a non-empty string `id`.");
  }
  // @ts-expect-error pre-existing lib type error (out of scope)
  if (typeof adapter.name !== "string" || !adapter.name.trim()) {
    // @ts-expect-error pre-existing lib type error (out of scope)
    throw new TypeError(`Wallet adapter "${adapter.id}" must define a non-empty string \`name\`.`);
  }
  for (const method of WALLET_ADAPTER_METHODS) {
    if (typeof adapter[method] !== "function") {
      // @ts-expect-error pre-existing lib type error (out of scope)
      throw new TypeError(`Wallet adapter "${adapter.id}" must implement function \`${method}\`.`);
    }
  }
  return /** @type {WalletAdapter} */ (adapter);
}

/**
 * Construct and validate a WalletAdapter object.
 *
 * @param {WalletAdapter} definition
 * @returns {WalletAdapter}
 */
export function createWalletAdapter(definition) {
  const validated = validateWalletAdapter({
    id: definition?.id,
    name: definition?.name,
    isAvailable: definition?.isAvailable,
    connect: definition?.connect,
    getAddress: definition?.getAddress,
    getNetwork: definition?.getNetwork,
    signTransaction: definition?.signTransaction,
  });
  return Object.freeze(validated);
}

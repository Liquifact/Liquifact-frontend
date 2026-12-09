import {
  connectFreighter,
  getNetworkName,
  getPublicKey,
  getWalletAddress,
  hasFreighter,
  isConnected,
  signWithFreighter,
} from "../freighter.js";
import { createWalletAdapter, isSignatureCancelled, SignatureCancelled } from "./adapter.js";

function normalizeCancellation(error) {
  if (isSignatureCancelled(error)) {
    return error instanceof SignatureCancelled ? error : new SignatureCancelled(error?.message);
  }
  return error;
}

/**
 * Create a WalletAdapter backed by the existing Freighter helpers in
 * `lib/stellar/freighter.js`.
 */
export function createFreighterAdapter() {
  return createWalletAdapter({
    id: "freighter",
    name: "Freighter",

    async isAvailable() {
      if (hasFreighter()) return true;
      try {
        return Boolean(await isConnected());
      } catch {
        return false;
      }
    },

    async connect() {
      try {
        return await connectFreighter();
      } catch (error) {
        throw normalizeCancellation(error);
      }
    },

    async getAddress() {
      const address = await getWalletAddress();
      if (address) return address;
      return getPublicKey();
    },

    async getNetwork() {
      return getNetworkName();
    },

    async signTransaction(xdr, options = {}) {
      try {
        return await signWithFreighter(xdr, options);
      } catch (error) {
        throw normalizeCancellation(error);
      }
    },
  });
}

export const freighterAdapter = createFreighterAdapter();
export default freighterAdapter;

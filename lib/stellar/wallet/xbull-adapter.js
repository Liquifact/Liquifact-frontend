import {
  createWalletAdapter,
  SignatureCancelled,
} from './adapter';
import { normalizeNetworkName } from '../networkGuard';

const XBULL_SDK_MODULE = '@creit.tech/xbull-wallet-connect';

let sdkPromise = null;
let cachedAddress = null;

function loadXbullSdk() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('xBull SDK is only available in the browser'));
  }
  if (!sdkPromise) {
    sdkPromise = import(/* webpackChunkName: "xbull-wallet-connect" */ XBULL_SDK_MODULE)
      .then((mod) => mod?.default ?? mod)
      .catch((err) => {
        sdkPromise = null;
        throw err;
      });
  }
  return sdkPromise;
}

function getXbullApi(sdk) {
  if (!sdk) return null;
  if (typeof sdk.getPublicKey === 'function' || typeof sdk.signTransaction === 'function') {
    return sdk;
  }
  if (typeof sdk.XBullWalletConnect === 'function') {
    return new sdk.XBullWalletConnect();
  }
  if (sdk.default) {
    return getXbullApi(sdk.default);
  }
  return null;
}

function isUserRejection(error) {
  if (!error) return false;
  const name = String(error.name || '').toLowerCase();
  const message = String(error.message || error || '').toLowerCase();
  const combined = `${name} ${message}`;
  return (
    combined.includes('reject') ||
    combined.includes('cancel') ||
    combined.includes('denied') ||
    combined.includes('declined')
  );
}

function toSignatureCancelled(error) {
  if (error instanceof SignatureCancelled) return error;
  const cancelled = new SignatureCancelled(
    error?.message || 'xBull signature request was cancelled'
  );
  if (error?.name) cancelled.name = error.name;
  return cancelled;
}

function mapXbullNetwork(network) {
  if (!network) return null;
  const raw = String(network).trim();
  const upper = raw.toUpperCase();

  if (upper === 'PUBLIC' || upper === 'MAINNET' || upper === 'PUBLIC_NETWORK') {
    return normalizeNetworkName('public');
  }
  if (upper === 'TESTNET' || upper === 'TEST' || upper === 'TEST_NETWORK') {
    return normalizeNetworkName('testnet');
  }
  if (upper === 'FUTURENET') {
    return normalizeNetworkName('futurenet');
  }
  if (upper === 'SANDBOX') {
    return normalizeNetworkName('sandbox');
  }

  return normalizeNetworkName(raw);
}

function isExtensionAvailable() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.xbull ||
        window.xBull ||
        window.xbullWallet ||
        window.xBullWallet ||
        window.__xbull__
    );
  } catch {
    return false;
  }
}

export function createXbullAdapter() {
  return createWalletAdapter({
    id: 'xbull',
    name: 'xBull',

    async isAvailable() {
      if (typeof window === 'undefined') return false;
      if (!isExtensionAvailable()) return false;
      try {
        const sdk = await loadXbullSdk();
        return Boolean(getXbullApi(sdk));
      } catch {
        return false;
      }
    },

    async connect() {
      const sdk = await loadXbullSdk();
      const api = getXbullApi(sdk);
      if (!api) {
        throw new Error('xBull SDK is not available');
      }

      try {
        let address;
        if (typeof api.getPublicKey === 'function') {
          address = await api.getPublicKey();
        } else if (typeof api.requestPublicKey === 'function') {
          address = await api.requestPublicKey();
        } else if (typeof api.connect === 'function') {
          const result = await api.connect();
          address = typeof result === 'string' ? result : result?.publicKey || result?.address;
        } else {
          throw new Error('xBull SDK does not expose a public key request method');
        }

        if (!address) {
          throw new Error('xBull did not return a public key');
        }

        cachedAddress = address;
        return address;
      } catch (error) {
        if (isUserRejection(error)) {
          throw toSignatureCancelled(error);
        }
        throw error;
      }
    },

    async getAddress() {
      if (cachedAddress) return cachedAddress;
      if (typeof window === 'undefined') return null;

      try {
        const sdk = await loadXbullSdk();
        const api = getXbullApi(sdk);
        if (!api) return null;

        let address = null;
        if (typeof api.getPublicKey === 'function') {
          address = await api.getPublicKey({ silent: true });
        } else if (typeof api.getAddress === 'function') {
          address = await api.getAddress();
        } else if (typeof api.getPublicKeySilent === 'function') {
          address = await api.getPublicKeySilent();
        }

        if (address) {
          cachedAddress = address;
          return address;
        }
        return null;
      } catch {
        return null;
      }
    },

    async getNetwork() {
      const sdk = await loadXbullSdk();
      const api = getXbullApi(sdk);
      if (!api) return null;

      try {
        let network = null;
        if (typeof api.getNetwork === 'function') {
          network = await api.getNetwork();
        } else if (typeof api.getNetworkDetails === 'function') {
          const details = await api.getNetworkDetails();
          network = details?.network || details?.networkPassphrase || details;
        } else if (typeof api.getNetworkPassphrase === 'function') {
          network = await api.getNetworkPassphrase();
        }

        if (!network) return null;
        return mapXbullNetwork(network);
      } catch (error) {
        if (isUserRejection(error)) {
          throw toSignatureCancelled(error);
        }
        throw error;
      }
    },

    async signTransaction(xdr, options = {}) {
      const sdk = await loadXbullSdk();
      const api = getXbullApi(sdk);
      if (!api) {
        throw new Error('xBull SDK is not available');
      }

      const { networkPassphrase, address, publicKey } = options;
      const signerAddress = address || publicKey || cachedAddress || null;

      try {
        let signedTxXdr;
        if (typeof api.signTransaction === 'function') {
          signedTxXdr = await api.signTransaction(xdr, {
            networkPassphrase,
            address: signerAddress,
            publicKey: signerAddress,
          });
        } else if (typeof api.sign === 'function') {
          signedTxXdr = await api.sign(xdr, {
            networkPassphrase,
            address: signerAddress,
            publicKey: signerAddress,
          });
        } else {
          throw new Error('xBull SDK does not expose a signTransaction method');
        }

        if (signedTxXdr && typeof signedTxXdr === 'object') {
          signedTxXdr = signedTxXdr.signedTxXdr || signedTxXdr.xdr || signedTxXdr.signedXdr;
        }

        if (!signedTxXdr) {
          throw new Error('xBull did not return a signed transaction');
        }

        return {
          signedTxXdr,
          signerAddress,
        };
      } catch (error) {
        if (isUserRejection(error)) {
          throw toSignatureCancelled(error);
        }
        throw error;
      }
    },
  });
}

export const xbullAdapter = createXbullAdapter();

export default xbullAdapter;
import {
  MAINNET_PASSPHRASE,
  STELLAR_RPC_URL,
  TEST_INVESTOR_ADDRESS,
  TESTNET_PASSPHRASE,
} from "./constants.mjs";

/**
 * Install a Freighter wallet stub into the page via `page.addInitScript`.
 *
 * Implements both the `@stellar/freighter-api` v6 `window.postMessage`
 * protocol (`FREIGHTER_EXTERNAL_MSG_REQUEST` / `FREIGHTER_EXTERNAL_MSG_RESPONSE`)
 * and the `window.freighterApi` surface used by `lib/stellar/freighter.js` and
 * `lib/stellar/wallet/freighter-adapter.js`.
 *
 * Switches:
 *   - `mode: "success"` (default): connects and signs transactions
 *   - `mode: "reject"`: rejects `signTransaction` with code -4 (user declined)
 *   - `mode: "wrong-network"`: reports PUBLIC/mainnet network details
 *
 * @param {import("@playwright/test").Page} page
 * @param {{ address?: string, mode?: "success" | "reject" | "wrong-network" }} [options]
 */
export async function installWalletStub(page, options = {}) {
  const initialConfig = {
    address: options.address || TEST_INVESTOR_ADDRESS,
    mode: options.mode || "success",
    testnetPassphrase: TESTNET_PASSPHRASE,
    mainnetPassphrase: MAINNET_PASSPHRASE,
    rpcUrl: STELLAR_RPC_URL,
  };

  await page.addInitScript((cfg) => {
    const state = {
      address: cfg.address,
      mode: cfg.mode,
      signRequests: [],
    };

    function currentNetwork() {
      if (state.mode === "wrong-network") {
        return {
          network: "PUBLIC",
          networkName: "PUBLIC",
          networkUrl: "https://horizon.stellar.org",
          networkPassphrase: cfg.mainnetPassphrase,
          sorobanRpcUrl: "https://soroban-rpc.stellar.org",
        };
      }
      return {
        network: "TESTNET",
        networkName: "TESTNET",
        networkUrl: "https://horizon-testnet.stellar.org",
        networkPassphrase: cfg.testnetPassphrase,
        sorobanRpcUrl: cfg.rpcUrl,
      };
    }

    function handleSign(xdr, opts) {
      state.signRequests.push({
        xdr,
        networkPassphrase: opts?.networkPassphrase ?? null,
        address: opts?.address ?? opts?.accountToSign ?? null,
      });

      if (state.mode === "reject") {
        return {
          signedTransaction: "",
          signerAddress: "",
          apiError: { code: -4, message: "User declined access" },
        };
      }

      // Stellar transaction hashes are computed over the unsigned tx body, so
      // returning the prepared XDR preserves the exact hash checked by fund.js.
      return {
        signedTransaction: xdr,
        signerAddress: state.address,
      };
    }

    // 1. @stellar/freighter-api v6 postMessage transport
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;

      const reply = (payload) => {
        window.postMessage(
          {
            source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
            messagedId: data.messageId,
            ...payload,
          },
          window.location.origin,
        );
      };

      switch (data.type) {
        case "REQUEST_CONNECTION_STATUS":
          reply({ isConnected: true });
          break;
        case "REQUEST_ALLOWED_STATUS":
        case "SET_ALLOWED_STATUS":
          reply({ isAllowed: true });
          break;
        case "REQUEST_ACCESS":
        case "REQUEST_PUBLIC_KEY":
          reply({ publicKey: state.address });
          break;
        case "REQUEST_NETWORK": {
          const net = currentNetwork();
          reply({ network: net.network, networkPassphrase: net.networkPassphrase });
          break;
        }
        case "REQUEST_NETWORK_DETAILS":
          reply({ networkDetails: currentNetwork() });
          break;
        case "SUBMIT_TRANSACTION":
          reply(handleSign(data.transactionXdr, data));
          break;
        default:
          reply({});
          break;
      }
    });

    // 2. window.freighterApi surface for legacy helpers in lib/stellar/freighter.js
    window.freighterApi = {
      isConnected: async () => ({ isConnected: true }),
      isAllowed: async () => ({ isAllowed: true }),
      requestAccess: async () => ({ address: state.address, publicKey: state.address }),
      getAddress: async () => ({ address: state.address }),
      getPublicKey: async () => state.address,
      getNetwork: async () => {
        const net = currentNetwork();
        return { network: net.network, networkPassphrase: net.networkPassphrase };
      },
      getNetworkDetails: async () => currentNetwork(),
      signTransaction: async (xdr, opts) => {
        const res = handleSign(xdr, opts);
        if (res.apiError) {
          const err = new Error(res.apiError.message);
          err.code = res.apiError.code;
          throw err;
        }
        return { signedTxXdr: res.signedTransaction, signerAddress: res.signerAddress };
      },
    };

    // 3. Test control handle
    window.__e2eWallet = {
      setMode(nextMode) {
        state.mode = nextMode;
      },
      getMode() {
        return state.mode;
      },
      getSignRequests() {
        return [...state.signRequests];
      },
      resetSignRequests() {
        state.signRequests.length = 0;
      },
    };
  }, initialConfig);

  return {
    address: initialConfig.address,
    async setMode(mode) {
      await page.evaluate((m) => window.__e2eWallet?.setMode(m), mode);
    },
    async getSignRequests() {
      return page.evaluate(() => window.__e2eWallet?.getSignRequests() ?? []);
    },
    async getSignCount() {
      const list = await this.getSignRequests();
      return list.length;
    },
  };
}

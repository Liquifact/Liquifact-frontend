// Shared by playwright.config.mjs and the specs.
export const PORT = Number(process.env.E2E_PORT || 3100);
export const BASE_URL = `http://127.0.0.1:${PORT}`;

// The app is built and started with NEXT_PUBLIC_API_URL pointing here. Nothing
// listens on this port: specs answer every request to it with page.route, and
// the server-side render falls back to the demo invoices.
export const MOCK_API_URL = "http://127.0.0.1:4010";

// Stellar Testnet endpoints intercepted by e2e/rpc-mock.mjs so no request ever
// escapes to real Stellar infrastructure.
export const STELLAR_RPC_URL = "https://soroban-testnet.stellar.org";
export const STELLAR_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";

// Valid Stellar Testnet G-address (deterministic test keypair, never holds real funds).
export const TEST_INVESTOR_ADDRESS = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
export const TEST_CONTRACT_ID = "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";
export const ONCHAIN_INVOICE_ID = "INV_E2E_CHAIN";


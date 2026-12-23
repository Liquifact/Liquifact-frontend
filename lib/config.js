export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "https://liquifact-backend.vercel.app").replace(/\/$/, "");
export const CONTRACT_ID =
  process.env.NEXT_PUBLIC_CONTRACT_ID || "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";
export const CONTRACT_INVOICE_ID = process.env.NEXT_PUBLIC_CONTRACT_INVOICE_ID || "INV_0001";
export const NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK || "testnet";

/**
 * Returns a human-readable label for the current Stellar network.
 * "public" (or any mainnet alias) maps to "Mainnet"; everything else to "Testnet".
 */
export function networkLabel(network = NETWORK) {
  return network === "public" || network === "mainnet" || network === "pubnet"
    ? "Mainnet"
    : "Testnet";
}

/**
 * Maps a configured network name to the segment stellar.expert expects.
 * Stellar's public network is called "public" by stellar.expert, while apps
 * commonly configure it as "mainnet" or "pubnet".
 */
export function explorerSegment(network = NETWORK) {
  const normalized = String(network ?? "").trim().toLowerCase();
  return normalized === "public" || normalized === "mainnet" || normalized === "pubnet"
    ? "public"
    : "testnet";
}

function explorerBaseUrl(network = NETWORK) {
  return `https://stellar.expert/explorer/${explorerSegment(network)}`;
}

export function explorerTxUrl(hash, network = NETWORK) {
  return `${explorerBaseUrl(network)}/tx/${hash}`;
}

export function explorerContractUrl(id = CONTRACT_ID, network = NETWORK) {
  return `${explorerBaseUrl(network)}/contract/${id}`;
}

export function explorerAccountUrl(address, network = NETWORK) {
  return `${explorerBaseUrl(network)}/account/${address}`;
}

export const EXPLORER_URL = explorerContractUrl(CONTRACT_ID, NETWORK);
export const API_DOCS_URL = `${API_URL}/docs`;
export const REPOS = {
  frontend: "https://github.com/Liquifact/Liquifact-frontend",
  backend: "https://github.com/Liquifact/Liquifact-backend",
  contracts: "https://github.com/Liquifact/Liquifact-contracts",
};

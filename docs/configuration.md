# Environment Variable Configuration Reference

This document is the **single authoritative reference** for every environment variable used in the LiquiFact frontend. All variables listed here are reflected in [`.env.local.example`](../.env.local.example).

> **Security note:** All variables prefixed with `NEXT_PUBLIC_` are inlined by Next.js at build time and sent to the browser. Never store secrets (API keys, database credentials, private keys) in `NEXT_PUBLIC_*` variables.

---

## Variable Reference

| Variable | Purpose | Default | Accepted Values | Consuming Module(s) |
|---|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | Base URL for the LiquiFact backend REST API. All invoice and data fetch calls are routed through this URL. | `https://liquifact-backend.vercel.app` | Any valid absolute URL (e.g. `https://api.liqufact.io`) | `lib/config.js` |
| `NEXT_PUBLIC_CONTRACT_ID` | Stellar contract ID for the main invoice escrow. Must be a valid strkey starting with `C` and 56 characters long. | `CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P` | Valid Stellar contract ID (strkey) | `lib/config.js` |
| `NEXT_PUBLIC_CONTRACT_INVOICE_ID` | Default invoice ID for single-escrow deployments. Used when no registry entry matches. | `INV_0001` | String invoice identifier | `lib/config.js` |
| `NEXT_PUBLIC_STELLAR_NETWORK` | Stellar network identifier. Controls which Horizon RPC endpoints and network passphrases are used. | `testnet` | `testnet` | `lib/config.js`, `lib/stellar/networks.js` |
| `NEXT_PUBLIC_STELLAR_RPC_URL` | Single Soroban RPC endpoint URL. If comma-separated multiple URLs are provided, the first healthy endpoint is used (failover pool). | Falls back to `https://soroban-testnet.stellar.org` (testnet) or `https://soroban-rpc.stellar.org` (public/mainnet/pubnet) | Valid RPC URL, comma-separated list for failover pools | `lib/stellar/endpoints.js` |
| `NEXT_PUBLIC_SOROBAN_RPC_URL` | Alternative Soroban RPC endpoint URL. Shares the same failover-pool behavior as `NEXT_PUBLIC_STELLAR_RPC_URL`. | Falls back to `https://soroban-testnet.stellar.org` (testnet) or `https://soroban-rpc.stellar.org` (public/mainnet/pubnet) | Valid RPC URL, comma-separated list for failover pools | `lib/stellar/endpoints.js` |
| `SOROBAN_RPC_URL` | Raw Soroban RPC URL (without `NEXT_PUBLIC_` prefix), also read by Node.js code. | Falls back to `https://soroban-testnet.stellar.org` (testnet) or `https://soroban-rpc.stellar.org` (public/mainnet/pubnet) | Valid RPC URL, comma-separated list for failover pools | `lib/stellar/endpoints.js` |
| `NEXT_PUBLIC_HORIZON_URL` | Horizon URL for the Stellar network. If comma-separated multiple URLs are provided, the first healthy endpoint is used (failover pool). | Falls back to `https://horizon-testnet.stellar.org` (testnet) or `https://horizon.stellar.org` (public/mainnet/pubnet) | Valid Horizon URL, comma-separated list for failover pools | `lib/stellar/endpoints.js` |
| `CSP_REPORT_URI` | Custom URI where CSP violations are sent. When unset, violations go to `/api/csp-report` in report-only mode or are omitted otherwise. | `/api/csp-report` (effective default when `NEXT_PUBLIC_CSP_REPORT_ONLY=1`) | Valid URL path or absolute URL | `proxy.js`, `lib/security/csp.js` |
| `CSP_REPORT_TO` | Report-To group name for the CSP `report-to` directive. When set, the `report-to` header is included. | *unset* (no `report-to` directive) | String report group name | `proxy.js`, `lib/security/csp.js` |
| `NEXT_PUBLIC_CSP_REPORT_ONLY` | When set to `"1"`, the app sends `Content-Security-Policy-Report-Only` instead of `Content-Security-Policy`, enabling a gradual rollout. | *unset* (empty/false) | `"1"` enables report-only mode; any other value or unset disables it | `proxy.js`, `lib/security/csp.js` |
| `NEXT_PUBLIC_SITE_URL` | Canonical base URL of the frontend site. Used for SEO metadata, Open Graph tags, sitemap generation, and robots.txt. | `https://liquifact-frontend.vercel.app` | Any valid absolute URL (e.g. `https://app.liquifact.io`) | `app/layout.js`, `app/robots.js`, `lib/seo.js`, `app/sitemap.js` |
| `NEXT_PUBLIC_ESCROW_REGISTRY` | JSON map of `{ [invoiceId]: contractId }` for multi-escrow deployments. Allows mapping multiple invoice IDs to their respective escrow contract IDs. | `{}` (empty object) | Valid JSON object, e.g. `{"INV_0002":"CDQ..."}` | `lib/escrow/registry.js` |

---

## Variable Details

### `NEXT_PUBLIC_API_URL`

- **Type:** URL string
- **Default:** `https://liquifact-backend.vercel.app`
- **Accepted values:** Any valid absolute URL (e.g. `https://api.liqufact.io`)
- **Module:** `lib/config.js`

  ```js
  export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "https://liquifact-backend.vercel.app").replace(/\/$/, "");
  ```

- **Required:** Optional. Without this variable the app falls back to `https://liquifact-backend.vercel.app`, which is correct for the public deployment but should be changed to point at your own production API.

### `NEXT_PUBLIC_CONTRACT_ID`

- **Type:** Strkey string
- **Default:** `CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P`
- **Accepted values:** Valid Stellar contract ID (strkey starting with `C`, exactly 56 characters, RFC 4648 Base32 alphabet `A-Z` and `2-7`)
- **Module:** `lib/config.js`

  ```js
  export const CONTRACT_ID =
    process.env.NEXT_PUBLIC_CONTRACT_ID || "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";
  ```

- **Required:** Optional. Change this if you are deploying a different escrow contract.

### `NEXT_PUBLIC_CONTRACT_INVOICE_ID`

- **Type:** String
- **Default:** `INV_0001`
- **Accepted values:** String invoice identifier
- **Module:** `lib/config.js`

  ```js
  export const CONTRACT_INVOICE_ID = process.env.NEXT_PUBLIC_CONTRACT_INVOICE_ID || "INV_0001";
  ```

- **Required:** Optional. Override if your default invoice ID differs from `INV_0001`.

### `NEXT_PUBLIC_STELLAR_NETWORK`

- **Type:** Enum string
- **Default:** `testnet`
- **Accepted values:** `testnet` — use the testnet Stellar network; `public` — alias for mainnet
- **Module:** `lib/config.js`, `lib/stellar/networks.js`

  ```js
  export const NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK || "testnet";
  export const CONFIGURED_NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK || "testnet";
  ```

- **Required:** Optional. Set to `testnet` during development and `public` for mainnet deployments.

### `NEXT_PUBLIC_STELLAR_RPC_URL` / `NEXT_PUBLIC_SOROBAN_RPC_URL` / `SOROBAN_RPC_URL`

- **Type:** URL string (comma-separated list accepted for failover pools)
- **Default:** 
  - testnet: `https://soroban-testnet.stellar.org`
  - public/mainnet/pubnet: `https://soroban-rpc.stellar.org`
- **Accepted values:** Single valid RPC URL, or a comma-separated pool of URLs. Example:
  ```
  NEXT_PUBLIC_STELLAR_RPC_URL=https://rpc-primary.example,https://rpc-backup.example
  ```
- **Module:** `lib/stellar/endpoints.js`

  ```js
  const ENDPOINT_ENV_KEYS = {
    rpc: ["NEXT_PUBLIC_STELLAR_RPC_URL", "NEXT_PUBLIC_SOROBAN_RPC_URL", "SOROBAN_RPC_URL"],
    horizon: ["NEXT_PUBLIC_HORIZON_URL"],
  };
  ```

- **Failover behavior:** The `getEndpoints("rpc")` function reads these env vars in order. The first one with a non-empty value is used as the endpoint pool. If none are set, the `DEFAULT_ENDPOINTS.rpc.[network]` is used. Cooling-down failed endpoints are skipped, and the next healthy endpoint in the pool is selected.

### `NEXT_PUBLIC_HORIZON_URL`

- **Type:** URL string (comma-separated list accepted for failover pools)
- **Default:** 
  - testnet: `https://horizon-testnet.stellar.org`
  - public/mainnet/pubnet: `https://horizon.stellar.org`
- **Accepted values:** Single valid Horizon URL, or a comma-separated pool of URLs. Example:
  ```
  NEXT_PUBLIC_HORIZON_URL=https://horizon-primary.example,https://horizon-backup.example
  ```
- **Module:** `lib/stellar/endpoints.js`

  ```js
  ENDPOINT_ENV_KEYS.horizon = ["NEXT_PUBLIC_HORIZON_URL"];
  ```

- **Failover behavior:** Same pattern as RPC endpoints — first configured value wins, otherwise defaults per network, with cooling-down failover support.

### `CSP_REPORT_URI`

- **Type:** URL string
- **Effective default:** `/api/csp-report` (when `NEXT_PUBLIC_CSP_REPORT_ONLY=1`)
- **Accepted values:** Valid URL path (e.g. `/api/csp-report`) or absolute URL
- **Module:** `proxy.js`, `lib/security/csp.js`

  ```js
  // proxy.js
  const reportUri = process.env.CSP_REPORT_URI || process.env.NEXT_PUBLIC_CSP_REPORT_URI;

  // lib/security/csp.js
  const isReportOnly = reportOnly ?? process.env.NEXT_PUBLIC_CSP_REPORT_ONLY === "1";
  const effectiveReportUri = reportUri || (isReportOnly ? DEFAULT_CSP_REPORT_URI : undefined);
  ```

- When `NEXT_PUBLIC_CSP_REPORT_ONLY=1` and `CSP_REPORT_URI` is unset, violations are sent to `/api/csp-report`.
- When `CSP_REPORT_URI` is set explicitly, it takes precedence over the default.

### `CSP_REPORT_TO`

- **Type:** String
- **Default:** *unset* (no `report-to` directive generated)
- **Accepted values:** String report group name
- **Module:** `proxy.js`, `lib/security/csp.js`

  ```js
  // proxy.js
  const reportTo = process.env.CSP_REPORT_TO || process.env.NEXT_PUBLIC_CSP_REPORT_TO;

  // lib/security/csp.js
  if (reportTo) {
    directives.push(`report-to ${reportTo}`);
  }
  ```

- When set, the generated CSP header includes a `report-to <group-name>` directive, enabling the browser's report-to infrastructure.

### `NEXT_PUBLIC_CSP_REPORT_ONLY`

- **Type:** Boolean flag (string "1")
- **Default:** *unset* (false)
- **Accepted values:** `"1"` enables report-only mode; any other value or unset disables it
- **Module:** `proxy.js`, `lib/security/csp.js`

  ```js
  // proxy.js
  const reportOnly = process.env.NEXT_PUBLIC_CSP_REPORT_ONLY === "1";

  // lib/security/csp.js
  const isReportOnly = reportOnly ?? process.env.NEXT_PUBLIC_CSP_REPORT_ONLY === "1";
  ```

- When set to `"1"`, the app sends `Content-Security-Policy-Report-Only` header instead of `Content-Security-Policy`, allowing you to monitor CSP violations in the browser console without enforcing the policy.

### `NEXT_PUBLIC_SITE_URL`

- **Type:** URL string
- **Default:** `https://liquifact-frontend.vercel.app`
- **Accepted values:** Any valid absolute URL (e.g. `https://app.liquifact.io`)
- **Module:** `app/layout.js`, `app/robots.js`, `lib/seo.js`, `app/sitemap.js`

  ```js
  // app/layout.js
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://liquifact-frontend.vercel.app"),

  // app/robots.js
  const BASE = process.env.NEXT_PUBLIC_SITE_URL || "https://liquifact-frontend.vercel.app";

  // lib/seo.js
  export function siteBaseUrl(rawUrl = process.env.NEXT_PUBLIC_SITE_URL) {
  export function canonicalUrl(path = "/", rawBaseUrl = process.env.NEXT_PUBLIC_SITE_URL) {
  ```

- **Required:** Optional. Without this variable SEO metadata, the sitemap, and robots.txt will reference `https://liquifact-frontend.vercel.app`, which may be incorrect in production.

### `NEXT_PUBLIC_ESCROW_REGISTRY`

- **Type:** JSON object string
- **Default:** `{}` (empty object — no extra deployments)
- **Accepted values:** Valid JSON object mapping invoice IDs to contract IDs. Example:
  ```
  NEXT_PUBLIC_ESCROW_REGISTRY={"INV_0002":"CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P"}
  ```
- **Module:** `lib/escrow/registry.js`

  ```js
  // parseRegistryJson safely handles malformed JSON (never throws)
  const extra = parseRegistryJson(env?.NEXT_PUBLIC_ESCROW_REGISTRY);
  Object.assign(deployments, extra);
  ```

- **Behavior:** The registry is merged with the default deployment `{ [defaultInvoiceId]: defaultContractId }`. Each entry `{ invoiceId: contractId }` in the registry overrides the default for that specific invoice ID. If an invoice ID exists in the registry but the contract ID is invalid, it is silently ignored.

---

## Setting Up Locally

1. Copy the example file:

   ```bash
   cp .env.local.example .env.local
   ```

2. Edit `.env.local` with your values. For local development the defaults in `.env.local.example` work without changes.

3. Restart the dev server after any change to `.env.local`:

   ```bash
   npm run dev
   ```

---

## Production Checklist

- [ ] `NEXT_PUBLIC_API_URL` points to the production API (e.g. `https://api.liqufact.io`).
- [ ] `NEXT_PUBLIC_CONTRACT_ID` points to the production escrow contract.
- [ ] `NEXT_PUBLIC_CONTRACT_INVOICE_ID` is set to your default invoice ID (or left as `INV_0001`).
- [ ] `NEXT_PUBLIC_STELLAR_NETWORK` is set to `public` for mainnet or `testnet` for staging.
- [ ] `NEXT_PUBLIC_STELLAR_RPC_URL` / `NEXT_PUBLIC_SOROBAN_RPC_URL` are configured (or rely on defaults).
- [ ] `NEXT_PUBLIC_HORIZON_URL` is configured (or relies on defaults).
- [ ] `NEXT_PUBLIC_SITE_URL` points to the production frontend (e.g. `https://app.liquifact.io`).
- [ ] `NEXT_PUBLIC_ESCROW_REGISTRY` is set if deploying multiple invoice contracts (otherwise left as `{}`).
- [ ] `NEXT_PUBLIC_CSP_REPORT_ONLY` is set to `"1"` for a gradual CSP rollout if desired.
- [ ] No secrets (private keys, database URLs, JWT secrets) are stored in `NEXT_PUBLIC_*` variables.

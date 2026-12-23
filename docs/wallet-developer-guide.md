# Wallet Developer Guide

> **See also:** [`WALLET_INTEGRATION_CONTRACT.md`](../WALLET_INTEGRATION_CONTRACT.md) — the integration contract that defines the required wire-up for real Stellar wallet SDKs.

## Overview

The Liquifact wallet subsystem is built around a single-source-of-truth React context (`WalletProvider`) that exposes state and actions to any component via the `useWallet()` hook. This guide documents the state machine, the public hook API, and the rules for integrating new wallet providers.

---

## State Machine

### States

| State | Value | Description |
|---|---|---|
| `DISCONNECTED` | `"disconnected"` | Initial state; no wallet is connected. |
| `CONNECTING` | `"connecting"` | A connection attempt is in progress; UI is locked. |
| `CONNECTED` | `"connected"` | Wallet connected successfully. `walletData` is populated. |
| `ERROR` | `"error"` | Connection attempt failed (user rejection, network error, etc.). |
| `WRONG_NETWORK` | `"wrong_network"` | Wallet is connected but on the wrong Stellar network. |
| `NO_WALLET` | `"no_wallet"` | No compatible Stellar wallet extension detected in the browser. |

### Transition Diagram

```mermaid
stateDiagram-v2
    [*] --> DISCONNECTED : initial mount (or localStorage miss)
    DISCONNECTED --> CONNECTED : localStorage rehydration (stored snapshot found)

    DISCONNECTED --> CONNECTING : connect() called
    ERROR --> CONNECTING : connect() called (retry)
    WRONG_NETWORK --> CONNECTING : connect() called (retry)

    CONNECTING --> CONNECTED : wallet accepted + correct network
    CONNECTING --> ERROR : wallet rejected / SDK threw
    CONNECTING --> WRONG_NETWORK : wallet on testnet
    CONNECTING --> NO_WALLET : no extension detected

    CONNECTED --> DISCONNECTED : disconnect() called

    NO_WALLET --> CONNECTING : connect() called (after install)
```

### Transition Triggers

| From | To | Trigger |
|---|---|---|
| `DISCONNECTED` | `CONNECTING` | User clicks **Connect Wallet** |
| `DISCONNECTED` | `CONNECTED` | Page reload with valid `localStorage` snapshot |
| `CONNECTING` | `CONNECTED` | SDK resolves with valid address + correct network |
| `CONNECTING` | `ERROR` | SDK throws or user cancels permission dialog |
| `CONNECTING` | `WRONG_NETWORK` | SDK resolves but network ≠ `"public"` |
| `CONNECTING` | `NO_WALLET` | No wallet extension found in `window` |
| `CONNECTED` | `DISCONNECTED` | User clicks **Disconnect** |
| `ERROR` | `CONNECTING` | User clicks **Retry** |
| `WRONG_NETWORK` | `CONNECTING` | User clicks **Switch Network** (retries after manual switch) |
| `NO_WALLET` | `CONNECTING` | User clicks **Install Wallet** CTA, then retries |

### Persistence Rules

Only the `CONNECTED` state is written to `localStorage` (key: `liquifact-wallet-snapshot`). All other states clear the snapshot.

```
CONNECTED    → write snapshot  { version, state, address (truncated), network }
DISCONNECTED → clear snapshot
ERROR        → clear snapshot
WRONG_NETWORK→ clear snapshot
CONNECTING   → no-op (not persisted)
NO_WALLET    → no-op (not persisted)
```

> **Security:** Never persist balances, private keys, or full signing material. The snapshot stores only the first 4 and last 6 characters of the address (e.g. `GABC...XYZ123`). Addresses starting with `S` and ≥ 56 characters long (secret keys) are rejected outright.

---

## Public Hook API — `useWallet()`

Defined in [`components/WalletProvider.jsx`](../components/WalletProvider.jsx). Must be called inside a `<WalletProvider>` tree, otherwise it throws.

```js
import { useWallet } from '@/components/WalletProvider';

const { state, walletData, connect, disconnect } = useWallet();
```

### Return Shape

```ts
{
  /** One of the WALLET_STATES string values */
  state: string;

  /**
   * Populated only in CONNECTED state.
   * balance is runtime-only and is never persisted.
   */
  walletData: {
    address: string;   // truncated Stellar G-address, e.g. "GABC...XYZ123"
    network: string;   // "public" | "testnet"
    balance?: string;  // e.g. "1,234.56 XLM" — live only, never stored
  } | null;

  /**
   * Initiate a wallet connection.
   * Returns a settled promise — never rejects; errors are
   * surfaced through the outcome field and the state machine.
   */
  connect: () => Promise<{
    outcome: 'success' | 'error' | 'wrong_network' | 'no_wallet';
    message?: string;
  }>;

  /**
   * Terminate the session, reset state to DISCONNECTED,
   * and remove the persisted snapshot.
   */
  disconnect: () => void;
}
```

### `WALLET_STATES` Constant

```js
import { WALLET_STATES } from '@/components/WalletProvider';

WALLET_STATES.DISCONNECTED   // "disconnected"
WALLET_STATES.CONNECTING     // "connecting"
WALLET_STATES.CONNECTED      // "connected"
WALLET_STATES.ERROR          // "error"
WALLET_STATES.WRONG_NETWORK  // "wrong_network"
WALLET_STATES.NO_WALLET      // "no_wallet"
```

Always compare against this constant rather than raw strings to stay in sync with future state renames.

---

## useOptionalWallet()

Called via `useOptionalWallet()` when a `WalletProvider` tree is not present (e.g. isolated renders, embeds, or static HTML pages). Falls back to `freighterAdapter` (`lib/stellar/wallet/freighter-adapter.js`) when no wallet is connected; the hook and `app/marketplace/[id]/InvoiceDetail.jsx` both use this fallback.

### When to use `useWallet()` instead

- Use `useWallet()` when your component is already mounted inside a `<WalletProvider>` tree and you need full wallet state (`state`, `walletData`, `connect`, `disconnect`).
- Use `useOptionalWallet()` when you need basic wallet connectivity without requiring a `WalletProvider` to be mounted, or when rendering outside the main app shell (e.g. help modals, embeds, static pages).
- If a `WalletProvider` is present, `useOptionalWallet()` returns its context; otherwise it returns a minimal fallback object with `freighterAdapter` as the signing method.

### Return shape

```js
{
  address: string,           // connected address or empty string
  adapter: WalletAdapter,    // Freighter adapter (or `undefined` if no adapter available)
  connecting: boolean,
  openPicker: () => {},      // opens wallet picker if multiple adapters available
  connect: async () => string, // connects via Freighter, resolves with address
  getNetwork: async () => string | null, // returns network name
  getAddress: async () => string | null, // returns current address
  signTransaction: (xdr, options) => Promise<SignedTransactionResult>,
  walletName: string | null, // e.g. "Freighter" or `null`
}
```

> **Note:** The fallback adapter only implements `signTransaction` via Freighter; advanced wallet features (network switching, address detection beyond Freighter) require `useWallet()` inside a `WalletProvider`.

---

## useOnChainFund return values

The `useOnChainFund` hook returns the following values with one-line descriptions:

| Return value | Description |
|---|---|
| `address` | Connected wallet address (or `""` if none) |
| `connecting` | Whether a connection is in progress |
| `connect` | Initiate wallet connection (falls back to Freighter) |
| `openPicker` | Open wallet selection picker (when multiple adapters available) |
| `walletName` | Connected wallet's display name (or `null`) |
| `prepare` | Prepare and simulate a funding transaction, opening the review dialog on success |
| `confirm` | Confirm a reviewed transaction by signing and submitting it |
| `cancel` | Cancel the current review without opening the wallet |
| `fund` | Convenience function: prepare then confirm in one flow |
| `review` | Review data object (amount, escrow, fee, network) or `null` |
| `busy` | Whether a funding operation is in progress |
| `state` | Current UI state object (`phase`, `message`, `hash`, `kind`) |
| `pending` | Whether there is a pending on-chain funding transaction |

---

## Utility Exports

These helpers are exported from `WalletProvider.jsx` for use in tests and real SDK adapters:

| Function | Signature | Description |
|---|---|---|
| `truncateAddress` | `(address: string) => string` | Returns first 4 + last 6 chars with `...` in between. Safe for display and persistence. |
| `sanitizeSnapshot` | `(raw: unknown) => Snapshot \| null` | Validates a raw JSON object from storage. Rejects wrong version, non-persistable states, bad address format, and secret keys. |
| `isBrowser` | `() => boolean` | Returns `true` when `window` is defined (guards SSR code paths). |
| `readStoredSnapshot` | `() => Snapshot \| null` | Reads and sanitizes `localStorage`. Safe to call in SSR — returns `null` on the server. |
| `writeStoredSnapshot` | `(state, walletData) => void` | Writes the snapshot for `CONNECTED` state; otherwise delegates to `clearStoredSnapshot`. |
| `clearStoredSnapshot` | `() => void` | Removes `liquifact-wallet-snapshot` from storage. |

---

## Component Architecture

```
app/layout.js
└── <ToastProvider>
    └── <WalletProvider>        ← single source of truth, mounted once
        └── <NavMenu>
            └── <WalletStatusLazy>   ← next/dynamic, ssr: false
                └── <WalletStatus>   ← presentational consumer
```

- **`WalletProvider`** manages state, persistence, and toast notifications.  
- **`WalletStatusLazy`** lazy-loads `WalletStatus` with `ssr: false` to prevent "window is not defined" errors when the Stellar SDK initialises, and renders a pulse-skeleton placeholder to prevent CLS.  
- **`WalletStatus`** is a pure presentational component. It calls `useWallet()` to read state and dispatch actions. It includes an inline error banner (`role="alert"`, `aria-live="assertive"`) that persists as long as the wallet is in `ERROR` or `WRONG_NETWORK`.

---

## Error Feedback Layers

When the state machine enters `ERROR` or `WRONG_NETWORK`:

1. **Toast** — immediate, auto-dismissing notification via `ToastProvider`.  
2. **Inline banner** — persistent `role="alert"` block rendered above the wallet button until the state transitions away.  
3. **`sr-only` status region** — `role="status"` `aria-live="polite"` announces transitions to screen readers without duplicating visible text.

---

## Implementing a Real Wallet Adapter

Replace the mock `setTimeout` block in `WalletProvider.connect` with real SDK calls. The required outcome contract is:

```js
// Must resolve (never reject) with one of:
resolve({ outcome: 'success' });
resolve({ outcome: 'error',         message: 'Human-readable reason' });
resolve({ outcome: 'wrong_network', message: 'Human-readable reason' });
resolve({ outcome: 'no_wallet',     message: 'Human-readable reason' });
```

See [`WALLET_INTEGRATION_CONTRACT.md § Required Implementation`](../WALLET_INTEGRATION_CONTRACT.md#required-implementation) for the full checklist (detection, connection, network verification, error handling).

### Adapter Contract

Every wallet adapter is built with `createWalletAdapter` from [`lib/stellar/wallet/adapter.js`](../lib/stellar/wallet/adapter.js) and must implement the methods listed in `WALLET_ADAPTER_METHODS` (detection, connect, network detection, signing). `validateWalletAdapter` is used in tests to assert the shape. User-initiated cancellations must be surfaced as `SignatureCancelled` (checked with `isSignatureCancelled`) so the provider can distinguish a rejection from a hard failure.

### Built-in Adapters

| Adapter | Module | SDK |
|---|---|---|
| Freighter | `lib/stellar/wallet/freighter-adapter.js` | `@stellar/freighter-api` |
| xBull | `lib/stellar/wallet/xbull-adapter.js` | `@creit.tech/xbull-wallet-connect` |

#### xBull Adapter

`lib/stellar/wallet/xbull-adapter.js` exports `xbullAdapter`, a `createWalletAdapter` instance wrapping xBull's official SDK, `@creit.tech/xbull-wallet-connect`. The dependency is pinned to an exact version in `package.json` and resolved from `registry.npmjs.org` in `package-lock.json` (no git or tarball URLs).

- **Browser-only lazy loading:** the SDK is imported dynamically (`await import('@creit.tech/xbull-wallet-connect')`) inside the adapter methods, never at module scope, so it does not grow the initial bundle and is only touched in the browser.
- **SSR-safe availability:** `isAvailable()` returns `false` when `window` is undefined or the xBull extension is not installed, without throwing during server rendering. The picker therefore shows xBull as unavailable instead of crashing.
- **Network mapping:** xBull's network values are mapped to the names `normalizeNetworkName` (`lib/stellar/networkGuard.js`) understands (`"public"` / `"testnet"`), so the provider's network guard works identically for both adapters.
- **Cancellation:** xBull's "user rejected" errors are translated into `SignatureCancelled`, so a dismissed prompt is reported as a cancellation rather than a generic error.

#### Registry and Picker

`DEFAULT_ADAPTERS` in `components/wallet/WalletProvider.jsx` lists the adapters in display order — Freighter first, then xBull. `components/wallet/WalletPicker.jsx` renders one entry per adapter and shows availability per adapter via `isAvailable()`.

The selected wallet id is persisted under the `liquifact-last-wallet-id` localStorage key. On mount the provider looks up the remembered id in `DEFAULT_ADAPTERS` (falling back to the first adapter if the id is unknown or the adapter is unavailable), and selecting a different wallet in the picker updates the stored id. Adding a new adapter therefore only requires appending it to `DEFAULT_ADAPTERS`; the picker and persistence follow automatically.

### Deprecated Shim

`components/WalletContext.jsx` is a backwards-compat re-export. Do **not** add new code there. All imports should target `@/components/WalletProvider` directly.

---

## Testing

| Test file | Focus |
|---|---|
| `WalletProvider.test.tsx` | Unit: state transitions, localStorage persistence |
| `WalletProvider.consolidation.test.tsx` | Integration: provider + consumer render |
| `WalletStatus.test.jsx` / `.test.tsx` | UI: button labels, ARIA, error banner lifecycle |
| `WalletStatus.lazy.test.tsx` | Lazy loading, placeholder, CLS guard |
| `WalletContext.test.jsx` | Shim re-exports nothing new |
| `tests-ui/WalletProvider.test.jsx` | Adapter registry, selecting xBull in the picker, `liquifact-last-wallet-id` persistence |
| `xbull-adapter.test.js` | xBull adapter: connect, network detection, signing, cancellation (SDK mocked), SSR-safe availability |

Run the wallet test suite in isolation:

```bash
npx jest --testPathPattern="Wallet"
```

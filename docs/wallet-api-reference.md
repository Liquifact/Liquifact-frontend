# Wallet API Reference

API reference for the LiquiFact Stellar wallet adapter layer, context provider,
and accessible wallet picker dialog.

---

## Table of Contents

- [WalletAdapter interface](#walletadapter-interface)
  - [SignatureCancelled & isSignatureCancelled](#signaturecancelled--issignaturecancelled)
  - [validateWalletAdapter & createWalletAdapter](#validatewalletadapter--createwalletadapter)
- [Freighter adapter](#freighter-adapter)
- [Adapter signer helper](#adapter-signer-helper)
- [WalletProvider](#walletprovider)
  - [localStorage persistence](#localstorage-persistence)
- [useWallet & useOptionalWallet hooks](#usewallet--useoptionalwallet-hooks)
- [WalletPicker](#walletpicker)
- [Integration with useOnChainFund & InvoiceDetail](#integration-with-useonchainfund--invoicedetail)
- [Component tree](#component-tree)

---

## WalletAdapter interface

**File:** `lib/stellar/wallet/adapter.js`

Every Stellar wallet integration (Freighter, Albedo, xBull, or a fake adapter in
tests) implements the `WalletAdapter` contract:

```ts
type SignTransactionOptions = {
  networkPassphrase?: string;
  address?: string;
};

type SignedTransactionResult = {
  signedTxXdr: string;
  signerAddress?: string;
};

type WalletAdapter = {
  id: string;
  name: string;
  isAvailable: () => Promise<boolean> | boolean;
  connect: () => Promise<string>;
  getAddress: () => Promise<string | null>;
  getNetwork: () => Promise<string | null>;
  signTransaction: (
    xdr: string,
    options?: SignTransactionOptions,
  ) => Promise<SignedTransactionResult | string>;
};
```

| Field / Method    | Description |
| ----------------- | ----------- |
| `id`              | Unique lowercase wallet identifier (e.g. `"freighter"`). |
| `name`            | Human-readable wallet label shown in the picker and status UI (e.g. `"Freighter"`). |
| `isAvailable()`   | Returns `true` when the wallet extension or provider is usable in the current environment. |
| `connect()`       | Prompts the user for access and resolves with their Stellar `G...` public key. Throws `SignatureCancelled` if the user rejects. |
| `getAddress()`    | Returns the currently authorized `G...` public key without prompting, or `null`. |
| `getNetwork()`    | Returns the wallet's active network name (e.g. `"testnet"`, `"public"`), or `null`. |
| `signTransaction(xdr, options)` | Signs a Soroban/Stellar transaction envelope XDR. Returns `{ signedTxXdr, signerAddress }` (or a signed XDR string, which `WalletProvider` normalizes). Throws `SignatureCancelled` on user rejection. |

### `SignatureCancelled` & `isSignatureCancelled`

```js
import { SignatureCancelled, isSignatureCancelled } from "@/lib/stellar/wallet/adapter";
```

- `new SignatureCancelled(message = "Signature cancelled")`: `Error` subclass with `name = "SignatureCancelled"`.
- `isSignatureCancelled(error)`: returns `true` when `error` is an instance of `SignatureCancelled`, has `error.name === "SignatureCancelled"`, or sets `error.userCancelled === true`. Callers treat cancellation as a neutral outcome rather than a hard failure.

### `validateWalletAdapter` & `createWalletAdapter`

```js
import { createWalletAdapter, validateWalletAdapter } from "@/lib/stellar/wallet/adapter";
```

- `validateWalletAdapter(adapter)`: asserts `id`, `name`, and all five methods in `WALLET_ADAPTER_METHODS` (`isAvailable`, `connect`, `getAddress`, `getNetwork`, `signTransaction`). Throws a `TypeError` on the first invalid field.
- `createWalletAdapter(definition)`: validates and returns a frozen `WalletAdapter`.

---

## Freighter adapter

**File:** `lib/stellar/wallet/freighter-adapter.js`

Wraps the existing Freighter helpers in `lib/stellar/freighter.js` behind the
common `WalletAdapter` interface.

Exports:

- `freighterAdapter` (named and default export): singleton adapter with `id: "freighter"` and `name: "Freighter"`.
- `createFreighterAdapter()`: factory returning a validated Freighter `WalletAdapter`.

| Adapter method    | Underlying `lib/stellar/freighter.js` helper |
| ----------------- | -------------------------------------------- |
| `isAvailable()`   | `hasFreighter()`, falling back to `isConnected()` |
| `connect()`       | `connectFreighter()` (normalizing cancellations to `SignatureCancelled`) |
| `getAddress()`    | `getWalletAddress()`, falling back to `getPublicKey()` |
| `getNetwork()`    | `getNetworkName()` |
| `signTransaction` | `signWithFreighter(xdr, options)` (normalizing cancellations to `SignatureCancelled`) |

---

## Adapter signer helper

**File:** `lib/stellar/wallet/signer.js`

`createAdapterSigner(adapter, { address })` turns a `WalletAdapter` into the
`(xdr, passphrase) => Promise<string>` signer expected by `rpc.js`,
`trustline.js`, and `soroban.js`. It calls `adapter.signTransaction` with
`{ networkPassphrase, address }`, normalizes both string and
`{ signedTxXdr, signerAddress }` (or `signedXdr`) results to a signed XDR
string, and rejects a `signerAddress` that does not match the expected
connected account. Cancellations are normalized to the adapter
`SignatureCancelled` error so every flow shows the neutral
"Signature cancelled" copy.

Helpers also include `normalizeAdapterSignedResult`,
`normalizeAdapterCancellation`, and `selectWalletAdapter(walletContext)` for
resolving the active adapter from `WalletProvider` state.

`components/invest/ExitPanel.jsx`, `components/wallet/BalanceHint.jsx`, and
`components/sme/SmeActionsCard.jsx` build their signer from the active adapter
in wallet context and pass it into the transaction helpers.

---

## WalletProvider

**File:** `components/wallet/WalletProvider.jsx`  
**Type:** Client component (`"use client"`)

Mounted once in `app/layout.js` inside `<TxTrackerProvider>`. Manages the active
wallet adapter, connection state, persisted last-wallet ID, transaction signing,
and the `<WalletPicker />` dialog.

### Props

| Prop           | Type              | Default                       | Description |
| -------------- | ----------------- | ----------------------------- | ----------- |
| `children`     | `React.ReactNode` | —                             | Subtree to wrap. |
| `adapters`     | `WalletAdapter[]` | `[freighterAdapter]`          | Registered wallet adapters (validated on mount). |
| `storageKey`   | `string`          | `"liquifact-last-wallet-id"`  | `localStorage` key used to remember the last wallet ID. |
| `renderPicker` | `boolean`         | `true`                        | Renders the built-in `<WalletPicker />` dialog when `pickerOpen` is `true`. |

### Usage

```jsx
import { WalletProvider } from "@/components/wallet/WalletProvider";

export default function RootLayout({ children }) {
  return (
    <TxTrackerProvider>
      <WalletProvider>{children}</WalletProvider>
    </TxTrackerProvider>
  );
}
```

### localStorage persistence

When a connection succeeds, `WalletProvider` persists only the adapter's `id`
(e.g. `"freighter"`) in `localStorage` under `liquifact-last-wallet-id`. No
addresses, balances, or secret keys are stored.

Exported SSR-safe storage helpers:

- `LAST_WALLET_STORAGE_KEY` (`"liquifact-last-wallet-id"`)
- `readLastWalletId(storageKey?)`
- `writeLastWalletId(walletId, storageKey?)`
- `clearLastWalletId(storageKey?)`

On mount, `WalletProvider` reads the remembered wallet ID so subsequent
`connect()` calls and `<WalletPicker />` default to the user's last wallet.

---

## `useWallet` & `useOptionalWallet` hooks

**File:** `components/wallet/WalletProvider.jsx`

```js
import { useWallet, useOptionalWallet } from "@/components/wallet/WalletProvider";
```

- `useWallet()` returns the `WalletContext` value and throws if called outside `<WalletProvider>`.
- `useOptionalWallet()` returns the `WalletContext` value or `null` when no provider is mounted.

### Context value shape

```ts
{
  adapters: WalletAdapter[];
  adapter: WalletAdapter | null;      // Active connected adapter
  walletId: string | null;            // Active adapter id
  lastWalletId: string | null;        // Persisted last-used adapter id
  address: string | null;             // Connected Stellar G-address
  network: string | null;             // Active wallet network name
  connected: boolean;                 // Boolean(address)
  connecting: boolean;                // True while connect() is in flight
  error: string | null;               // Last connection error message
  availability: Record<string, boolean>;
  pickerOpen: boolean;
  openPicker: () => void;
  closePicker: () => void;
  selectWallet: (adapterId?: string) => Promise<string>;
  connect: (adapterId?: string) => Promise<string>;
  disconnect: () => void;
  getAddress: () => Promise<string | null>;
  getNetwork: () => Promise<string | null>;
  signTransaction: (
    xdr: string,
    options?: SignTransactionOptions,
  ) => Promise<SignedTransactionResult>;
}
```

### Example

```jsx
import { useWallet } from "@/components/wallet/WalletProvider";

function ConnectButton() {
  const { address, connecting, openPicker, disconnect } = useWallet();

  if (address) {
    return (
      <button type="button" onClick={disconnect}>
        Disconnect {address.slice(0, 6)}…
      </button>
    );
  }

  return (
    <button type="button" onClick={openPicker} disabled={connecting}>
      {connecting ? "Connecting…" : "Connect wallet"}
    </button>
  );
}
```

---

## WalletPicker

**File:** `components/wallet/WalletPicker.jsx`  
**Type:** Client component (`"use client"`)

Accessible modal dialog (`role="dialog"`, `aria-modal="true"`) listing all
registered `WalletAdapter` instances with live status (`Connected`, `Last used`,
`Available`, or `Not detected`).

### Props

| Prop             | Type                        | Description |
| ---------------- | --------------------------- | ----------- |
| `open`           | `boolean`                   | Controls dialog visibility. |
| `adapters`       | `WalletAdapter[]`           | Wallet adapters to display. |
| `availability`   | `Record<string, boolean>`   | Per-adapter availability flags. |
| `activeWalletId` | `string \| null`            | Currently connected adapter ID. |
| `lastWalletId`   | `string \| null`            | Remembered wallet ID (focused by default on open). |
| `connecting`     | `boolean`                   | Disables controls while connecting. |
| `error`          | `string \| null`            | Optional alert banner rendered with `role="alert"`. |
| `onSelect`       | `(adapterId: string) => void` | Invoked when the user picks a wallet. |
| `onClose`        | `() => void`                | Invoked on Close button, backdrop click, or `Escape`. |

### Keyboard accessibility

- Focuses the remembered (`lastWalletId`) or active wallet option on open, and restores focus to the trigger element on close.
- `ArrowDown`, `ArrowUp`, `Home`, and `End` navigate between wallet options.
- `Tab` and `Shift+Tab` trap focus inside the dialog.
- `Escape` closes the dialog when not actively connecting.

---

## Integration with `useOnChainFund` & `InvoiceDetail`

- `lib/hooks/useOnChainFund.js` reads `address`, `connecting`, `connect`, `getNetwork`, `signTransaction`, `openPicker`, and `adapter` from `useWallet()` instead of importing `lib/stellar/freighter.js` directly.
- `ExitPanel`, `BalanceHint`, and `SmeActionsCard` resolve the active adapter from wallet context and sign refund/unfund, trustline, and SME actions through `createAdapterSigner`.
- `SignatureCancelled` errors are detected via `isSignatureCancelled(error)` so user rejections remain neutral (`kind: "neutral"`, `message: "Signature cancelled"`).
- `app/marketplace/[id]/InvoiceDetail.jsx` uses `useWallet()` for passive address detection, on-chain escrow refresh, and wallet connection (opening `WalletPicker` when multiple adapters are registered).

---

## Component tree

```
app/layout.js
└── <ToastProvider>
    └── <TxTrackerProvider>
        └── <WalletProvider>
            ├── <NotificationsProvider>
            │   └── ... (InvoiceDetail uses useWallet + useOnChainFund)
            └── <WalletPicker />   ← rendered when pickerOpen === true
```

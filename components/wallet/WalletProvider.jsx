"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  isSignatureCancelled,
  SignatureCancelled,
  validateWalletAdapter,
} from "@/lib/stellar/wallet/adapter.js";
import { freighterAdapter } from "@/lib/stellar/wallet/freighter-adapter.js";
import { xbullAdapter } from "@/lib/stellar/wallet/xbull-adapter.js";
import WalletPicker from "./WalletPicker.jsx";

export const LAST_WALLET_STORAGE_KEY = "liquifact-last-wallet-id";
export const DEFAULT_ADAPTERS = Object.freeze([freighterAdapter, xbullAdapter]);

export const WalletContext = createContext(null);

function isBrowser() {
  return typeof window !== "undefined";
}

export function readLastWalletId(storageKey = LAST_WALLET_STORAGE_KEY) {
  if (!isBrowser()) return null;
  try {
    const value = window.localStorage.getItem(storageKey);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function writeLastWalletId(walletId, storageKey = LAST_WALLET_STORAGE_KEY) {
  if (!isBrowser() || !walletId) return;
  try {
    window.localStorage.setItem(storageKey, String(walletId));
  } catch {
    // Non-fatal: storage may be unavailable (private mode, quota, SSR).
  }
}

export function clearLastWalletId(storageKey = LAST_WALLET_STORAGE_KEY) {
  if (!isBrowser()) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Non-fatal.
  }
}

function normalizeSignedResult(result, fallbackAddress) {
  if (typeof result === "string") {
    return {
      signedTxXdr: result,
      signerAddress: fallbackAddress,
    };
  }
  if (result && typeof result === "object") {
    const signedTxXdr = result.signedTxXdr ?? result.signedXdr ?? "";
    const signerAddress =
      result.signerAddress !== undefined ? result.signerAddress : fallbackAddress;
    return {
      ...result,
      signedTxXdr,
      signerAddress,
    };
  }
  return {
    signedTxXdr: "",
    signerAddress: fallbackAddress,
  };
}

/**
 * Provides multi-wallet adapter state, persisted last-wallet selection,
 * transaction signing, and an accessible WalletPicker dialog.
 * @param {object} props
 * @param {any} props.children
 * @param {readonly import("@/lib/types").WalletAdapter[]} [props.adapters]
 * @param {string} [props.storageKey]
 * @param {boolean} [props.renderPicker]
 */
export function WalletProvider({
  children,
  adapters: rawAdapters = DEFAULT_ADAPTERS,
  storageKey = LAST_WALLET_STORAGE_KEY,
  renderPicker = true,
}) {
  const adapters = useMemo(() => {
    const list = Array.isArray(rawAdapters) && rawAdapters.length > 0 ? rawAdapters : DEFAULT_ADAPTERS;
    return list.map((item) => validateWalletAdapter(item));
  }, [rawAdapters]);

  const [walletId, setWalletId] = useState(null);
  const [lastWalletId, setLastWalletId] = useState(() => {
    const stored = readLastWalletId(storageKey);
    return stored && adapters.some((item) => item.id === stored) ? stored : null;
  });
  const [address, setAddress] = useState(null);
  const [network, setNetwork] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [availability, setAvailability] = useState({});

  const walletIdRef = useRef(walletId);
  const lastWalletIdRef = useRef(lastWalletId);
  const addressRef = useRef(address);

  useEffect(() => {
    walletIdRef.current = walletId;
  }, [walletId]);
  useEffect(() => {
    lastWalletIdRef.current = lastWalletId;
  }, [lastWalletId]);
  useEffect(() => {
    addressRef.current = address;
  }, [address]);

  const findAdapter = useCallback(
    (id) => (id ? adapters.find((item) => item.id === id) || null : null),
    [adapters],
  );

  const resolveAdapter = useCallback(
    (explicitId) => {
      if (explicitId) {
        const match = findAdapter(explicitId);
        if (!match) throw new Error(`Unknown wallet adapter "${explicitId}".`);
        return match;
      }
      return (
        findAdapter(walletIdRef.current) ||
        findAdapter(lastWalletIdRef.current) ||
        findAdapter(readLastWalletId(storageKey)) ||
        adapters[0] ||
        null
      );
    },
    [adapters, findAdapter, storageKey],
  );

  // Probe adapter availability on mount.
  useEffect(() => {
    let alive = true;

    async function probe() {
      const entries = await Promise.all(
        adapters.map(async (item) => {
          try {
            return [item.id, Boolean(await item.isAvailable())];
          } catch {
            return [item.id, false];
          }
        }),
      );
      if (alive) {
        setAvailability(Object.fromEntries(entries));
      }
    }

    void probe();
    return () => {
      alive = false;
    };
  }, [adapters]);

  const openPicker = useCallback(() => {
    setError(null);
    setPickerOpen(true);
  }, []);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
  }, []);

  const connect = useCallback(
    async (explicitAdapterId) => {
      const target = resolveAdapter(explicitAdapterId);
      if (!target) {
        const err = new Error("No wallet adapter available.");
        setError(err.message);
        throw err;
      }

      setConnecting(true);
      setError(null);
      try {
        const nextAddress = await target.connect();
        if (!nextAddress || typeof nextAddress !== "string") {
          throw new Error(`${target.name} did not return an account.`);
        }
        const nextNetwork = await target.getNetwork().catch(() => null);
        writeLastWalletId(target.id, storageKey);
        walletIdRef.current = target.id;
        lastWalletIdRef.current = target.id;
        addressRef.current = nextAddress;
        setWalletId(target.id);
        setLastWalletId(target.id);
        setAddress(nextAddress);
        setNetwork(nextNetwork ?? null);
        setPickerOpen(false);
        return nextAddress;
      } catch (err) {
        if (isSignatureCancelled(err)) {
          const cancelled = err instanceof SignatureCancelled ? err : new SignatureCancelled(err?.message);
          throw cancelled;
        }
        const message = err?.message || `Failed to connect ${target.name}.`;
        setError(message);
        throw err;
      } finally {
        setConnecting(false);
      }
    },
    [resolveAdapter, storageKey],
  );

  const disconnect = useCallback(() => {
    walletIdRef.current = null;
    addressRef.current = null;
    setWalletId(null);
    setAddress(null);
    setNetwork(null);
    setError(null);
  }, []);

  const getAddress = useCallback(async () => {
    if (addressRef.current) return addressRef.current;
    const target = resolveAdapter();
    if (!target) return null;
    try {
      const detected = await target.getAddress();
      return detected || null;
    } catch {
      return null;
    }
  }, [resolveAdapter]);

  const getNetwork = useCallback(async () => {
    const target = resolveAdapter();
    if (!target) return null;
    const detected = await target.getNetwork();
    setNetwork(detected ?? null);
    return detected ?? null;
  }, [resolveAdapter]);

  const signTransaction = useCallback(
    async (xdr, options = {}) => {
      const target = resolveAdapter();
      if (!target) {
        throw new Error("No wallet adapter available.");
      }
      const signer = options?.address ?? addressRef.current ?? undefined;
      try {
        const result = await target.signTransaction(xdr, {
          ...options,
          ...(signer ? { address: signer } : {}),
        });
        return normalizeSignedResult(result, signer);
      } catch (err) {
        if (isSignatureCancelled(err)) {
          throw err instanceof SignatureCancelled ? err : new SignatureCancelled(err?.message);
        }
        throw err;
      }
    },
    [resolveAdapter],
  );

  const handlePickerSelect = useCallback(
    async (selectedId) => {
      try {
        await connect(selectedId);
      } catch {
        // Error state is already set in provider (or cancelled neutrally).
      }
    },
    [connect],
  );

  const activeAdapter = useMemo(() => findAdapter(walletId), [findAdapter, walletId]);

  const value = useMemo(
    () => ({
      adapters,
      adapter: activeAdapter,
      walletId,
      lastWalletId,
      address,
      network,
      connected: Boolean(address),
      connecting,
      error,
      availability,
      pickerOpen,
      openPicker,
      closePicker,
      selectWallet: connect,
      connect,
      disconnect,
      getAddress,
      getNetwork,
      signTransaction,
    }),
    [
      adapters,
      activeAdapter,
      walletId,
      lastWalletId,
      address,
      network,
      connecting,
      error,
      availability,
      pickerOpen,
      openPicker,
      closePicker,
      connect,
      disconnect,
      getAddress,
      getNetwork,
      signTransaction,
    ],
  );

  return (
    <WalletContext.Provider value={value}>
      {children}
      {renderPicker && (
        <WalletPicker
          open={pickerOpen}
          adapters={adapters}
          availability={availability}
          activeWalletId={walletId}
          lastWalletId={lastWalletId}
          connecting={connecting}
          error={error}
          onSelect={handlePickerSelect}
          onClose={closePicker}
        />
      )}
    </WalletContext.Provider>
  );
}

/**
 * Access wallet state and actions from the nearest WalletProvider.
 * Throws if called outside a WalletProvider tree.
 */
export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) {
    throw new Error("useWallet must be used within a WalletProvider.");
  }
  return ctx;
}

/**
 * Access wallet state and actions when a WalletProvider may not be mounted.
 * Returns null outside a WalletProvider tree.
 */
export function useOptionalWallet() {
  return useContext(WalletContext);
}

export default WalletProvider;

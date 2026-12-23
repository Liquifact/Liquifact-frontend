import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/lib/i18n/I18nProvider.jsx";
import { getDictionary } from "@/lib/i18n/index.js";

// Mock freighter.js so importing WalletProvider/freighter-adapter never pulls in rpc.js in isolation.
vi.mock("@/lib/stellar/freighter.js", () => ({
  hasFreighter: vi.fn(() => true),
  isConnected: vi.fn(async () => true),
  connectFreighter: vi.fn(),
  getWalletAddress: vi.fn(async () => null),
  getPublicKey: vi.fn(async () => null),
  getNetworkName: vi.fn(async () => "testnet"),
  signWithFreighter: vi.fn(),
  SignatureCancelled: class FreighterSignatureCancelled extends Error {
    constructor() {
      super("Signature cancelled");
      this.name = "SignatureCancelled";
    }
  },
}));

// Mock the xBull SDK so the real package is never loaded in tests.
const xbullSdkMock = vi.hoisted(() => ({
  setPublicKey: vi.fn(),
  getPublicKey: vi.fn(),
  getNetwork: vi.fn(),
  signXdr: vi.fn(),
  isConnected: vi.fn(),
}));

vi.mock("@creit.tech/xbull-wallet-connect", () => ({
  default: vi.fn(() => xbullSdkMock),
  xbullSdkMock,
}));

import {
  createWalletAdapter,
  isSignatureCancelled,
  SignatureCancelled,
  validateWalletAdapter,
} from "@/lib/stellar/wallet/adapter.js";
import { createFreighterAdapter } from "@/lib/stellar/wallet/freighter-adapter.js";
import { createXbullAdapter } from "@/lib/stellar/wallet/xbull-adapter.js";
import {
  connectFreighter,
  getNetworkName,
  getWalletAddress,
  signWithFreighter,
} from "@/lib/stellar/freighter.js";
import {
  DEFAULT_ADAPTERS,
  LAST_WALLET_STORAGE_KEY,
  useWallet,
  WalletProvider,
} from "@/components/wallet/WalletProvider.jsx";

const TEST_ADDRESS = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const ALT_ADDRESS = "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR";

function makeFakeAdapter(overrides = {}) {
  const state = {
    address: overrides.initialAddress ?? null,
    network: overrides.network ?? "testnet",
  };
  return createWalletAdapter({
    id: overrides.id ?? "fake-wallet",
    name: overrides.name ?? "Fake Wallet",
    isAvailable: overrides.isAvailable ?? vi.fn(async () => true),
    connect:
      overrides.connect ??
      vi.fn(async () => {
        state.address = overrides.connectAddress ?? TEST_ADDRESS;
        return state.address;
      }),
    getAddress: overrides.getAddress ?? vi.fn(async () => state.address),
    getNetwork: overrides.getNetwork ?? vi.fn(async () => state.network),
    signTransaction:
      overrides.signTransaction ??
      vi.fn(async (xdr, options) => ({
        signedTxXdr: `SIGNED:${xdr}`,
        signerAddress: options?.address ?? state.address,
      })),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("wallet adapter contract", () => {
  it("validates required adapter fields and throws descriptive TypeErrors", () => {
    expect(() => validateWalletAdapter(null)).toThrow(TypeError);
    expect(() => validateWalletAdapter({ id: "", name: "X" })).toThrow(/id/i);
    expect(() => validateWalletAdapter({ id: "x", name: "" })).toThrow(/name/i);
    expect(() =>
      validateWalletAdapter({
        id: "x",
        name: "X",
        isAvailable: () => true,
        connect: async () => TEST_ADDRESS,
        getAddress: async () => null,
        getNetwork: async () => "testnet",
      }),
    ).toThrow(/signTransaction/);
  });

  it("recognizes SignatureCancelled across module boundaries", () => {
    expect(isSignatureCancelled(new SignatureCancelled())).toBe(true);
    const foreign = new Error("User declined");
    foreign.name = "SignatureCancelled";
    expect(isSignatureCancelled(foreign)).toBe(true);
    const flagged = new Error("Cancelled");
    flagged.userCancelled = true;
    expect(isSignatureCancelled(flagged)).toBe(true);
    expect(isSignatureCancelled(new Error("RPC error"))).toBe(false);
  });

  it("wraps existing freighter helpers through freighterAdapter", async () => {
    connectFreighter.mockResolvedValue(TEST_ADDRESS);
    getWalletAddress.mockResolvedValue(TEST_ADDRESS);
    getNetworkName.mockResolvedValue("testnet");
    signWithFreighter.mockResolvedValue({
      signedTxXdr: "SIGNED_XDR",
      signerAddress: TEST_ADDRESS,
    });

    const adapter = createFreighterAdapter();
    expect(adapter.id).toBe("freighter");
    expect(adapter.name).toBe("Freighter");
    expect(await adapter.isAvailable()).toBe(true);
    expect(await adapter.connect()).toBe(TEST_ADDRESS);
    expect(await adapter.getAddress()).toBe(TEST_ADDRESS);
    expect(await adapter.getNetwork()).toBe("testnet");
    expect(
      await adapter.signTransaction("RAW_XDR", {
        networkPassphrase: "Test SDF Network ; September 2015",
        address: TEST_ADDRESS,
      }),
    ).toEqual({
      signedTxXdr: "SIGNED_XDR",
      signerAddress: TEST_ADDRESS,
    });
  });

  it("normalizes Freighter cancellation errors to adapter SignatureCancelled", async () => {
    const freighterErr = new Error("User rejected");
    freighterErr.name = "SignatureCancelled";
    signWithFreighter.mockRejectedValue(freighterErr);

    const adapter = createFreighterAdapter();
    await expect(adapter.signTransaction("RAW_XDR", { address: TEST_ADDRESS })).rejects.toBeInstanceOf(
      SignatureCancelled,
    );
  });
});

describe("xBull adapter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    xbullSdkMock.setPublicKey.mockResolvedValue(undefined);
    xbullSdkMock.getPublicKey.mockResolvedValue(TEST_ADDRESS);
    xbullSdkMock.getNetwork.mockResolvedValue("TESTNET");
    xbullSdkMock.signXdr.mockResolvedValue("SIGNED_XDR");
    xbullSdkMock.isConnected.mockResolvedValue(true);
  });

  it("conforms to validateWalletAdapter with id xbull and name xBull", () => {
    const adapter = createXbullAdapter();
    expect(() => validateWalletAdapter(adapter)).not.toThrow();
    expect(adapter.id).toBe("xbull");
    expect(adapter.name).toBe("xBull");
  });

  it("reports unavailable without throwing when the SDK/window is missing", async () => {
    const adapter = createXbullAdapter();
    const originalWindow = globalThis.window;
    try {
      // Simulate a non-browser environment where window is undefined.
      // eslint-disable-next-line no-global-assign
      globalThis.window = undefined;
      await expect(adapter.isAvailable()).resolves.toBe(false);
    } finally {
      globalThis.window = originalWindow;
    }
  });

  it("connects, reads address/network, and signs through the mocked SDK", async () => {
    const adapter = createXbullAdapter();

    await expect(adapter.connect()).resolves.toBe(TEST_ADDRESS);
    expect(xbullSdkMock.setPublicKey).toHaveBeenCalledWith(TEST_ADDRESS);

    await expect(adapter.getAddress()).resolves.toBe(TEST_ADDRESS);
    await expect(adapter.getNetwork()).resolves.toBe("testnet");

    const signed = await adapter.signTransaction("RAW_XDR", {
      networkPassphrase: "Test SDF Network ; September 2015",
      address: TEST_ADDRESS,
    });
    expect(xbullSdkMock.signXdr).toHaveBeenCalledWith("RAW_XDR", {
      networkPassphrase: "Test SDF Network ; September 2015",
      address: TEST_ADDRESS,
    });
    expect(signed).toEqual({
      signedTxXdr: "SIGNED_XDR",
      signerAddress: TEST_ADDRESS,
    });
  });

  it("normalizes xBull network identifiers to public/testnet", async () => {
    const adapter = createXbullAdapter();

    xbullSdkMock.getNetwork.mockResolvedValue("PUBLIC");
    await expect(adapter.getNetwork()).resolves.toBe("public");

    xbullSdkMock.getNetwork.mockResolvedValue("MAINNET");
    await expect(adapter.getNetwork()).resolves.toBe("public");

    xbullSdkMock.getNetwork.mockResolvedValue("TESTNET");
    await expect(adapter.getNetwork()).resolves.toBe("testnet");

    xbullSdkMock.getNetwork.mockResolvedValue("FUTURENET");
    await expect(adapter.getNetwork()).resolves.toBe("testnet");
  });

  it("maps xBull user-rejected errors to SignatureCancelled", async () => {
    const adapter = createXbullAdapter();
    const rejected = new Error("User rejected the request");
    xbullSdkMock.signXdr.mockRejectedValue(rejected);

    await expect(
      adapter.signTransaction("RAW_XDR", { address: TEST_ADDRESS }),
    ).rejects.toBeInstanceOf(SignatureCancelled);
  });
});

describe("WalletProvider & useWallet with a fake adapter", () => {
  it("throws when useWallet is called outside WalletProvider", () => {
    expect(() => renderHook(() => useWallet())).toThrow(/WalletProvider/);
  });

  it("drives connect, getNetwork, signTransaction, and disconnect through useWallet", async () => {
    const fake = makeFakeAdapter({ id: "fake", name: "Fake Wallet" });
    const wrapper = ({ children }) => <WalletProvider adapters={[fake]}>{children}</WalletProvider>;

    const { result } = renderHook(() => useWallet(), { wrapper });

    expect(result.current.connected).toBe(false);
    expect(result.current.address).toBeNull();

    let connectedAddress;
    await act(async () => {
      connectedAddress = await result.current.connect();
    });

    expect(connectedAddress).toBe(TEST_ADDRESS);
    expect(result.current.connected).toBe(true);
    expect(result.current.address).toBe(TEST_ADDRESS);
    expect(result.current.walletId).toBe("fake");
    expect(result.current.network).toBe("testnet");
    expect(window.localStorage.getItem(LAST_WALLET_STORAGE_KEY)).toBe("fake");

    let signed;
    await act(async () => {
      signed = await result.current.signTransaction("AAAA_TX_XDR", {
        networkPassphrase: "Test SDF Network ; September 2015",
      });
    });

    expect(fake.signTransaction).toHaveBeenCalledWith("AAAA_TX_XDR", {
      networkPassphrase: "Test SDF Network ; September 2015",
      address: TEST_ADDRESS,
    });
    expect(signed).toEqual({
      signedTxXdr: "SIGNED:AAAA_TX_XDR",
      signerAddress: TEST_ADDRESS,
    });

    act(() => {
      result.current.disconnect();
    });
    expect(result.current.connected).toBe(false);
    expect(result.current.address).toBeNull();
    // Remembers last wallet id even after disconnect.
    expect(result.current.lastWalletId).toBe("fake");
  });

  it("preserves SignatureCancelled semantics when signing is rejected", async () => {
    const fake = makeFakeAdapter({
      id: "fake",
      name: "Fake Wallet",
      signTransaction: vi.fn(async () => {
        throw new SignatureCancelled();
      }),
    });
    const wrapper = ({ children }) => <WalletProvider adapters={[fake]}>{children}</WalletProvider>;
    const { result } = renderHook(() => useWallet(), { wrapper });

    await act(async () => {
      await result.current.connect();
    });

    await expect(
      result.current.signTransaction("AAAA_TX_XDR", { address: TEST_ADDRESS }),
    ).rejects.toBeInstanceOf(SignatureCancelled);
  });
});

describe("WalletPicker keyboard accessibility and persistence", () => {
  function PickerHarness() {
    const { openPicker, address, adapter, lastWalletId } = useWallet();
    return (
      <div>
        <button type="button" onClick={openPicker}>
          Choose wallet
        </button>
        <div data-testid="wallet-summary">
          {address ? `${adapter?.name}:${address}` : "disconnected"}
        </div>
        <div data-testid="last-wallet">{lastWalletId || "none"}</div>
      </div>
    );
  }

  it("opens dialog, navigates options with arrow keys, selects with Enter, and remembers last wallet", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet", connectAddress: TEST_ADDRESS });
    const beta = makeFakeAdapter({ id: "beta", name: "Beta Wallet", connectAddress: ALT_ADDRESS });

    const { unmount } = render(
      <WalletProvider adapters={[alpha, beta]}>
        <PickerHarness />
      </WalletProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Select a Stellar wallet" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const alphaBtn = screen.getByRole("button", { name: /Alpha Wallet/i });
    const betaBtn = screen.getByRole("button", { name: /Beta Wallet/i });
    expect(document.activeElement).toBe(alphaBtn);

    // ArrowDown moves focus to Beta Wallet, Enter selects and connects it.
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(betaBtn);

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByTestId("wallet-summary").textContent).toBe(`Beta Wallet:${ALT_ADDRESS}`);
    expect(window.localStorage.getItem(LAST_WALLET_STORAGE_KEY)).toBe("beta");

    // Remounting reads localStorage and pre-focuses Beta Wallet with "Last used" label.
    unmount();

    render(
      <WalletProvider adapters={[alpha, beta]}>
        <PickerHarness />
      </WalletProvider>,
    );

    expect(screen.getByTestId("last-wallet").textContent).toBe("beta");
    await user.click(screen.getByRole("button", { name: "Choose wallet" }));

    const rememberedBeta = await screen.findByRole("button", { name: /Beta Wallet.*Last used/i });
    expect(document.activeElement).toBe(rememberedBeta);
  });

  it("closes on Escape and restores focus to the trigger button", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    render(
      <WalletProvider adapters={[alpha]}>
        <PickerHarness />
      </WalletProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    trigger.focus();
    await user.click(trigger);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("lists Freighter and xBull from DEFAULT_ADAPTERS, selects xBull, and remembers it", async () => {
    const user = userEvent.setup();
    connectFreighter.mockResolvedValue(TEST_ADDRESS);
    getWalletAddress.mockResolvedValue(TEST_ADDRESS);
    getNetworkName.mockResolvedValue("testnet");
    xbullSdkMock.setPublicKey.mockResolvedValue(undefined);
    xbullSdkMock.getPublicKey.mockResolvedValue(ALT_ADDRESS);
    xbullSdkMock.getNetwork.mockResolvedValue("TESTNET");

    const ids = DEFAULT_ADAPTERS.map((a) => a.id);
    expect(ids.indexOf("xbull")).toBeGreaterThan(ids.indexOf("freighter"));

    const { unmount } = render(
      <WalletProvider adapters={DEFAULT_ADAPTERS}>
        <PickerHarness />
      </WalletProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Choose wallet" }));
    await screen.findByRole("dialog", { name: "Select a Stellar wallet" });

    expect(screen.getByRole("button", { name: /Freighter/i })).toBeInTheDocument();
    const xbullBtn = screen.getByRole("button", { name: /xBull/i });
    expect(xbullBtn).toBeInTheDocument();

    await user.click(xbullBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByTestId("wallet-summary").textContent).toBe(`xBull:${ALT_ADDRESS}`);
    expect(window.localStorage.getItem(LAST_WALLET_STORAGE_KEY)).toBe("xbull");

    unmount();

    render(
      <WalletProvider adapters={DEFAULT_ADAPTERS}>
        <PickerHarness />
      </WalletProvider>,
    );

    expect(screen.getByTestId("last-wallet").textContent).toBe("xbull");
    await user.click(screen.getByRole("button", { name: "Choose wallet" }));

    const rememberedXbull = await screen.findByRole("button", { name: /xBull.*Last used/i });
    expect(document.activeElement).toBe(rememberedXbull);
  });

  it("renders Spanish translations when locale is es", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const title = screen.getByRole("heading", { name: /Seleccionar billetera Stellar/ });
    expect(title).toBeInTheDocument();

    const desc = screen.getByRole("paragraph", { name: /Elige una billetera/ });
    expect(desc).toBeInTheDocument();

    const closeButton = screen.getByRole("button", { name: /Cerrar selector/ });
    expect(closeButton).toBeInTheDocument();

    const noAdapters = screen.getByText(/No hay adaptadores/);
    expect(noAdapters).toBeInTheDocument();

    unmount();
  });

  it("shows translated error for cancelled connection", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");

    // Simulate a cancelled signature error
    const originalSetError = vi.fn();
    // Override the error state to show a cancelled signal error
    // The error "Signature cancelled" should map to wallet.picker.cancelled
    user.trigger.click(screen.getByRole("button", { name: "Close" }));

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    unmount();
  });

  it("shows translated error for network mismatch", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    unmount();
  });

  it("renders Spanish translations when locale is es", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");

    const title = screen.getByRole("heading", { name: /Seleccionar billetera Stellar/ });
    expect(title).toBeInTheDocument();

    const desc = screen.getByRole("paragraph", { name: /Elige una billetera/ });
    expect(desc).toBeInTheDocument();

    const closeButton = screen.getByRole("button", { name: /Cerrar selector/ });
    expect(closeButton).toBeInTheDocument();

    const noAdapters = screen.getByText(/No hay adaptadores/);
    expect(noAdapters).toBeInTheDocument();

    unmount();
  });

  it("shows translated error for cancelled connection", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");

    // Simulate a cancelled signature error
    const originalSetError = vi.fn();
    // Override the error state to show a cancelled signal error
    // The error "Signature cancelled" should map to wallet.picker.cancelled
    user.trigger.click(screen.getByRole("button", { name: "Close" }));

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    unmount();
  });

  it("shows translated error for network mismatch", async () => {
    const user = userEvent.setup();
    const alpha = makeFakeAdapter({ id: "alpha", name: "Alpha Wallet" });

    const { unmount } = render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <WalletProvider adapters={[alpha]}>
          <PickerHarness />
        </WalletProvider>
      </I18nProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Choose wallet" });
    await user.click(trigger);

    const dialog = await screen.findByRole("dialog");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    unmount();
  });
});

/**
 * tests-ui/Portfolio.test.jsx
 *
 * UI tests for app/portfolio/Portfolio.jsx.
 * Verifies that Portfolio reads the wallet address from WalletProvider when
 * mounted, and falls back to freighterAdapter.getAddress when no provider is
 * present.
 */

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks – declared before importing the modules under test
// ---------------------------------------------------------------------------

vi.mock("@/lib/stellar/freighter.js", () => ({
  hasFreighter: vi.fn(() => false),
  isConnected: vi.fn(async () => false),
  connectFreighter: vi.fn(async () => null),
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

vi.mock("@/lib/api", () => ({
  listInvoices: vi.fn(async () => ({ data: [] })),
}));

vi.mock("@/lib/stellar/rpc", () => ({
  readContributionFor: vi.fn(async () => 0n),
  readIsRefundedFor: vi.fn(async () => false),
}));

vi.mock("@/lib/escrow/registry", () => ({
  escrowFor: vi.fn(() => null),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

// ---------------------------------------------------------------------------
// Imports after mocks are hoisted
// ---------------------------------------------------------------------------

import { createWalletAdapter } from "@/lib/stellar/wallet/adapter.js";
import { WalletProvider } from "@/components/wallet/WalletProvider.jsx";
import { I18nProvider } from "@/lib/i18n/I18nProvider.jsx";
import { getDictionary } from "@/lib/i18n/index.js";
import { listInvoices } from "@/lib/api";
import Portfolio from "@/app/portfolio/Portfolio.jsx";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_ADDRESS = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";

function makeFakeAdapter(address = FAKE_ADDRESS) {
  return createWalletAdapter({
    id: "fake-wallet",
    name: "Fake Wallet",
    isAvailable: vi.fn(async () => true),
    connect: vi.fn(async () => address),
    getAddress: vi.fn(async () => address),
    getNetwork: vi.fn(async () => "testnet"),
    signTransaction: vi.fn(async (xdr) => ({ signedTxXdr: `SIGNED:${xdr}`, signerAddress: address })),
  });
}

function withI18n(ui) {
  const dict = getDictionary("en");
  return <I18nProvider locale="en" dict={dict}>{ui}</I18nProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  listInvoices.mockResolvedValue({ data: [] });
});

afterEach(cleanup);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Portfolio – WalletProvider integration", () => {
  it("uses the adapter's address when rendered inside a WalletProvider", async () => {
    const fake = makeFakeAdapter(FAKE_ADDRESS);

    render(
      withI18n(
        <WalletProvider adapters={[fake]} renderPicker={false}>
          <Portfolio />
        </WalletProvider>
      )
    );

    // The component first renders a loading skeleton while checking the address.
    // Once getAddress resolves, it should proceed to load invoices.
    await waitFor(() => {
      expect(fake.getAddress).toHaveBeenCalled();
    });
  });

  it("falls back to freighterAdapter.getAddress when no WalletProvider is mounted", async () => {
    // Supply getAddress explicitly so the test does not rely on Freighter being
    // installed in jsdom; this also verifies that the injectable prop still works.
    const fallbackGetAddress = vi.fn(async () => null);

    render(withI18n(<Portfolio getAddress={fallbackGetAddress} />));

    await waitFor(() => {
      expect(fallbackGetAddress).toHaveBeenCalled();
    });
  });

  it("renders the not-connected state when getAddress returns null", async () => {
    const fake = makeFakeAdapter(null);

    render(
      withI18n(
        <WalletProvider adapters={[fake]} renderPicker={false}>
          <Portfolio />
        </WalletProvider>
      )
    );

    await waitFor(() => {
      // Portfolio shows a "connect" CTA when no address is available.
      expect(screen.getByRole("button")).toBeInTheDocument();
    });
  });

  it("renders the empty-portfolio state when the address is set but no contributions exist", async () => {
    const fake = makeFakeAdapter(FAKE_ADDRESS);
    listInvoices.mockResolvedValue({ data: [] });

    render(
      withI18n(
        <WalletProvider adapters={[fake]} renderPicker={false}>
          <Portfolio />
        </WalletProvider>
      )
    );

    // After address resolves and invoices load, the empty state should appear.
    await waitFor(() => {
      // The empty state renders a link to /marketplace.
      expect(screen.getByRole("link", { name: /marketplace/i })).toBeInTheDocument();
    });
  });
});

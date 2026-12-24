/**
 * ClaimPanel component tests — run with `npm run test:ui` (vitest + jsdom).
 *
 * The escrow claim loader and RPC submit are mocked so tests are fully offline
 * and deterministic.
 */
import { useEffect, useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { track } = vi.hoisted(() => ({
  track: vi.fn(),
}));

vi.mock("@/lib/stellar/freighter.js", () => ({
  connectFreighter: vi.fn(),
  getNetworkName: vi.fn(async () => "testnet"),
  getPublicKey: vi.fn(async () => null),
  getWalletAddress: vi.fn(async () => null),
  hasFreighter: vi.fn(() => false),
  isConnected: vi.fn(async () => false),
  signWithFreighter: vi.fn(),
}));

vi.mock("@/lib/stellar/rpc.js", () => ({
  buildSignSubmit: vi.fn(),
  buildClaimArgs: vi.fn((addr) => [addr]),
  extractSimError: vi.fn((raw) => raw),
}));

vi.mock("@/lib/escrow/claim.js", () => ({
  loadClaimState: vi.fn(),
  deriveClaimUi: vi.fn(),
}));

vi.mock("@/components/TxTrackerProvider.jsx", () => ({
  useTxTracker: vi.fn(() => ({ track })),
}));

import {
  buildSignSubmit,
  buildClaimArgs,
} from "@/lib/stellar/rpc.js";
import { loadClaimState, deriveClaimUi } from "@/lib/escrow/claim.js";
import { createWalletAdapter } from "@/lib/stellar/wallet/adapter.js";
import { useWallet, WalletProvider } from "@/components/wallet/WalletProvider.jsx";
import ClaimPanel from "@/components/invest/ClaimPanel.jsx";

const INVESTOR = "GABC1234567890123456789012345678901234567890123456789012";
const CONTRACT = "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";

const CLAIM_STATE = {
  claimablePayout: 26_875_000n,
  principal: 25_000_000n,
  yield: 1_875_000n,
  claimed: false,
  claimableAt: 0,
  errors: [],
};

function ConnectGate({ children }) {
  const { connect, address } = useWallet();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    connect()
      .then(() => active && setReady(true))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [connect]);
  return ready && address ? children : null;
}

function makeFakeAdapter(signTransaction) {
  return createWalletAdapter({
    id: "fake-wallet",
    name: "Fake Wallet",
    isAvailable: async () => true,
    connect: async () => INVESTOR,
    getAddress: async () => INVESTOR,
    getNetwork: async () => "testnet",
    signTransaction,
  });
}

function renderWithAdapter(adapter, ui) {
  return render(
    <WalletProvider adapters={[adapter]} renderPicker={false}>
      <ConnectGate>{ui}</ConnectGate>
    </WalletProvider>,
  );
}

function setClaimUi(mode, overrides = {}) {
  deriveClaimUi.mockReturnValue({ mode, ...CLAIM_STATE, ...overrides });
}

beforeEach(() => {
  vi.clearAllMocks();
  track.mockClear();
  buildSignSubmit.mockResolvedValue(undefined);
  loadClaimState.mockResolvedValue(CLAIM_STATE);
  setClaimUi("claim");
});

describe("ClaimPanel render modes", () => {
  it("renders the claim button with principal/yield in claim mode", async () => {
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    expect(await screen.findByRole("button", { name: /claim payout/i })).toBeInTheDocument();
    expect(screen.getByText(/Principal:/)).toBeInTheDocument();
    expect(screen.getByText("2.5")).toBeInTheDocument();
    expect(screen.getByText(/Yield:/)).toBeInTheDocument();
    expect(screen.getByText("0.1875")).toBeInTheDocument();
  });

  it("shows already-claimed message and no claim button in claimed mode", async () => {
    setClaimUi("claimed", { claimed: true });
    render(
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    expect(await screen.findByText(/already claimed/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /claim payout/i })).not.toBeInTheDocument();
  });

  it("shows lock countdown in locked mode and no claim button", async () => {
    setClaimUi("locked", { claimableAt: 2_000_000_100, secondsRemaining: 100 });
    render(
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    expect(await screen.findByText(/claim locked/i)).toBeInTheDocument();
    expect(screen.getByText(/100 second/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /claim payout/i })).not.toBeInTheDocument();
  });

  it("renders nothing in none mode", async () => {
    setClaimUi("none", { claimablePayout: 0n, principal: 0n, yield: 0n });
    const { container } = render(
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    await waitFor(() => {
      expect(container.querySelector(".claim-panel")).not.toBeInTheDocument();
    });
  });

  it("does not render without a connected wallet", async () => {
    const { container } = render(<ClaimPanel contractId={CONTRACT} investorAddress={null} />);
    expect(container.querySelector(".claim-panel")).not.toBeInTheDocument();
  });
});

describe("Claim signing and tx tracking", () => {
  it("signs claim_investor_payout with the registry contract id and tracks the hash", async () => {
    const hash = "abc123def456hash";
    buildSignSubmit.mockResolvedValue(hash);
    const adapter = makeFakeAdapter(async () => ({
      signedTxXdr: "SIGNED",
      signerAddress: INVESTOR,
    }));
    renderWithAdapter(adapter, <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />);

    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: /yes.*claim/i }));

    await waitFor(() => expect(buildSignSubmit).toHaveBeenCalled());
    const [method, args, signerAddress, , options] = buildSignSubmit.mock.calls[0];
    expect(method).toBe("claim_investor_payout");
    expect(args).toEqual([INVESTOR]);
    expect(signerAddress).toBe(INVESTOR);
    expect(options.contractId).toBe(CONTRACT);
    expect(track).toHaveBeenCalledWith(hash, expect.objectContaining({ label: expect.any(String) }));
  });

  it("opens confirmation dialog before signing", async () => {
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    expect(screen.getByRole("dialog")).toHaveAttribute("open");
  });

  it("shows success message after a successful claim", async () => {
    buildSignSubmit.mockResolvedValue("tx-hash");
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: /yes.*claim/i }));
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/payout claimed/i);
    });
  });

  it("shows error when the claim fails", async () => {
    buildSignSubmit.mockRejectedValue(new Error("Simulation failed — insufficient collateral"));
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: /yes.*claim/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
  });

  it("user cancellation shows neutral Signature cancelled copy, not an alert", async () => {
    const cancelErr = new Error("User declined");
    cancelErr.name = "SignatureCancelled";
    buildSignSubmit.mockRejectedValue(cancelErr);
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: /yes.*claim/i }));
    expect(await screen.findByText("Signature cancelled")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("uses buildClaimArgs to build the investor argument", async () => {
    renderWithAdapter(
      makeFakeAdapter(async () => ({ signedTxXdr: "SIGNED", signerAddress: INVESTOR })),
      <ClaimPanel contractId={CONTRACT} investorAddress={INVESTOR} />,
    );
    const btn = await screen.findByRole("button", { name: /claim payout/i });
    await userEvent.click(btn);
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: /yes.*claim/i }));
    await waitFor(() => expect(buildClaimArgs).toHaveBeenCalledWith(INVESTOR));
  });
});

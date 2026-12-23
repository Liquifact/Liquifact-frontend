import React from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/stellar/freighter.js", () => ({
  hasFreighter: vi.fn(() => false),
  isConnected: vi.fn(async () => false),
  connectFreighter: vi.fn(),
  getWalletAddress: vi.fn(async () => null),
  getPublicKey: vi.fn(async () => null),
  getNetworkName: vi.fn(async () => "testnet"),
  signWithFreighter: vi.fn(),
}));
vi.mock("@/lib/stellar/fund", () => ({
  prepareFund: vi.fn(),
  signAndSubmit: vi.fn(),
}));
vi.mock("@/lib/stellar/rpc", () => ({
  extractSimError: vi.fn((raw) => raw),
  getRpcServer: vi.fn(),
}));
vi.mock("@/lib/stellar/pollTx", () => ({
  pollTransaction: vi.fn(() => new Promise(() => {})),
  RESULT: { SUCCESS: "SUCCESS", FAILED: "FAILED", NOT_FOUND_TIMEOUT: "NOT_FOUND_TIMEOUT" },
}));
vi.mock("@/lib/stellar/networkGuard", () => ({
  assertWalletNetwork: vi.fn(),
  NetworkMismatchError: class NetworkMismatchError extends Error {},
}));

import { prepareFund, signAndSubmit } from "@/lib/stellar/fund";
import { assertWalletNetwork } from "@/lib/stellar/networkGuard";
import { createWalletAdapter, SignatureCancelled } from "@/lib/stellar/wallet/adapter";
import { getDefaultStore } from "@/lib/stellar/txStore";
import { TxTrackerProvider } from "@/components/TxTrackerProvider";
import { WalletProvider } from "@/components/wallet/WalletProvider";
import { useOnChainFund } from "@/lib/hooks/useOnChainFund";

const address = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const hash = "a".repeat(64);
const ALT_CONTRACT = "CA3D5KRYMCMUZKMAQTCZZRM5RUMSSS6RIYRHQD2ELHSH4ENCQA6KZ7PW";
const invoice = { id: "INV_0001", amount: 10, fundedAmount: 2, currency: "USDC" };
const mockPrepared = { toXDR: () => "mock-xdr", hash: () => Buffer.from(hash, "hex") };

let fakeAdapter;

function makeWrapper(adapter) {
  return function Wrapper({ children }) {
    return (
      <TxTrackerProvider>
        <WalletProvider adapters={[adapter]}>{children}</WalletProvider>
      </TxTrackerProvider>
    );
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  getDefaultStore().clear();
  assertWalletNetwork.mockResolvedValue("testnet");
  prepareFund.mockResolvedValue({
    prepared: mockPrepared,
    fee: "100",
    minResourceFee: "100",
    hash,
  });
  signAndSubmit.mockResolvedValue({ status: "SUCCESS", hash });
  fakeAdapter = createWalletAdapter({
    id: "fake",
    name: "Fake Wallet",
    isAvailable: vi.fn(async () => true),
    connect: vi.fn(async () => address),
    getAddress: vi.fn(async () => address),
    getNetwork: vi.fn(async () => "testnet"),
    signTransaction: vi.fn(async (xdr, opts) => ({
      signedTxXdr: `SIGNED:${xdr}`,
      signerAddress: opts?.address ?? address,
    })),
  });
});

describe("useOnChainFund", () => {
  it("connects a wallet successfully via useWallet adapter", async () => {
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });

    await act(async () => result.current.connect());

    expect(result.current.address).toBe(address);
    expect(result.current.walletName).toBe("Fake Wallet");
    expect(result.current.state.message).toBe("Wallet connected.");
    expect(result.current.state.kind).toBe("neutral");
  });

  it("reports a wallet connection failure", async () => {
    fakeAdapter = createWalletAdapter({
      ...fakeAdapter,
      connect: vi.fn().mockRejectedValue(new Error("Wallet unavailable")),
    });
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });

    await act(async () => result.current.connect());

    expect(result.current.address).toBe("");
    expect(result.current.state.message).toBe("Wallet unavailable");
    expect(result.current.state.kind).toBe("err");
  });

  it("does not submit when no wallet is connected", async () => {
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });

    await act(async () => result.current.fund(invoice, "1", vi.fn()));

    expect(result.current.state.message).toBe("Connect a wallet before funding.");
    expect(prepareFund).not.toHaveBeenCalled();
    expect(signAndSubmit).not.toHaveBeenCalled();
  });

  it("rejects an amount greater than the invoice's remaining capacity", async () => {
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(invoice, "9", vi.fn()));

    expect(result.current.state.message).toBe("Amount exceeds this invoice's remaining capacity.");
    expect(prepareFund).not.toHaveBeenCalled();
  });

  it("uses the per-invoice contract id resolved by the detail page", async () => {
    const customInvoice = { ...invoice, id: "INV_CUSTOM" };
    const { result } = renderHook(() => useOnChainFund(customInvoice.id, vi.fn(), ALT_CONTRACT), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(customInvoice, "1", vi.fn()));

    expect(prepareFund).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: ALT_CONTRACT, investor: address })
    );
    expect(signAndSubmit).toHaveBeenCalledOnce();
  });

  it.each([
    ["not passed", undefined],
    ["explicitly null", null],
  ])("never falls back to CONTRACT_ID when no escrow can be resolved (%s)", async (_label, contractArg) => {
    const unknownInvoice = { ...invoice, id: "INV_UNREGISTERED" };
    const { result } = renderHook(
      () => useOnChainFund(unknownInvoice.id, vi.fn(), contractArg),
      { wrapper: makeWrapper(fakeAdapter) }
    );
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(unknownInvoice, "1", vi.fn()));

    expect(prepareFund).not.toHaveBeenCalled();
    expect(signAndSubmit).not.toHaveBeenCalled();
    expect(result.current.state.kind).toBe("err");
    expect(result.current.state.message).toMatch(/contract not registered/i);
  });

  it("passes the adapter signTransaction through signAndSubmit and shows refresh warning on refresh failure", async () => {
    signAndSubmit.mockImplementation(async ({ prepared, investor, sign }) => {
      const signed = await sign(prepared.toXDR(), { address: investor });
      expect(signed.signedTxXdr).toBe("SIGNED:mock-xdr");
      return { status: "SUCCESS", hash };
    });
    const refresh = vi.fn().mockRejectedValue(new Error("Refresh failed"));
    const { result } = renderHook(() => useOnChainFund(invoice.id, refresh), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(invoice, "1", refresh));

    expect(fakeAdapter.signTransaction).toHaveBeenCalledTimes(1);
    expect(result.current.state.phase).toBe("Confirmed");
    expect(result.current.state.message).toBe("Funding confirmed. Invoice refresh failed; reload to update its balance.");
    expect(result.current.state.hash).toBe(hash);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("blocks another contribution after a timeout", async () => {
    signAndSubmit.mockResolvedValue({ status: "TIMEOUT", hash });
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(invoice, "1", vi.fn()));
    await act(async () => result.current.fund(invoice, "1", vi.fn()));

    expect(result.current.pending).toBe(true);
    expect(result.current.state.phase).toBe("Pending confirmation");
    expect(signAndSubmit).toHaveBeenCalledOnce();
  });

  it("reports an on-chain failure", async () => {
    signAndSubmit.mockResolvedValue({ status: "FAILED", hash });
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(invoice, "1", vi.fn()));

    expect(result.current.state.phase).toBe("Failed");
    expect(result.current.state.message).toBe("The transaction failed on-chain.");
    expect(result.current.state.kind).toBe("err");
  });

  it("treats a cancelled signature as a neutral outcome", async () => {
    signAndSubmit.mockRejectedValue(new SignatureCancelled());
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    await act(async () => result.current.fund(invoice, "1", vi.fn()));

    expect(result.current.state.phase).toBe("");
    expect(result.current.state.message).toBe("Signature cancelled");
    expect(result.current.state.kind).toBe("neutral");
  });

  it("ignores concurrent funding calls while a submission is locked", async () => {
    let finish;
    signAndSubmit.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { result } = renderHook(() => useOnChainFund(invoice.id, vi.fn()), {
      wrapper: makeWrapper(fakeAdapter),
    });
    await act(async () => result.current.connect());

    let firstCall;
    await act(async () => {
      firstCall = result.current.fund(invoice, "1", vi.fn());
      await Promise.resolve();
      await result.current.fund(invoice, "1", vi.fn());
    });
    expect(signAndSubmit).toHaveBeenCalledOnce();

    await act(async () => {
      finish({ status: "SUCCESS", hash });
      await firstCall;
    });
    expect(result.current.state.phase).toBe("Confirmed");
  });
});

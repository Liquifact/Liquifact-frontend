import { useEffect, useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BalanceHint from "@/components/wallet/BalanceHint";
import { createWalletAdapter, SignatureCancelled } from "@/lib/stellar/wallet/adapter";
import { useWallet, WalletProvider } from "@/components/wallet/WalletProvider.jsx";

vi.mock("@/lib/stellar/freighter.js", () => ({
  connectFreighter: vi.fn(),
  getNetworkName: vi.fn(async () => "testnet"),
  getPublicKey: vi.fn(async () => null),
  getWalletAddress: vi.fn(async () => null),
  hasFreighter: vi.fn(() => false),
  isConnected: vi.fn(async () => false),
  signWithFreighter: vi.fn(),
}));

const ADDR = `G${"B".repeat(55)}`;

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
    connect: async () => ADDR,
    getAddress: async () => ADDR,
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
const funded = {
  balances: [
    { code: "XLM", issuer: null, balance: "10000.0000000", limit: null },
    { code: "USDC", issuer: "GISSUER", balance: "25", limit: "1000" },
  ],
  subentryCount: 1,
  numSponsoring: 0,
  numSponsored: 0,
};

describe("BalanceHint", () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders nothing without a wallet address", () => {
    const { container } = render(<BalanceHint currency="XLM" address={null} amount="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows balance and spendable for a funded account", async () => {
    const load = vi.fn(async () => funded);
    render(<BalanceHint currency="XLM" address={ADDR} amount="" loadBalancesFn={load} />);
    await waitFor(() => expect(screen.getByText(/spendable 9997.5/)).toBeTruthy());
    expect(screen.getByText(/Balance: 10000.0000000 XLM/)).toBeTruthy();
  });

  it("Use max fills the spendable amount", async () => {
    const user = userEvent.setup();
    const onUseMax = vi.fn();
    render(<BalanceHint currency="XLM" address={ADDR} amount="" loadBalancesFn={async () => funded} onUseMax={onUseMax} />);
    await waitFor(() => screen.getByRole("button", { name: "Use max" }));
    await user.click(screen.getByRole("button", { name: "Use max" }));
    expect(onUseMax).toHaveBeenCalledWith("9997.5");
  });

  it("reports invalid when amount exceeds spendable", async () => {
    const onValidation = vi.fn();
    render(<BalanceHint currency="XLM" address={ADDR} amount="50000" loadBalancesFn={async () => funded} onValidation={onValidation} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(onValidation).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false }));
  });

  it("shows the unfunded state with a Friendbot link", async () => {
    render(<BalanceHint currency="XLM" address={ADDR} amount="" loadBalancesFn={async () => ({ unfunded: true, balances: [], subentryCount: 0, numSponsored: 0, numSponsoring: 0 })} />);
    await waitFor(() => expect(screen.getByText(/isn’t funded/)).toBeTruthy());
    expect(screen.getByRole("link", { name: "Friendbot" })).toBeTruthy();
  });

  it("offers Add trustline for a missing token trustline and reloads on success", async () => {
    const user = userEvent.setup();
    const noUsdc = { ...funded, balances: funded.balances.filter((b) => b.code === "XLM") };
    const load = vi.fn().mockResolvedValueOnce(noUsdc).mockResolvedValueOnce(funded);
    const addT = vi.fn(async () => ({}));
    render(<BalanceHint currency="USDC" address={ADDR} amount="" loadBalancesFn={load} addTrustlineFn={addT} />);
    await waitFor(() => expect(screen.getByText(/No USDC trustline/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /Add USDC trustline/ }));
    expect(addT).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText(/Balance: 25 USDC/)).toBeTruthy());
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shows an error state with Retry on load failure", async () => {
    const user = userEvent.setup();
    const load = vi.fn().mockRejectedValueOnce(new Error("horizon down")).mockResolvedValueOnce(funded);
    render(<BalanceHint currency="XLM" address={ADDR} amount="" loadBalancesFn={load} />);
    await waitFor(() => expect(screen.getByText(/Couldn’t check your balance/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText(/spendable/)).toBeTruthy());
  });

  it("reloads when the wallet address changes", async () => {
    const load = vi.fn(async () => funded);
    const { rerender } = render(<BalanceHint currency="XLM" address={ADDR} amount="" loadBalancesFn={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    rerender(<BalanceHint currency="XLM" address={`G${"C".repeat(55)}`} amount="" loadBalancesFn={load} />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("adds a trustline through the active non-Freighter adapter signer", async () => {
    const user = userEvent.setup();
    const noUsdc = { ...funded, balances: funded.balances.filter((b) => b.code === "XLM") };
    const load = vi.fn().mockResolvedValueOnce(noUsdc).mockResolvedValueOnce(funded);
    const addT = vi.fn(async () => ({}));
    const signTransaction = vi.fn(async (xdr, options) => ({
      signedTxXdr: `SIGNED:${xdr}`,
      signerAddress: options.address,
    }));
    const adapter = makeFakeAdapter(signTransaction);

    renderWithAdapter(
      adapter,
      <BalanceHint currency="USDC" address={ADDR} amount="" loadBalancesFn={load} addTrustlineFn={addT} />,
    );

    await waitFor(() => expect(screen.getByText(/No USDC trustline/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /Add USDC trustline/ }));
    await waitFor(() => expect(addT).toHaveBeenCalledTimes(1));

    const options = addT.mock.calls[0][0];
    expect(options.address).toBe(ADDR);
    expect(options.signFn).toBeTypeOf("function");
    expect(options.getNetwork).toBeTypeOf("function");
    expect(await options.getNetwork()).toBe("testnet");
    expect(await options.signFn("RAW_XDR", "passphrase")).toBe("SIGNED:RAW_XDR");
    expect(signTransaction).toHaveBeenCalledWith("RAW_XDR", {
      networkPassphrase: "passphrase",
      address: ADDR,
    });
    await waitFor(() => expect(screen.getByText(/Balance: 25 USDC/)).toBeTruthy());
  });

  it("shows neutral Signature cancelled copy when the adapter cancels a trustline", async () => {
    const user = userEvent.setup();
    const noUsdc = { ...funded, balances: funded.balances.filter((b) => b.code === "XLM") };
    const addT = vi.fn().mockRejectedValue(new SignatureCancelled());
    const adapter = makeFakeAdapter(vi.fn(async () => ({ signedTxXdr: "x", signerAddress: ADDR })));

    renderWithAdapter(
      adapter,
      <BalanceHint currency="USDC" address={ADDR} amount="" loadBalancesFn={async () => noUsdc} addTrustlineFn={addT} />,
    );

    await waitFor(() => expect(screen.getByText(/No USDC trustline/)).toBeTruthy());
    await user.click(screen.getByRole("button", { name: /Add USDC trustline/ }));
    expect(await screen.findByText("Signature cancelled")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

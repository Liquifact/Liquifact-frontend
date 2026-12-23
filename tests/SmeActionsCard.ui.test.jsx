import { useEffect, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import SmeActionsCard from "../components/sme/SmeActionsCard.jsx";
import { I18nProvider } from "../lib/i18n/I18nProvider.jsx";
import { getDictionary } from "../lib/i18n/index.js";
import { createWalletAdapter, SignatureCancelled } from "../lib/stellar/wallet/adapter.js";
import { useWallet, WalletProvider } from "../components/wallet/WalletProvider.jsx";
import { readSmeEscrow, submitSmeAction } from "../lib/stellar/soroban.js";

vi.mock("../lib/stellar/freighter.js", () => ({
  connectFreighter: vi.fn(),
  getNetworkName: vi.fn(async () => "testnet"),
  getPublicKey: vi.fn(async () => null),
  getWalletAddress: vi.fn(async () => null),
  hasFreighter: vi.fn(() => false),
  isConnected: vi.fn(async () => false),
  signWithFreighter: vi.fn(),
}));
vi.mock("../lib/stellar/soroban.js", () => ({
  readSmeEscrow: vi.fn(),
  submitSmeAction: vi.fn(),
}));

const snapshot = {
  escrow: { sme_address: "GSME", status: 1, funded_amount: 1_000_000_000n },
  readiness: {
    ready_now: false,
    funded: true,
    maturity_reached: false,
    no_legal_hold: false,
  },
  protocolFeeBps: 100,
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

function makeFakeAdapter({ address = "GSME", signTransaction } = {}) {
  return createWalletAdapter({
    id: "fake-wallet",
    name: "Fake Wallet",
    isAvailable: async () => true,
    connect: async () => address,
    getAddress: async () => address,
    getNetwork: async () => "testnet",
    signTransaction:
      signTransaction ??
      vi.fn(async (xdr, options) => ({
        signedTxXdr: `SIGNED:${xdr}`,
        signerAddress: options?.address ?? address,
      })),
  });
}

function renderCard(adapter, props = {}) {
  return render(
    <WalletProvider adapters={[adapter]} renderPicker={false}>
      <ConnectGate>
        <SmeActionsCard contractId="CESCROW" currency="USDC" {...props} />
      </ConnectGate>
    </WalletProvider>,
  );
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  readSmeEscrow.mockResolvedValue(snapshot);
});

describe("SmeActionsCard", () => {
  it("is hidden when the connected account is not the SME", async () => {
    const adapter = makeFakeAdapter({ address: "GOTHER" });
    readSmeEscrow.mockResolvedValue({
      ...snapshot,
      escrow: { ...snapshot.escrow, sme_address: "GSME" },
    });
    renderCard(adapter);
    await waitFor(() => expect(readSmeEscrow).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "SME actions" })).toBeNull();
  });

  it("shows readiness reasons for unavailable settlement", async () => {
    renderCard(makeFakeAdapter());
    expect(await screen.findByText("Maturity has not been reached.")).toBeTruthy();
    expect(screen.getByText("A legal hold is active.")).toBeTruthy();
  });

  it("requires confirmation, submits, and refreshes after success", async () => {
    const onRefresh = vi.fn();
    submitSmeAction.mockResolvedValue({ hash: "TX_HASH" });
    renderCard(makeFakeAdapter(), { onRefresh });
    const withdraw = await screen.findByRole("button", { name: "Withdraw liquidity" });
    expect(withdraw.disabled).toBe(false);
    fireEvent.click(withdraw);
    expect(submitSmeAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));
    await screen.findByText("Transaction confirmed: TX_HASH");
    expect(submitSmeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        contractId: "CESCROW",
        source: "GSME",
        method: "withdraw",
        sign: expect.any(Function),
        getNetwork: expect.any(Function),
      }),
    );
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(readSmeEscrow).toHaveBeenCalledTimes(2);
  });

  it("signs an SME action through the active non-Freighter adapter", async () => {
    const signTransaction = vi.fn(async (xdr, options) => ({
      signedTxXdr: `SIGNED:${xdr}`,
      signerAddress: options.address,
    }));
    const adapter = makeFakeAdapter({ signTransaction });
    submitSmeAction.mockImplementation(async (args) => {
      expect(args.sign).toBeTypeOf("function");
      expect(args.getNetwork).toBeTypeOf("function");
      expect(await args.getNetwork()).toBe("testnet");
      expect(await args.sign("RAW_XDR", "passphrase")).toBe("SIGNED:RAW_XDR");
      return { hash: "TX_HASH" };
    });

    renderCard(adapter);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw liquidity" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));

    await screen.findByText("Transaction confirmed: TX_HASH");
    expect(signTransaction).toHaveBeenCalledWith("RAW_XDR", {
      networkPassphrase: "passphrase",
      address: "GSME",
    });
  });

  it("shows wallet rejection and leaves the action available to retry", async () => {
    submitSmeAction.mockRejectedValue(new Error("User rejected the request."));
    renderCard(makeFakeAdapter());
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw liquidity" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));
    expect(await screen.findByText("User rejected the request.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirm and sign" }).disabled).toBe(false);
  });

  it("renders translated headings, buttons, and reasons in Spanish", async () => {
    render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <SmeActionsCard contractId="CESCROW" currency="USDC" />
      </I18nProvider>,
    );
    expect(
      await screen.findByRole("region", { name: "Acciones de la pyme" }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Retirar liquidez" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Liquidar factura" })).toBeTruthy();
    expect(screen.getByText("Aún no se ha alcanzado el vencimiento.")).toBeTruthy();
    expect(screen.getByText("Hay una retención legal activa.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retirar liquidez" }));
    expect(screen.getByRole("heading", { name: "Confirmar retiro" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Confirmar y firmar" })).toBeTruthy();
  });

  it("shows a pending notice with an explorer link on polling timeout", async () => {
    submitSmeAction.mockResolvedValue({ hash: "TX_PENDING_HASH", status: "pending" });
    render(<SmeActionsCard contractId="CESCROW" currency="USDC" />);
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw liquidity" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));
    const link = await screen.findByRole("link", { name: "View on Stellar Explorer" });
    expect(link.getAttribute("href")).toContain("/tx/TX_PENDING_HASH");
  });

  it("shows neutral Signature cancelled copy when the adapter cancels", async () => {
    submitSmeAction.mockRejectedValue(new SignatureCancelled());
    renderCard(makeFakeAdapter());
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw liquidity" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm and sign" }));
    const message = await screen.findByText("Signature cancelled");
    expect(message.closest(".notice").className).not.toContain("notice-err");
    expect(screen.getByRole("button", { name: "Withdraw liquidity" }).disabled).toBe(false);
  });
});

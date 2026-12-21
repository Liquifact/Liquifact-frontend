import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getDictionary } from "@/lib/i18n";

const trackerMock = vi.hoisted(() => ({
  transactions: [],
  track: vi.fn(async () => {}),
}));

vi.mock("@/components/TxTrackerProvider", () => ({
  useTxTracker: () => ({
    transactions: trackerMock.transactions,
    pendingCount: 0,
    track: trackerMock.track,
  }),
}));

const receiptMocks = vi.hoisted(() => ({
  store: new Map(),
  getInvoice: vi.fn(),
  getWalletAddress: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ getInvoice: receiptMocks.getInvoice }));
vi.mock("@/lib/stellar/freighter", () => ({ getWalletAddress: receiptMocks.getWalletAddress }));
vi.mock("@/lib/stellar/txStore", () => ({ getDefaultStore: () => receiptMocks.store }));
vi.mock("@/lib/stellar", () => ({
  explorerTxUrl: (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }) => <a href={href} {...props}>{children}</a>,
}));

const { default: ActivityHistory } = await import("@/app/activity/ActivityHistory.jsx");
const { default: Receipt } = await import("@/app/marketplace/[id]/receipt/Receipt.jsx");
const { default: TxReview } = await import("@/components/invest/TxReview.jsx");

function renderEs(ui) {
  return render(
    <I18nProvider locale="es" dict={getDictionary("es")}>{ui}</I18nProvider>,
  );
}

beforeEach(() => {
  trackerMock.transactions = [];
  trackerMock.track.mockClear();
  receiptMocks.store.clear();
  receiptMocks.getInvoice.mockReset();
  receiptMocks.getWalletAddress.mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ActivityHistory (es)", () => {
  const transactions = [
    {
      hash: "b".repeat(64),
      label: "Fondo INV_ES",
      invoiceId: "INV_ES",
      status: "PENDING",
      createdAt: Date.UTC(2026, 0, 2, 12, 0, 0),
    },
    {
      hash: "c".repeat(64),
      label: "Pago antiguo",
      invoiceId: "INV_2",
      status: "SUCCESS",
      createdAt: Date.UTC(2026, 0, 1, 12, 0, 0),
    },
  ];

  it("renders Spanish headings, labels, tabs and statuses", () => {
    trackerMock.transactions = transactions;
    renderEs(<ActivityHistory />);

    expect(screen.getByRole("heading", { level: 1, name: "Historial de transacciones" })).toBeInTheDocument();
    expect(screen.getByText("Actividad de la cuenta")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Filtrar transacciones por estado" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Todas/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Pendientes/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Confirmadas/ })).toBeInTheDocument();
    expect(screen.getByLabelText("ID de factura")).toHaveAttribute("placeholder", "Filtrar por factura");
    expect(screen.getByLabelText("Buscar")).toHaveAttribute("placeholder", "Descripción o hash de transacción");
    expect(screen.getByText("Mostrando 2 de 2 transacciones")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Transacción" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Factura" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Estado" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Creada" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Acciones" })).toBeInTheDocument();
    expect(screen.getByText("Pendiente")).toBeInTheDocument();
    expect(screen.getByText("Confirmada")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Explorador" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Volver a comprobar" })).toBeInTheDocument();
    expect(screen.getByText(new Date(transactions[0].createdAt).toLocaleString("es"))).toBeInTheDocument();
  });

  it("renders the Spanish empty state", () => {
    renderEs(<ActivityHistory />);
    expect(screen.getByRole("status")).toHaveTextContent("Aún no hay transacciones.");
  });

  it("exports CSV with translated headers in stable column order", async () => {
    trackerMock.transactions = transactions;
    const createdBlobs = [];
    class CaptureBlob {
      constructor(parts, options) {
        this.parts = parts;
        this.type = options?.type;
      }
    }
    vi.stubGlobal("Blob", CaptureBlob);
    URL.createObjectURL = vi.fn((blob) => {
      createdBlobs.push(blob);
      return "blob:test";
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const user = userEvent.setup();
    renderEs(<ActivityHistory />);
    await user.click(screen.getByRole("button", { name: "Exportar CSV" }));

    expect(createdBlobs).toHaveLength(1);
    const csv = createdBlobs[0].parts.join("").replace(/^\uFEFF/, "");
    const [header, firstRow] = csv.split("\r\n");
    expect(header).toBe("Hash de la transacción,Descripción,ID de factura,Estado,Creada el (UTC)");
    expect(firstRow.startsWith(`${"b".repeat(64)},Fondo INV_ES,INV_ES,PENDING,2026-01-02T12:00:00.000Z`)).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("Se exportaron 2 transacciones.");
  });
});

describe("Receipt (es)", () => {
  const hash = "a".repeat(64);
  const invoice = {
    id: "INV_ES",
    sme: "Acme SA",
    debtor: "Globex",
    amount: 25000,
    currency: "USDC",
    yieldBps: 850,
    dueDate: "2026-12-31T00:00:00.000Z",
  };

  beforeEach(() => {
    receiptMocks.getWalletAddress.mockResolvedValue(null);
    receiptMocks.getInvoice.mockResolvedValue({ data: invoice });
    receiptMocks.store.set(hash, {
      hash,
      invoiceId: "INV_ES",
      status: "SUCCESS",
      label: "Fund INV_ES (25000 USDC)",
      createdAt: Date.UTC(2026, 10, 22, 12, 0, 0),
      updatedAt: Date.UTC(2026, 10, 22, 12, 0, 5),
    });
  });

  it("renders Spanish labels and localized dates and amounts", async () => {
    renderEs(<Receipt invoiceId="INV_ES" txHash={hash} />);

    const article = await screen.findByRole("article", { name: "Recibo de financiación" });
    expect(within(article).getByText("LiquiFact · Recibo de financiación on-chain")).toBeInTheDocument();
    expect(within(article).getByText("Deudor: Globex")).toBeInTheDocument();
    expect(within(article).getByText(/^Emitido el /)).toBeInTheDocument();
    expect(within(article).getByRole("heading", { name: "Contribución" })).toBeInTheDocument();
    expect(within(article).getByText("Importe financiado")).toBeInTheDocument();
    expect(within(article).getAllByText("25.000 USDC")).toHaveLength(2);
    expect(within(article).getByText("Estado")).toBeInTheDocument();
    expect(within(article).getByText("Confirmado")).toBeInTheDocument();
    expect(within(article).getByText("Red")).toBeInTheDocument();
    expect(within(article).getByText("Confirmado el")).toBeInTheDocument();
    expect(within(article).getByText("22 nov 2026")).toBeInTheDocument();
    expect(within(article).getByText("Hash de la transacción")).toBeInTheDocument();
    expect(within(article).getByText("Explorador de bloques")).toBeInTheDocument();
    expect(within(article).getByRole("heading", { name: "Condiciones de la factura" })).toBeInTheDocument();
    expect(within(article).getByText("ID de factura")).toBeInTheDocument();
    expect(within(article).getByText("Valor nominal")).toBeInTheDocument();
    expect(within(article).getByText("Rendimiento del inversor")).toBeInTheDocument();
    expect(within(article).getByText((content) => content.replace(/\u00a0/g, " ") === "8,50 %")).toBeInTheDocument();
    expect(within(article).getByText("Fecha de vencimiento")).toBeInTheDocument();
    expect(within(article).getByText("31 dic 2026")).toBeInTheDocument();
    expect(within(article).getByText("Referencia: liquifact-receipt-INV_ES-aaaaaaaa.pdf")).toBeInTheDocument();
    expect(within(article).getByText("Verificado a partir del registro local de transacciones de Stellar")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Volver a la factura INV_ES" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Imprimir recibo" })).toBeInTheDocument();
  });

  it("renders the Spanish not-found state", async () => {
    receiptMocks.store.clear();
    renderEs(<Receipt invoiceId="INV_ES" txHash={"f".repeat(64)} />);

    expect(await screen.findByRole("heading", { name: "Recibo no encontrado" })).toBeInTheDocument();
    expect(screen.getByText(/No encontramos un recibo de financiación confirmado/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver a la factura" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mercado" })).toBeInTheDocument();
  });
});

describe("TxReview (es)", () => {
  const escrow = "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  it("renders Spanish copy and locale-formatted amount and fee", () => {
    renderEs(
      <TxReview
        open
        amount="12500.5"
        currency="XLM"
        escrow={escrow}
        fee="1000"
        network="testnet"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Revisar transacción" })).toBeInTheDocument();
    expect(
      screen.getByText("Revisa los parámetros de la transacción antes de abrir Freighter para firmar."),
    ).toBeInTheDocument();
    expect(screen.getByText("Importe")).toBeInTheDocument();
    expect(screen.getByTestId("review-amount").textContent).toBe("12.500,5 XLM");
    expect(screen.getByText("Depósito en garantía de destino")).toBeInTheDocument();
    expect(screen.getByText("Comisión estimada")).toBeInTheDocument();
    expect(screen.getByTestId("review-fee").textContent).toBe("0,0001 XLM");
    expect(screen.getByText("Red")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar y firmar" })).toBeInTheDocument();
  });

  it("renders the Spanish signing label while busy", () => {
    renderEs(
      <TxReview
        open
        amount="5"
        currency="XLM"
        escrow={escrow}
        fee="100"
        busy
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByRole("button", { name: "Firmando…" })).toBeInTheDocument();
  });
});

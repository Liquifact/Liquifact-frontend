import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import SmeDashboard from "../app/sme/SmeDashboard.jsx";
import { I18nProvider } from "../lib/i18n/I18nProvider";
import en from "../lib/i18n/dictionaries/en.js";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/sme/SmeActionsCard", () => ({
  default: ({ contractId, currency }) => (
    <section data-testid="sme-actions-card" data-contract={contractId} data-currency={currency}>
      Actions for {contractId}
    </section>
  ),
}));

const SME = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const OTHER = "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR";

const INVOICES = [
  {
    id: "INV_1",
    sme: "Acme Components",
    debtor: "Globex Retail",
    smeAddress: SME,
    status: "funded",
    currency: "USDC",
    amount: 100,
    fundedAmount: 100,
    yieldBps: 800,
    dueDate: "2099-01-17",
    onChain: true,
  },
  {
    id: "INV_2",
    sme: "Acme Components",
    debtor: "Initech Wholesale",
    smeAddress: SME,
    status: "open",
    currency: "USDC",
    amount: 200,
    fundedAmount: 50,
    yieldBps: 650,
    dueDate: "2099-02-01",
    onChain: false,
  },
  {
    id: "INV_3",
    sme: "Someone Else",
    debtor: "Other Debtor",
    smeAddress: OTHER,
    status: "open",
    currency: "USDC",
    amount: 50,
    fundedAmount: 0,
    yieldBps: 700,
    dueDate: "2099-03-01",
    onChain: true,
  },
];

function makeProps(overrides = {}) {
  const resolveEscrow = vi.fn((invoice) => ({ contractId: `CESCROW_${invoice.id}` }));
  const readEscrow = vi.fn(async ({ contractId }) => ({
    escrow: {
      sme_address: SME,
      status: contractId === "CESCROW_INV_1" ? 1 : 0,
      funded_amount: contractId === "CESCROW_INV_1" ? 100_0000000n : 0n,
    },
    readiness: {
      ready_now: false,
      funded: contractId === "CESCROW_INV_1",
      maturity_reached: false,
      no_legal_hold: true,
    },
    protocolFeeBps: 100,
  }));
  return {
    getAddress: vi.fn(async () => SME),
    loadInvoices: vi.fn(async () => ({ data: INVOICES, offline: false })),
    resolveEscrow,
    readEscrow,
    ...overrides,
  };
}

function renderDashboard(props) {
  return render(
    <I18nProvider locale="en" dict={en}>
      <SmeDashboard {...props} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("SmeDashboard", () => {
  it("shows a connect prompt instead of a table when no wallet is connected", async () => {
    const props = makeProps({ getAddress: vi.fn(async () => null) });
    renderDashboard(props);

    expect(await screen.findByRole("heading", { name: "Connect your wallet" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(props.loadInvoices).not.toHaveBeenCalled();
  });

  it("lists only the issuer's invoices and reads each on-chain row with its own escrow contract", async () => {
    const props = makeProps();
    renderDashboard(props);

    expect(await screen.findByText("INV_1")).toBeInTheDocument();
    expect(screen.getByText("INV_2")).toBeInTheDocument();
    expect(screen.queryByText("INV_3")).toBeNull();

    await waitFor(() => expect(props.readEscrow).toHaveBeenCalledTimes(1));
    expect(props.readEscrow).toHaveBeenCalledWith({
      contractId: "CESCROW_INV_1",
      source: SME,
    });
    expect(props.resolveEscrow).toHaveBeenCalledTimes(1);
    expect(props.resolveEscrow).toHaveBeenCalledWith(INVOICES[0]);

    const table = screen.getByRole("table", { name: "Invoices issued by your wallet" });
    expect(within(table).getByRole("link", { name: "INV_1" })).toHaveAttribute(
      "href",
      "/marketplace/INV_1",
    );
    expect(within(table).getByRole("link", { name: "View invoice INV_1" })).toHaveAttribute(
      "href",
      "/marketplace/INV_1",
    );
    expect(within(table).getAllByRole("progressbar")).toHaveLength(2);
    expect(table.querySelector("[data-due-status]")).not.toBeNull();

    const readyBadge = screen.getByText("Action ready").closest("[data-action-ready]");
    expect(readyBadge).toHaveAttribute("data-action-ready", "true");
  });

  it("renders per-currency totals and status groups", async () => {
    const props = makeProps();
    renderDashboard(props);

    await screen.findByText("INV_1");
    expect(screen.getByText("Raised in USDC")).toBeInTheDocument();
    expect(screen.getAllByText("150 USDC")).toHaveLength(2);
    expect(screen.getByLabelText("Open: 1")).toBeInTheDocument();
    expect(screen.getByLabelText("Funded: 1")).toBeInTheDocument();
  });

  it("opens SmeActionsCard inline for an on-chain row", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    renderDashboard(props);

    const button = await screen.findByRole("button", { name: "Manage actions" });
    expect(button).toHaveAttribute("aria-expanded", "false");

    await user.click(button);

    const card = screen.getByTestId("sme-actions-card");
    expect(card).toHaveAttribute("data-contract", "CESCROW_INV_1");
    expect(card).toHaveAttribute("data-currency", "USDC");
    expect(screen.getByRole("button", { name: "Hide actions" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("shows an empty state when the wallet has not issued any invoices", async () => {
    const props = makeProps({
      loadInvoices: vi.fn(async () => ({ data: [INVOICES[2]], offline: false })),
    });
    renderDashboard(props);

    expect(await screen.findByRole("heading", { name: "No invoices yet" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

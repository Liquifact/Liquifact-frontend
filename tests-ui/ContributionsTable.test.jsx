import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ContributionsTable from "@/components/invoice/ContributionsTable";
import InvoiceDetail from "@/app/marketplace/[id]/InvoiceDetail";
import { NotificationsProvider } from "@/components/NotificationsProvider";
import * as api from "@/lib/api";

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/stellar/wallet/freighter-adapter", () => ({
  freighterAdapter: {
    id: "freighter",
    name: "Freighter",
    getAddress: vi.fn(async () => null),
  },
}));

const G = (n) => `G${String(n).padStart(55, "A")}`;
const ME = G(777);

describe("ContributionsTable", () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders amount, truncated investor, time, and highlights the connected investor", async () => {
    const loader = vi.fn(async () => ({
      data: [
        { id: "c1", investor: ME, amount: 500, createdAt: "2026-01-15T14:30:00Z" },
        { id: "c2", investor: G(2), amount: 250, createdAt: "2026-01-14T09:15:00Z" },
      ],
      nextCursor: null,
      offline: false,
    }));

    render(
      <ContributionsTable
        invoiceId="INV-1"
        currency="USDC"
        connectedAddress={ME}
        listContributionsFn={loader}
      />
    );

    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
    expect(screen.getByText("Investor")).toBeTruthy();
    expect(screen.getByText("Amount")).toBeTruthy();
    expect(screen.getByText("Time")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute("data-you")).toBe("true");
    expect(rows[1].getAttribute("data-you")).toBeNull();
    expect(rows[0].textContent).toContain("500");
    expect(rows[0].textContent).toContain("…");
  });

  it("appends the next page on Load more without duplicates", async () => {
    const user = userEvent.setup();
    const loader = vi.fn(async (_id, { cursor } = {}) => {
      if (!cursor) {
        return {
          data: [
            { id: "c1", investor: G(1), amount: 100, createdAt: "2026-01-15T10:00:00Z" },
            { id: "c2", investor: G(2), amount: 200, createdAt: "2026-01-14T10:00:00Z" },
          ],
          nextCursor: "cur_2",
          offline: false,
        };
      }
      return {
        data: [
          { id: "c2", investor: G(2), amount: 200, createdAt: "2026-01-14T10:00:00Z" }, // duplicate
          { id: "c3", investor: G(3), amount: 300, createdAt: "2026-01-13T10:00:00Z" },
        ],
        nextCursor: null,
        offline: false,
      };
    });

    render(<ContributionsTable invoiceId="INV-1" currency="USDC" limit={2} listContributionsFn={loader} />);
    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(3)); // header + 2 rows

    const loadMore = screen.getByRole("button", { name: "Load more" });
    await user.click(loadMore);

    await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(4)); // header + 3 unique rows
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    expect(loader).toHaveBeenNthCalledWith(2, "INV-1", { limit: 2, cursor: "cur_2" });
  });

  it("shows empty state when there are no contributions", async () => {
    const loader = vi.fn(async () => ({ data: [], nextCursor: null, offline: false }));
    render(<ContributionsTable invoiceId="INV-1" listContributionsFn={loader} />);
    await waitFor(() => expect(screen.getByText(/No contributions yet/)).toBeTruthy());
  });

  it("shows error state and retries", async () => {
    const user = userEvent.setup();
    let fail = true;
    const loader = vi.fn(async () => {
      if (fail) throw new Error("backend unavailable");
      return {
        data: [{ id: "c1", investor: G(1), amount: 100, createdAt: "2026-01-15T10:00:00Z" }],
        nextCursor: null,
        offline: false,
      };
    });

    render(<ContributionsTable invoiceId="INV-1" listContributionsFn={loader} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText(/backend unavailable/)).toBeTruthy();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
  });

  it("shows offline state when offline prop is true", async () => {
    const loader = vi.fn();
    render(<ContributionsTable invoiceId="INV-1" offline listContributionsFn={loader} />);
    await waitFor(() => expect(screen.getByText(/You’re offline/)).toBeTruthy());
    expect(loader).not.toHaveBeenCalled();
  });

  it("reloads from page 1 when refreshKey increments", async () => {
    const loader = vi.fn(async () => ({
      data: [{ id: "c1", investor: G(1), amount: 100, createdAt: "2026-01-15T10:00:00Z" }],
      nextCursor: null,
      offline: false,
    }));

    const { rerender } = render(
      <ContributionsTable invoiceId="INV-1" refreshKey={0} listContributionsFn={loader} />
    );
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(1));

    rerender(<ContributionsTable invoiceId="INV-1" refreshKey={1} listContributionsFn={loader} />);
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
  });
});

describe("InvoiceDetail off-chain contributions integration", () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders ContributionsTable only for off-chain invoices and refreshes after off-chain fundInvoice", async () => {
    const user = userEvent.setup();
    const offChainInvoice = {
      id: "INV-OFF-1",
      sme: "Acme Coffee",
      debtor: "Global Roasters",
      amount: 1000,
      fundedAmount: 200,
      currency: "USDC",
      yieldBps: 800,
      dueDate: "2027-06-01",
      status: "open",
      onChain: false,
    };

    vi.spyOn(api, "getInvoice").mockResolvedValue({ data: offChainInvoice, offline: false });
    vi.spyOn(api, "listInvoices").mockResolvedValue({ data: [offChainInvoice], offline: false });
    const contribSpy = vi
      .spyOn(api, "listContributions")
      .mockResolvedValueOnce({
        data: [{ id: "c1", investor: G(1), amount: 200, createdAt: "2026-01-15T10:00:00Z" }],
        nextCursor: null,
        offline: false,
      })
      .mockResolvedValueOnce({
        data: [
          { id: "c2", investor: G(2), amount: 150, createdAt: "2026-01-16T10:00:00Z" },
          { id: "c1", investor: G(1), amount: 200, createdAt: "2026-01-15T10:00:00Z" },
        ],
        nextCursor: null,
        offline: false,
      });
    vi.spyOn(api, "fundInvoice").mockResolvedValue({
      data: { ...offChainInvoice, fundedAmount: 350 },
    });

    render(
      <NotificationsProvider>
        <InvoiceDetail id="INV-OFF-1" initialInvoice={offChainInvoice} />
      </NotificationsProvider>
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Contributions" })).toBeTruthy());
    expect(contribSpy).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText(/Amount/i);
    await user.type(input, "150");
    await user.click(screen.getByRole("button", { name: /Fund invoice/i }));

    await waitFor(() => expect(contribSpy).toHaveBeenCalledTimes(2));
  });

  it("does not render ContributionsTable for on-chain invoices", async () => {
    const onChainInvoice = {
      id: "INV-ON-1",
      sme: "Solar Grid",
      debtor: "Metro Power",
      amount: 1000,
      fundedAmount: 200,
      currency: "XLM",
      yieldBps: 900,
      dueDate: "2027-06-01",
      status: "open",
      onChain: true,
    };

    vi.spyOn(api, "getInvoice").mockResolvedValue({ data: onChainInvoice, offline: false });
    vi.spyOn(api, "listInvoices").mockResolvedValue({ data: [onChainInvoice], offline: false });
    const contribSpy = vi.spyOn(api, "listContributions");

    render(
      <NotificationsProvider>
        <InvoiceDetail
          id="INV-ON-1"
          initialInvoice={onChainInvoice}
          loadConstraintsFn={async () => null}
        />
      </NotificationsProvider>
    );

    await waitFor(() => expect(screen.getByRole("heading", { name: "Funders" })).toBeTruthy());
    expect(screen.queryByRole("heading", { name: "Contributions" })).toBeNull();
    expect(contribSpy).not.toHaveBeenCalled();
  });
});

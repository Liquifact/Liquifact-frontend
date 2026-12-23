import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

const listInvoicesMock = vi.fn();

vi.mock("@/lib/api", () => ({
  listInvoices: (...args) => listInvoicesMock(...args),
}));

import { NotificationsProvider } from "../components/NotificationsProvider.jsx";
import Watchlist from "../app/watchlist/Watchlist.jsx";

const STORAGE_KEY = "liquifact.notifications.v1";

const INVOICES = [
  {
    id: "INV-0001",
    debtor: "Acme Retail",
    amount: 1000,
    currency: "USDC",
    fundedAmount: 250,
    yieldBps: 800,
    dueDate: "2027-01-15",
    status: "open",
  },
  {
    id: "INV-0002",
    debtor: "Globex Corp",
    amount: 2000,
    currency: "USDC",
    fundedAmount: 1000,
    yieldBps: 650,
    dueDate: "2027-02-01",
    status: "funded",
  },
];

function seedNotifications({ followedIds = [], snapshot = {} } = {}) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      snapshot,
      events: [],
      followedIds,
      chainCursors: {},
    })
  );
}

function renderWatchlist({ followedIds = [], snapshot = {}, invoices = INVOICES, offline = false } = {}) {
  seedNotifications({ followedIds, snapshot });
  listInvoicesMock.mockResolvedValue({ data: invoices, offline });
  return render(
    <NotificationsProvider>
      <Watchlist />
    </NotificationsProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  listInvoicesMock.mockReset();
  listInvoicesMock.mockResolvedValue({ data: INVOICES, offline: false });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Watchlist page", () => {
  it("renders the empty state with a link to the marketplace when nothing is followed", () => {
    renderWatchlist({ followedIds: [] });

    expect(screen.getByRole("heading", { name: "No followed invoices yet" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Browse marketplace" });
    expect(link).toHaveAttribute("href", "/marketplace");
    expect(listInvoicesMock).not.toHaveBeenCalled();
  });

  it("shows a loading state while followed invoices are being fetched", async () => {
    seedNotifications({ followedIds: ["INV-0001"] });
    listInvoicesMock.mockReturnValueOnce(new Promise(() => {}));

    const { container } = render(
      <NotificationsProvider>
        <Watchlist />
      </NotificationsProvider>
    );

    await waitFor(() =>
      expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    );
    expect(screen.queryByRole("heading", { name: "No followed invoices yet" })).not.toBeInTheDocument();
  });

  it("renders rows for followed invoices with funding progress", async () => {
    renderWatchlist({ followedIds: ["INV-0001", "INV-0002"] });

    await waitFor(() => expect(screen.getByText("INV-0001")).toBeInTheDocument());
    expect(screen.getByText("INV-0002")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    expect(screen.getByText("Debtor: Acme Retail")).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByLabelText("Status: Open")).toBeInTheDocument();

    const progress = screen.getAllByRole("progressbar");
    expect(progress).toHaveLength(2);
    expect(progress[0]).toHaveAttribute("aria-valuenow", "25");
    expect(progress[1]).toHaveAttribute("aria-valuenow", "50");
  });

  it("removes the row when an invoice is unfollowed", async () => {
    const user = userEvent.setup();
    renderWatchlist({ followedIds: ["INV-0001"] });

    await waitFor(() => expect(screen.getByText("INV-0001")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Unfollow invoice INV-0001" }));

    await waitFor(() => expect(screen.queryByText("INV-0001")).not.toBeInTheDocument());
    expect(screen.getByRole("heading", { name: "No followed invoices yet" })).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).followedIds).toEqual([]);
  });

  it("shows the offline notice when the API returns offline data", async () => {
    renderWatchlist({ followedIds: ["INV-0001"], offline: true });

    await waitFor(() =>
      expect(
        screen.getByText("The API is unreachable right now — showing cached or demo data.")
      ).toBeInTheDocument()
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("INV-0001")).toBeInTheDocument();
  });

  it("renders the status badge and previous status when an invoice status changed", async () => {
    renderWatchlist({
      followedIds: ["INV-0001"],
      snapshot: {
        "INV-0001": {
          id: "INV-0001",
          debtor: "Acme Retail",
          amount: 1000,
          currency: "USDC",
          fundedAmount: 250,
          yieldBps: 800,
          dueDate: "2027-01-15",
          status: "open",
        },
      },
      invoices: [{ ...INVOICES[0], fundedAmount: 1000, status: "funded" }],
    });

    await waitFor(() => expect(screen.getByText("INV-0001")).toBeInTheDocument());
    expect(screen.getByLabelText("Status: Funded")).toBeInTheDocument();
    expect(screen.getByText("Was Open")).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
  });
});

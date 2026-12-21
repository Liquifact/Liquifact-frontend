import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ActivityFeed from "@/app/marketplace/[id]/ActivityFeed";

const mocks = vi.hoisted(() => ({
  fetchEscrowActivity: vi.fn(),
  latestLedger: vi.fn(),
  listEscrowEvents: vi.fn(),
}));

vi.mock("@/lib/escrow-activity", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, fetchEscrowActivity: mocks.fetchEscrowActivity, latestLedger: mocks.latestLedger };
});
vi.mock("@/lib/api", () => ({ listEscrowEvents: mocks.listEscrowEvents }));
vi.mock("@/lib/stellar/rpc", () => ({
  getRpcEndpoints: () => ["http://rpc.test"],
  withFailover: (_name, fn) => fn("http://rpc.test"),
}));
vi.mock("@/lib/i18n/I18nProvider", () => ({ useLocale: () => "en" }));

const INVOICE_CONTRACT = "CINVOICEOWNEDCONTRACT3333333333333333333333333333333333333333";

function rpcEvent({ id, ledger, txHash, name = "funded" }) {
  return { id, ledger, txHash, name, timestamp: "2026-01-02T00:00:00Z", fields: { invoice_id: "INV_0001" } };
}

function apiEvent({ id, ledger, txHash, type = "settled" }) {
  return {
    id,
    type,
    ledger,
    txHash,
    ledgerClosedAt: "2026-01-01T00:00:00Z",
    contractId: INVOICE_CONTRACT,
    invoiceId: "INV_0001",
    data: { amount: "5", invoice_id: "INV_0001" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.latestLedger.mockResolvedValue(200);
  mocks.listEscrowEvents.mockResolvedValue({ data: [], nextCursor: null });
});

afterEach(cleanup);

test("loads older pages from the backend after RPC history is exhausted and queries the invoice contract", async () => {
  mocks.fetchEscrowActivity.mockImplementation(async ({ cursor }) => {
    if (!cursor) return { events: [rpcEvent({ id: "000000200-0000000000", ledger: 200, txHash: "h2" })], cursor: "rpc-c1" };
    return { events: [], cursor: null };
  });
  mocks.listEscrowEvents.mockResolvedValue({
    data: [apiEvent({ id: "000000100-0000000000", ledger: 100, txHash: "h1" })],
    nextCursor: null,
  });

  render(<ActivityFeed invoiceId="INV_0001" contractId={INVOICE_CONTRACT} />);

  await screen.findByText("funded");
  fireEvent.click(await screen.findByRole("button", { name: "Load older activity" }));

  await screen.findByText("settled");
  expect(mocks.listEscrowEvents).toHaveBeenCalledTimes(1);
  expect(mocks.listEscrowEvents).toHaveBeenCalledWith({
    contractId: INVOICE_CONTRACT,
    after: undefined,
    limit: 50,
  });
  expect(mocks.fetchEscrowActivity.mock.calls.every(([args]) => args.contractId === INVOICE_CONTRACT)).toBe(true);
  expect(screen.getByText(/older activity loaded from the backend archive/i)).toBeTruthy();
  expect(screen.queryByText(/degraded source/i)).toBeNull();
});

test("falls back to backend history with a degraded-source note when RPC fails while polling stays on RPC", async () => {
  mocks.fetchEscrowActivity.mockRejectedValue(new Error("RPC down"));
  mocks.listEscrowEvents.mockResolvedValue({
    data: [apiEvent({ id: "000000100-0000000000", ledger: 100, txHash: "h1" })],
    nextCursor: null,
  });

  render(<ActivityFeed invoiceId="INV_0001" contractId={INVOICE_CONTRACT} />);

  await screen.findByText("settled");
  expect(mocks.listEscrowEvents).toHaveBeenCalledWith({
    contractId: INVOICE_CONTRACT,
    after: undefined,
    limit: 50,
  });
  expect(mocks.fetchEscrowActivity).toHaveBeenCalled();
  expect(mocks.fetchEscrowActivity.mock.calls.every(([args]) => args.contractId === INVOICE_CONTRACT)).toBe(true);
  expect(screen.getByText(/degraded source.*backend/i)).toBeTruthy();
  expect(screen.getByRole("alert")).toBeTruthy();
});

test("falls back to backend when the older RPC page fails", async () => {
  mocks.fetchEscrowActivity
    .mockResolvedValueOnce({ events: [rpcEvent({ id: "000000200-0000000000", ledger: 200, txHash: "h2" })], cursor: "rpc-c1" })
    .mockRejectedValueOnce(new Error("ledger pruned"));
  mocks.listEscrowEvents.mockResolvedValue({
    data: [apiEvent({ id: "000000100-0000000000", ledger: 100, txHash: "h1" })],
    nextCursor: null,
  });

  render(<ActivityFeed invoiceId="INV_0001" contractId={INVOICE_CONTRACT} />);

  await screen.findByText("funded");
  fireEvent.click(await screen.findByRole("button", { name: "Load older activity" }));

  await screen.findByText("settled");
  await waitFor(() => expect(mocks.listEscrowEvents).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/degraded source.*backend/i)).toBeTruthy();
});

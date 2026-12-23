import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import InvoiceDetail from "@/app/marketplace/[id]/InvoiceDetail";
import { getInvoice, fundInvoice, getEscrowLive } from "@/lib/api";
import { connectFreighter, SignatureCancelled, signWithFreighter } from "@/lib/stellar/freighter";
import { submitFund, prepareFund, signAndSubmit } from "@/lib/stellar/fund";
import { assertWalletNetwork } from "@/lib/stellar/networkGuard";
import { CONTRACT_ID } from "@/lib/config";
import { TxTrackerProvider } from "@/components/TxTrackerProvider.jsx";
import { getDefaultStore } from "@/lib/stellar/txStore.js";
import { pollTransaction, RESULT } from "@/lib/stellar/pollTx.js";

vi.mock("@/lib/api", () => ({ getInvoice: vi.fn(), fundInvoice: vi.fn(), getEscrowLive: vi.fn() }));
vi.mock("@/lib/stellar/fund", () => ({
  submitFund: vi.fn(),
  prepareFund: vi.fn(),
  signAndSubmit: vi.fn(),
}));
vi.mock("@/lib/stellar/freighter", async (original) => ({
  ...await original(),
  connectFreighter: vi.fn(),
  signWithFreighter: vi.fn(),
  getNetworkName: vi.fn(async () => "TESTNET"),
  getWalletAddress: vi.fn(async () => null),
}));
vi.mock("@/lib/stellar/networkGuard", () => ({
  assertWalletNetwork: vi.fn(),
  NetworkMismatchError: class NetworkMismatchError extends Error {},
}));
vi.mock("@/lib/stellar/pollTx.js", () => ({
  pollTransaction: vi.fn(() => new Promise(() => {})),
  RESULT: { SUCCESS: "SUCCESS", FAILED: "FAILED", NOT_FOUND_TIMEOUT: "NOT_FOUND_TIMEOUT" },
}));
vi.mock("@/lib/stellar/rpc.js", () => ({ getRpcServer: vi.fn(), extractSimError: vi.fn((raw) => raw) }));
// Isolate the funding flow from the other on-chain panels on the page (no network in tests).
vi.mock("@/components/escrow/TokenCheck", () => ({
  default: () => null,
  useFundingTokenCheck: () => ({ ok: true }),
}));
vi.mock("@/components/NotificationsProvider", () => ({
  useNotifications: () => ({ follow: vi.fn(), unfollow: vi.fn(), isFollowing: () => false }),
}));
vi.mock("@/lib/escrow/constraints", async (original) => ({ ...await original(), loadConstraints: vi.fn(() => new Promise(() => { })) }));
vi.mock("@/components/wallet/BalanceHint", () => ({ default: () => null }));
vi.mock("@/components/escrow/FundersTable", () => ({ default: () => null }));
vi.mock("@/components/invest/ExitPanel", () => ({ default: () => null }));
vi.mock("@/app/marketplace/[id]/ActivityFeed", () => ({ default: () => null }));
vi.mock("@/components/sme/SmeActionsCard", () => ({ default: () => null }));

const invoice = { id: "INV_0001", sme: "Acme", debtor: "Globex", amount: 100, fundedAmount: 0, currency: "XLM", status: "open", onChain: true, yieldBps: 800, dueDate: "2027-01-17" };
const address = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const hash = "a".repeat(64);
const mockPrepared = { toXDR: () => "mock-xdr", hash: () => Buffer.from(hash, "hex") };

beforeEach(() => {
  vi.clearAllMocks();
  getDefaultStore().clear();
  assertWalletNetwork.mockResolvedValue("testnet");
  getInvoice.mockResolvedValue({ data: { ...invoice }, offline: false });
  getEscrowLive.mockResolvedValue({ contractId: CONTRACT_ID, escrow: { invoice_id: invoice.id, funding_target: "1000000000", funded_amount: "10000000", status: 0 } });
  connectFreighter.mockResolvedValue(address);
  prepareFund.mockResolvedValue({
    prepared: mockPrepared,
    fee: "100",
    minResourceFee: "100",
    hash,
  });
  signAndSubmit.mockResolvedValue({ status: "SUCCESS", hash });
  submitFund.mockResolvedValue({ status: "SUCCESS", hash });
});
afterEach(cleanup);

async function setup() {
  const user = userEvent.setup();
  render(<TxTrackerProvider><InvoiceDetail id={invoice.id} /></TxTrackerProvider>);
  await screen.findByRole("heading", { name: "Fund this invoice" });
  return user;
}
async function connect(user) { await user.click(screen.getByRole("button", { name: "Connect Freighter" })); await screen.findByText(/Connected:/); }

test("on-chain funding requires a wallet and has accessible status", async () => {
  await setup();
  expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(true);
  expect(screen.getByLabelText("Amount (XLM)")).toBeTruthy();
  expect(document.querySelector(".funding-status").getAttribute("role")).toBe("status");
  expect(document.querySelector(".funding-status").getAttribute("aria-live")).toBe("polite");
  expect(fundInvoice).not.toHaveBeenCalled();
});

test("off-chain invoice still calls the existing API only", async () => {
  getInvoice.mockResolvedValue({ data: { ...invoice, onChain: false }, offline: false });
  fundInvoice.mockResolvedValue({ data: { ...invoice, onChain: false, fundedAmount: 2 } });
  const user = await setup();
  await user.type(screen.getByLabelText("Amount (XLM)"), "2");
  await user.click(screen.getByRole("button", { name: "Fund invoice" }));
  await screen.findByText(/Contribution of 2 XLM recorded/);
  expect(fundInvoice).toHaveBeenCalledWith(invoice.id, 2);
  expect(prepareFund).not.toHaveBeenCalled();
  expect(signAndSubmit).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Connect Freighter" })).toBeNull();
});

test("in-flight submit cannot be triggered twice even through form events", async () => {
  let finish;
  signAndSubmit.mockImplementation(({ onStatus }) => { onStatus("Waiting for signature"); return new Promise((resolve) => { finish = resolve; }); });
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "1");
  const button = screen.getByRole("button", { name: "Sign & fund" });
  await user.click(button);
  const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
  fireEvent.click(confirmBtn);
  fireEvent.click(confirmBtn);
  await screen.findByRole("button", { name: /Waiting for signature/ });
  fireEvent.submit(button.closest("form")); fireEvent.submit(button.closest("form"));
  expect(signAndSubmit).toHaveBeenCalledTimes(1);
  expect(prepareFund).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: /Waiting for signature/ }).disabled).toBe(true);
  finish({ status: "SUCCESS", hash });
  await screen.findByText("Confirmed");
});

test("success shows hash and refreshes invoice and live escrow", async () => {
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "1");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));
  const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
  await user.click(confirmBtn);
  expect((await screen.findByRole("link", { name: /View transaction/ })).href).toBe(`https://stellar.expert/explorer/testnet/tx/${hash}`);
  await waitFor(() => expect(getInvoice).toHaveBeenCalledTimes(2));
  expect(getEscrowLive).toHaveBeenCalledTimes(1);
  expect(prepareFund.mock.calls[0][0].amountStroops).toBe(10000000n);
  await screen.findByText(/1 XLM/);
});

for (const amount of ["0.00000001", "101", "1e3", "-1"]) {
  test(`invalid amount ${amount} never requests a transaction`, async () => {
    const user = await setup(); await connect(user);
    await user.type(screen.getByLabelText("Amount (XLM)"), amount);
    await user.click(screen.getByRole("button", { name: "Sign & fund" }));
    await screen.findByText("Failed");
    expect(prepareFund).not.toHaveBeenCalled();
    expect(signAndSubmit).not.toHaveBeenCalled();
  });
}

test("signature cancellation returns to idle with neutral copy", async () => {
  signAndSubmit.mockRejectedValue(new SignatureCancelled());
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "1");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));
  const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
  await user.click(confirmBtn);
  const message = await screen.findByText("Signature cancelled");
  expect(message.closest(".notice").className).not.toContain("notice-err");
  expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(false);
});

test("timeout preserves hash and blocks another contribution", async () => {
  signAndSubmit.mockResolvedValue({ status: "TIMEOUT", hash });
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "1");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));
  const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
  await user.click(confirmBtn);
  await screen.findByText("Pending confirmation");
  expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(true);
  expect(screen.getByRole("link", { name: /View transaction/ })).toBeTruthy();
  expect(getDefaultStore().hasPendingFor(invoice.id)).toBe(true);
});

test("a pending funding transaction restored from storage blocks another contribution", async () => {
  getDefaultStore().add({ hash, invoiceId: invoice.id, label: "Funding invoice" });
  await setup();

  expect(await screen.findByText("Pending confirmation")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(true);
  expect(screen.getByRole("link", { name: /View transaction/ }).href).toBe(`https://stellar.expert/explorer/testnet/tx/${hash}`);
  expect(submitFund).not.toHaveBeenCalled();
  await waitFor(() => expect(pollTransaction).toHaveBeenCalledWith(
    undefined,
    hash,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  ));
});

for (const status of [RESULT.SUCCESS, RESULT.FAILED]) {
  test(`tracker ${status.toLowerCase()} resolution unblocks funding and refreshes invoice`, async () => {
    let resolvePoll;
    pollTransaction.mockImplementationOnce(() => new Promise((resolve) => { resolvePoll = resolve; }));
    signAndSubmit.mockResolvedValue({ status: "TIMEOUT", hash });
    const user = await setup();
    await connect(user);
    await user.type(screen.getByLabelText("Amount (XLM)"), "1");
    await user.click(screen.getByRole("button", { name: "Sign & fund" }));
    await user.click(await screen.findByRole("button", { name: "Confirm & Sign" }));
    await screen.findByText("Pending confirmation");
    await waitFor(() => expect(resolvePoll).toBeTypeOf("function"));

    await act(async () => resolvePoll(status));
    await screen.findByText(status === RESULT.SUCCESS ? "Confirmed" : "Failed");
    await waitFor(() => expect(getInvoice).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(false));
    expect(getEscrowLive).toHaveBeenCalled();
  });
}

test("keyboard connects and submits in form order", async () => {
  const user = await setup();
  const button = screen.getByRole("button", { name: "Connect Freighter" });
  button.focus(); await user.keyboard("{Enter}"); await screen.findByText(/Connected:/);
  await user.tab(); expect(document.activeElement).toBe(screen.getByLabelText("Amount (XLM)"));
  await user.keyboard("1"); await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sign & fund" }));
  await user.keyboard(" ");
  const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
  confirmBtn.focus();
  await user.keyboard("{Enter}");
  await screen.findByText("Confirmed");
});

for (const [status, label] of [[3, "withdrawn"], [4, "cancelled"]]) {
  test(`refresh respects live escrow status ${label}`, async () => {
    getEscrowLive.mockResolvedValue({ contractId: CONTRACT_ID, escrow: { invoice_id: invoice.id, amount: "1000000000", funded_amount: "1000000000", status } });
    const user = await setup(); await connect(user);
    await user.type(screen.getByLabelText("Amount (XLM)"), "1");
    await user.click(screen.getByRole("button", { name: "Sign & fund" }));
    const confirmBtn = await screen.findByRole("button", { name: "Confirm & Sign" });
    await user.click(confirmBtn);
    await screen.findByText(/no longer accepts contributions|see your exit options/);
    expect(screen.queryByRole("button", { name: "Sign & fund" })).toBeNull();
    expect(screen.getAllByText(label).length).toBeGreaterThan(0);
  });
}

test("review dialog shows amount, escrow, network, and estimated fee before wallet opens", async () => {
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "5");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));

  const dialog = await screen.findByRole("dialog");
  expect(dialog).toBeTruthy();
  expect(within(dialog).getByText("Review Transaction")).toBeTruthy();
  expect(within(dialog).getByTestId("review-amount").textContent).toBe("5 XLM");
  expect(within(dialog).getByText(/Estimated Fee/i)).toBeTruthy();
  expect(within(dialog).getByTestId("review-fee").textContent).toBe("0.00001 XLM");
  expect(within(dialog).getByTestId("review-network").textContent).toBe("testnet");
  expect(signAndSubmit).not.toHaveBeenCalled();
  expect(signWithFreighter).not.toHaveBeenCalled();
});

test("cancelling the review closes dialog and never calls signAndSubmit or signer", async () => {
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "2");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));

  await screen.findByRole("dialog");
  const cancelBtn = screen.getByRole("button", { name: "Cancel" });
  await user.click(cancelBtn);

  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(signAndSubmit).not.toHaveBeenCalled();
  expect(signWithFreighter).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Sign & fund" }).disabled).toBe(false);
});

test("simulation failure skips review dialog and shows mapped error", async () => {
  prepareFund.mockRejectedValue(new Error("simulation: Error(Contract, #142)"));
  const user = await setup(); await connect(user);
  await user.type(screen.getByLabelText("Amount (XLM)"), "1");
  await user.click(screen.getByRole("button", { name: "Sign & fund" }));

  await screen.findByText("Failed");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(signAndSubmit).not.toHaveBeenCalled();
  expect(signWithFreighter).not.toHaveBeenCalled();
  const statusEl = document.querySelector(".funding-status");
  expect(statusEl.textContent).toContain("Escrow is not cancelled — refund not available");
});

test("non-allowlisted investor on allowlist-active escrow is blocked before review", async () => {
  const loadConstraintsFn = vi.fn().mockResolvedValue({
    minContributionFloor: 10000000n,
    maxPerInvestorCap: null,
    remainingCapacity: 1000000000n,
    fundingDeadline: null,
    paused: false,
    legalHold: false,
    status: 0,
    contribution: 0n,
    allowlistActive: true,
    allowlisted: false,
    allowlistExpiresAt: null,
    frozen: false,
    errors: [],
  });
  const user = userEvent.setup();
  render(
    <TxTrackerProvider>
      <InvoiceDetail id={invoice.id} loadConstraintsFn={loadConstraintsFn} />
    </TxTrackerProvider>,
  );
  await screen.findByRole("heading", { name: "Fund this invoice" });
  await connect(user);
  const btn = await screen.findByRole("button", { name: "Your address is not on this escrow's allowlist." });
  expect(btn.disabled).toBe(true);
  expect(prepareFund).not.toHaveBeenCalled();
  expect(signAndSubmit).not.toHaveBeenCalled();
});

test("review quote expires based on timeBounds.maxTime and refreshes fee on Refresh quote", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  const baseTime = 1_700_000_000_000;
  vi.setSystemTime(baseTime);

  const firstMaxTime = Math.floor(baseTime / 1000) + 180;
  const refreshedMaxTime = Math.floor((baseTime + 180_000) / 1000) + 180;

  prepareFund
    .mockResolvedValueOnce({
      prepared: { ...mockPrepared, timeBounds: { minTime: "0", maxTime: String(firstMaxTime) } },
      fee: "100",
      minResourceFee: "100",
      hash,
    })
    .mockResolvedValueOnce({
      prepared: { ...mockPrepared, timeBounds: { minTime: "0", maxTime: String(refreshedMaxTime) } },
      fee: "250",
      minResourceFee: "250",
      hash,
    });

  try {
    render(<TxTrackerProvider><InvoiceDetail id={invoice.id} /></TxTrackerProvider>);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("heading", { name: "Fund this invoice" })).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect Freighter" }));
      await Promise.resolve();
    });
    expect(screen.getByText(/Connected:/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Amount (XLM)"), { target: { value: "5" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign & fund" }));
      await Promise.resolve();
    });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByTestId("review-fee").textContent).toBe("0.00001 XLM");
    expect(within(dialog).getByTestId("review-expiry").textContent).toBe("in 3:00");
    expect(within(dialog).getByRole("button", { name: "Confirm & Sign" })).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(180_000);
    });

    expect(within(dialog).getByTestId("review-expiry").textContent).toBe("Expired");
    expect(within(dialog).queryByRole("button", { name: "Confirm & Sign" })).toBeNull();
    const refreshBtn = within(dialog).getByRole("button", { name: "Refresh quote" });
    expect(refreshBtn).toBeTruthy();

    await act(async () => {
      fireEvent.click(refreshBtn);
      await Promise.resolve();
    });

    expect(prepareFund).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByTestId("review-fee").textContent).toBe("0.000025 XLM");
    expect(within(dialog).getByTestId("review-expiry").textContent).toBe("in 3:00");
    expect(within(dialog).getByRole("button", { name: "Confirm & Sign" })).toBeTruthy();
    expect(signAndSubmit).not.toHaveBeenCalled();
    expect(signWithFreighter).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("confirm refuses to sign an expired prepared transaction and never opens the wallet", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  const baseTime = 1_700_000_000_000;
  vi.setSystemTime(baseTime);

  const maxTime = Math.floor(baseTime / 1000) + 60;
  prepareFund.mockResolvedValueOnce({
    prepared: { ...mockPrepared, timeBounds: { minTime: "0", maxTime: String(maxTime) } },
    fee: "100",
    minResourceFee: "100",
    hash,
  });

  try {
    render(<TxTrackerProvider><InvoiceDetail id={invoice.id} /></TxTrackerProvider>);
    await act(async () => { await Promise.resolve(); });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect Freighter" }));
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("Amount (XLM)"), { target: { value: "2" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign & fund" }));
      await Promise.resolve();
    });

    const dialog = screen.getByRole("dialog");
    const confirmBtn = within(dialog).getByRole("button", { name: "Confirm & Sign" });

    // Move wall clock past maxTime before the UI interval ticks so Confirm is still clickable.
    vi.setSystemTime(baseTime + 61_000);

    await act(async () => {
      fireEvent.click(confirmBtn);
      await Promise.resolve();
    });

    expect(signAndSubmit).not.toHaveBeenCalled();
    expect(signWithFreighter).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelector(".funding-status").textContent).toContain("Quote expired");
  } finally {
    vi.useRealTimers();
  }
});

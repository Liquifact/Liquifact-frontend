import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ActivityFeed from "@/app/marketplace/[id]/ActivityFeed.jsx";
import { I18nProvider } from "@/lib/i18n/I18nProvider.jsx";
import { getDictionary } from "@/lib/i18n/index.js";
import { fetchEscrowActivity } from "@/lib/escrow-activity.js";

const pollerMock = vi.hoisted(() => ({
  callbacks: null,
  pollNow: vi.fn(),
}));

vi.mock("@/lib/config", () => ({ CONTRACT_ID: "C_TEST", NETWORK: "testnet" }));

vi.mock("@/lib/stellar/rpc", () => ({
  getRpcEndpoints: () => ["https://rpc.test"],
  withFailover: (_service, request) => request("https://rpc.test"),
}));

vi.mock("@/lib/escrow-activity", () => ({
  createActivityPoller: vi.fn((options) => {
    pollerMock.callbacks = options;
    return {
      start: vi.fn(),
      stop: vi.fn(),
      pollNow: (...args) => pollerMock.pollNow(...args),
    };
  }),
  eventMatchesInvoice: (event, invoiceId) =>
    Object.values(event.fields).some((value) => String(value) === String(invoiceId)),
  fetchEscrowActivity: vi.fn(),
  latestLedger: vi.fn(),
}));

function activityEvent(id, type, ledger) {
  const fields = { invoice_id: "INV_0001", amount: 25n };
  return {
    id,
    name: type,
    type,
    vars: fields,
    ledger,
    txHash: "a".repeat(64),
    timestamp: "2026-10-01T00:00:00Z",
    fields,
  };
}

function renderFeed(locale = "en") {
  return render(
    <I18nProvider locale={locale} dict={getDictionary(locale)}>
      <ActivityFeed invoiceId="INV_0001" />
    </I18nProvider>,
  );
}

function reportReady(events, cursor = null) {
  act(() => {
    if (events.length) pollerMock.callbacks.onEvents(events);
    pollerMock.callbacks.onStatus({ cursor, lastUpdated: Date.parse("2026-10-01T00:00:00Z") });
  });
}

beforeEach(() => {
  pollerMock.callbacks = null;
  pollerMock.pollNow.mockReset();
  vi.mocked(fetchEscrowActivity).mockReset();
});

describe("ActivityFeed", () => {
  it("renders translated event labels and transaction details", () => {
    renderFeed();
    reportReady([activityEvent("e1", "fund", 123)]);

    expect(screen.getByRole("heading", { name: "On-chain activity" })).toBeInTheDocument();
    expect(screen.getByText("Funds added to escrow")).toBeInTheDocument();
    expect(screen.getByText(/Ledger 123/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View transaction" })).toHaveAttribute(
      "href",
      expect.stringContaining("/tx/"),
    );
  });

  it("shows a translated error and retries the poller", async () => {
    renderFeed();
    act(() => pollerMock.callbacks.onError(new Error("raw RPC failure")));

    expect(screen.getByRole("alert")).toHaveTextContent("Could not load on-chain activity.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("raw RPC failure");
    pollerMock.pollNow.mockImplementation(() => {
      pollerMock.callbacks.onStatus({ cursor: null, lastUpdated: Date.now() });
    });

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(pollerMock.pollNow).toHaveBeenCalledOnce();
  });

  it("loads and appends older activity", async () => {
    renderFeed();
    reportReady([activityEvent("new", "fund", 124)], "cursor-new");
    vi.mocked(fetchEscrowActivity).mockResolvedValue({
      events: [activityEvent("old", "unfund", 120)],
      cursor: "cursor-old",
    });

    fireEvent.click(screen.getByRole("button", { name: "Load older activity" }));

    expect(await screen.findByText("Funds withdrawn from escrow")).toBeInTheDocument();
    expect(fetchEscrowActivity).toHaveBeenCalledWith({
      rpcUrl: "https://rpc.test",
      contractId: "C_TEST",
      cursor: "cursor-new",
    });
  });

  it("renders the event label in Spanish", () => {
    renderFeed("es");
    reportReady([activityEvent("e1", "refund", 123)]);

    expect(screen.getByText("Reembolso emitido")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver transacción" })).toBeInTheDocument();
  });
});
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { activityMocks } = vi.hoisted(() => ({
  activityMocks: {
    createActivityPoller: vi.fn(),
    eventMatchesInvoice: vi.fn(() => true),
    fetchEscrowActivity: vi.fn(),
    latestLedger: vi.fn(async () => 5000),
  },
vi.mock("@/lib/i18n/I18nProvider", () => ({ useLocale: () => "en" }));
  withFailover: async (_label, fn) => fn("https://rpc.test"),
vi.mock("@/lib/escrow-activity", () => activityMocks);
import ActivityFeed from "@/app/marketplace/[id]/ActivityFeed";
const ALT_CONTRACT = "CA3D5KRYMCMUZKMAQTCZZRM5RUMSSS6RIYRHQD2ELHSH4ENCQA6KZ7PW";
describe("ActivityFeed escrow contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activityMocks.latestLedger.mockResolvedValue(5000);
    activityMocks.fetchEscrowActivity.mockResolvedValue({ events: [], cursor: null });
    activityMocks.createActivityPoller.mockImplementation((config) => ({
      start: vi.fn(() => config.onStatus({ cursor: null, lastUpdated: Date.now() })),
      pollNow: vi.fn(),
    }));
  afterEach(() => cleanup());
  it("polls the per-invoice contract id", async () => {
    render(<ActivityFeed invoiceId="INV_CUSTOM" contractId={ALT_CONTRACT} />);
    const config = activityMocks.createActivityPoller.mock.calls[0][0];
    await act(async () => {
      await config.fetchPage({ cursor: null });
    expect(activityMocks.fetchEscrowActivity).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: ALT_CONTRACT })
  it("fails closed without polling when no contract is available", () => {
    render(<ActivityFeed invoiceId="INV_UNREGISTERED" contractId={null} />);
    expect(activityMocks.createActivityPoller).not.toHaveBeenCalled();
    expect(activityMocks.fetchEscrowActivity).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/no escrow contract registered/i);

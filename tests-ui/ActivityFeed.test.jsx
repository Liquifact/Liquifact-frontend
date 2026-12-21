import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { activityMocks } = vi.hoisted(() => ({
  activityMocks: {
    createActivityPoller: vi.fn(),
    eventMatchesInvoice: vi.fn(() => true),
    fetchEscrowActivity: vi.fn(),
    latestLedger: vi.fn(async () => 5000),
  },
}));

vi.mock("@/lib/i18n/I18nProvider", () => ({ useLocale: () => "en" }));
vi.mock("@/lib/stellar/rpc", () => ({
  getRpcEndpoints: () => ["https://rpc.test"],
  withFailover: async (_label, fn) => fn("https://rpc.test"),
}));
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
      stop: vi.fn(),
      pollNow: vi.fn(),
    }));
  });

  afterEach(() => cleanup());

  it("polls the per-invoice contract id", async () => {
    render(<ActivityFeed invoiceId="INV_CUSTOM" contractId={ALT_CONTRACT} />);

    const config = activityMocks.createActivityPoller.mock.calls[0][0];
    await act(async () => {
      await config.fetchPage({ cursor: null });
    });

    expect(activityMocks.fetchEscrowActivity).toHaveBeenCalledWith(
      expect.objectContaining({ contractId: ALT_CONTRACT })
    );
  });

  it("fails closed without polling when no contract is available", () => {
    render(<ActivityFeed invoiceId="INV_UNREGISTERED" contractId={null} />);

    expect(activityMocks.createActivityPoller).not.toHaveBeenCalled();
    expect(activityMocks.fetchEscrowActivity).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/no escrow contract registered/i);
  });
});

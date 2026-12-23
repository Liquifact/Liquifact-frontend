/**
 * PositionCard component tests — run with `npm run test:ui` (vitest + jsdom).
 *
 * lib/escrow/position.js is mocked so tests are fully offline and deterministic.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/escrow/position.js", () => ({
  loadPosition: vi.fn(),
}));

import { loadPosition } from "@/lib/escrow/position.js";
import PositionCard from "@/components/invest/PositionCard.jsx";
import { I18nProvider } from "@/lib/i18n/I18nProvider.jsx";
import es from "@/lib/i18n/dictionaries/es.js";

const CONTRACT = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const INVESTOR = "GCSYKWAREGGDA7RN4UWNUUSFV3D56PXID7WOWXA5B6V4OVGR3KVTH62T";

function makePosition(overrides = {}) {
  return {
    investor: INVESTOR,
    contribution: 10_000_000n, // 1 USDC
    shareBps: 2500, // 25%
    yieldBps: 800, // 8%
    claimNotBefore: 1_800_000_000,
    claimed: false,
    refunded: false,
    claimablePayout: 0n,
    errors: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PositionCard", () => {
  it("renders nothing for a zero contribution", async () => {
    loadPosition.mockResolvedValue(makePosition({ contribution: 0n }));
    const { container } = render(<PositionCard contractId={CONTRACT} investor={INVESTOR} />);
    await waitFor(() => expect(loadPosition).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector(".position-card")).toBeNull());
  });

  it("renders nothing when loadPosition returns null", async () => {
    loadPosition.mockResolvedValue(null);
    const { container } = render(<PositionCard contractId={CONTRACT} investor={INVESTOR} />);
    await waitFor(() => expect(container.querySelector(".position-card")).toBeNull());
  });

  it("renders nothing without a contractId or investor", () => {
    const { container } = render(<PositionCard investor={INVESTOR} />);
    expect(container.querySelector(".position-card")).toBeNull();
    expect(loadPosition).not.toHaveBeenCalled();
  });

  it("renders contribution, share, yield, payout and claim date", async () => {
    loadPosition.mockResolvedValue(makePosition());
    render(<PositionCard contractId={CONTRACT} investor={INVESTOR} currency="USDC" />);

    expect(await screen.findByText("Your on-chain position")).toBeInTheDocument();
    expect(screen.getByText("Contribution")).toBeInTheDocument();
    expect(screen.getByText("Share of raise")).toBeInTheDocument();
    expect(screen.getByText("Effective yield")).toBeInTheDocument();
    expect(screen.getByText("Projected payout")).toBeInTheDocument();
    expect(screen.getByText("Claim available from")).toBeInTheDocument();
    // 1 USDC at 8% -> 1.08 USDC payout
    expect(screen.getByText("1.08 USDC")).toBeInTheDocument();
    expect(screen.getByText("25.00%")).toBeInTheDocument();
    expect(screen.getByText("8.00%")).toBeInTheDocument();
    // claimNotBefore 1_800_000_000 -> 2027-01-15 UTC
    expect(screen.getByText("Jan 15, 2027")).toBeInTheDocument();
  });

  it("shows the unlocked label when there is no claim gate", async () => {
    loadPosition.mockResolvedValue(makePosition({ claimNotBefore: 0 }));
    render(<PositionCard contractId={CONTRACT} investor={INVESTOR} />);
    expect(await screen.findByText("No lock — claimable once settled")).toBeInTheDocument();
  });

  it("reloads when refreshKey changes", async () => {
    loadPosition.mockResolvedValue(makePosition());
    const { rerender } = render(<PositionCard contractId={CONTRACT} investor={INVESTOR} refreshKey={0} />);
    await screen.findByText("Your on-chain position");
    expect(loadPosition).toHaveBeenCalledTimes(1);

    loadPosition.mockResolvedValue(makePosition({ contribution: 20_000_000n }));
    rerender(<PositionCard contractId={CONTRACT} investor={INVESTOR} refreshKey={1} />);
    await waitFor(() => expect(loadPosition).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("2 USDC")).toBeInTheDocument();
  });

  it("renders Spanish strings under the es locale", async () => {
    loadPosition.mockResolvedValue(makePosition());
    render(
      <I18nProvider locale="es" dict={es}>
        <PositionCard contractId={CONTRACT} investor={INVESTOR} />
      </I18nProvider>,
    );
    expect(await screen.findByText("Tu posición on-chain")).toBeInTheDocument();
    expect(screen.getByText("Participación en la ronda")).toBeInTheDocument();
    expect(screen.getByText("Pago proyectado")).toBeInTheDocument();
  });
});

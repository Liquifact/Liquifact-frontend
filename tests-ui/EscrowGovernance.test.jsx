/**
 * UI test suite for the EscrowGovernance component.
 *
 * Uses Vitest + React Testing Library + jsdom.
 * Run with: npm run test:ui
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import EscrowGovernance from "@/app/marketplace/[id]/escrow/EscrowGovernance";
import { vi } from "vitest";

// Mock the i18n functions
vi.mock("@/lib/i18n/I18nProvider", () => ({
  useT: () => (key) => key,
}));

vi.mock("@/lib/escrow/governance", () => {
  const actual = await import("@/lib/escrow/governance");
  return {
    loadGovernance: actual.loadGovernance,
    governanceAlerts: actual.governanceAlerts,
  };
});

vi.mock("@/lib/stellar/soroban", () => ({
  simulateContractCall: vi.fn(),
}));

const TEST_CONTRACT_ID = "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";

describe("EscrowGovernance component", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders version when available", async () => {
    // Mock loadGovernance to return version 101
    global.loadGovernance = async () => ({
      version: "101",
      pendingAdmin: undefined,
      pendingUpgrade: undefined,
      treasury: undefined,
      pauser: undefined,
      pendingFeeSchedule: undefined,
    });

    // Mock simulateContractCall
    global.simulateContractCall = async () => ({ version: "101" });

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Version should be displayed
    expect(screen.getByText("Version")).toBeInTheDocument();
    expect(screen.getByText("101")).toBeInTheDocument();
  });

  it("shows treasury address with CopyButton and explorer link", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      treasury: "GTRSry...testtreasury",
      pendingAdmin: undefined,
      pendingUpgrade: undefined,
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Treasury address should be displayed
    const treasuryRow = screen.getByText("GTRSry...testtreasury");
    expect(treasuryRow).toBeInTheDocument();

    // CopyButton should be present
    const copyBtn = screen.getByRole("button", { name: /Copy treasury/i });
    expect(copyBtn).toBeInTheDocument();

    // Explorer link should be present
    const explorerLink = screen.getByRole("link", { name: /stellar\.expert/i });
    expect(explorerLink).toBeInTheDocument();
  });

  it("shows pending upgrade ETA", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      pendingUpgrade: "2000n",
      pendingAdmin: undefined,
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Pending upgrade should be displayed
    expect(screen.getByText("Pending upgrade")).toBeInTheDocument();
  });

  it("shows pending admin transfer", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      pendingAdmin: "GABC123...testadmin",
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Pending admin should be displayed
    expect(screen.getByText("Pending admin transfer")).toBeInTheDocument();
  });

  it("shows pending fee schedule", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      pendingFeeSchedule: "250n",
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Pending fee schedule should be displayed
    expect(screen.getByText("Pending fee schedule")).toBeInTheDocument();
    expect(screen.getByText("2.50%")).toBeInTheDocument();
  });

  it("shows warning banner when governanceAlerts is non-empty", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      pendingAdmin: "GABC123...testadmin",
      pendingUpgrade: "2000n",
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Warning banner should be present
    const warningBanner = screen.getByRole("alert", { name: /Governance status/i });
    expect(warningBanner).toBeInTheDocument();
  });

  it("shows no warning banner when there are no alerts", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      pendingAdmin: undefined,
      pendingUpgrade: undefined,
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // No warning banner should be present
    const warningBanners = screen.queryAllByRole("alert", { name: /Governance status/i });
    expect(warningBanners.length).toBe(0);
  });

  it("renders addresses copyable and links to stellar.expert", async () => {
    global.loadGovernance = async () => ({
      version: "101",
      treasury: "GTRSry...testtreasury",
      pauser: "GPause...testpauser",
    });

    global.simulateContractCall = async () => ({});

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Treasury address link
    const treasuryLink = screen.getByRole("link", { name: /stellar\.expert/i });
    expect(treasuryLink).toBeInTheDocument();

    // Pauser address link
    const pauserLink = screen.getByRole("link", { name: /stellar\.expert/i });
    expect(pauserLink).toBeInTheDocument();
  });

  it("handles failed governance read gracefully", async () => {
    global.loadGovernance = async () => ({
      version: undefined,
      pendingAdmin: undefined,
      pendingUpgrade: undefined,
      treasury: undefined,
      pauser: undefined,
      pendingFeeSchedule: undefined,
    });

    global.simulateContractCall = async () => {
      throw new Error("simulated failure");
    };

    render(<EscrowGovernance params={{ id: "INV_0001" }} />);

    // Should show "unavailable" messages instead of crashing
    const unavailableItems = screen.getAllByText(/unavailable/i);
    expect(unavailableItems.length).toBeGreaterThan(0);
  });
});
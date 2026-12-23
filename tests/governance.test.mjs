/**
 * Test suite for lib/escrow/governance.js
 *
 * Uses the Vitest test runner (imported via node --test).
 * See: package.json "test" script runs `node --test tests/*.test.mjs`
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { loadGovernance, governanceAlerts } from "../lib/escrow/governance.js";

// Mock simulateContractCall for testing
const mockCall = async ({ contractId, method, args }) => {
  // Mock contract responses based on method
  switch (method) {
    case "get_version":
      return 101n; // version as bigint
    case "get_pending_admin":
      return "GABC123...testadmin"; // admin address
    case "get_pending_upgrade":
      return 500n; // upgrade at ledger 500
    case "get_treasury":
      return "GTRSry...testtreasury"; // treasury address
    case "get_pauser":
      return "GPause...testpauser"; // pauser address
    case "get_pending_fee_schedule":
      return 250n; // 2.50% in bps
    default:
      throw new Error(`Unknown method: ${method}`);
  }
};

describe("loadGovernance", () => {
  it("reads all getters in parallel and returns values", async () => {
    const result = await loadGovernance({ contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P", call: mockCall });
    expect(result.version).toBe("101");
    expect(result.pendingAdmin).toBe("GABC123...testadmin");
    expect(result.pendingUpgrade).toBe("500");
    expect(result.treasury).toBe("GTRSry...testtreasury");
    expect(result.pauser).toBe("GPause...testpauser");
    expect(result.pendingFeeSchedule).toBe("250");
  });

  it("returns null/undefined for failed getters", async () => {
    const failingCall = async () => { throw new Error("simulated failure"); };
    const result = await loadGovernance({ contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P", call: failingCall });
    // All getters should fail and return undefined
    expect(result.version).toBeUndefined();
    expect(result.pendingAdmin).toBeUndefined();
    expect(result.pendingUpgrade).toBeUndefined();
    expect(result.treasury).toBeUndefined();
    expect(result.pauser).toBeUndefined();
    expect(result.pendingFeeSchedule).toBeUndefined();
  });

  it("handles mixed success/failure gracefully", async () => {
    let callCount = 0;
    const mixedCall = async ({ contractId, method }) => {
      callCount++;
      if (method === "get_version") return 101n;
      if (method === "get_pending_upgrade") return 500n;
      throw new Error(`simulated failure for ${method}`);
    };
    const result = await loadGovernance({ contractId: "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P", call: mixedCall });
    // Successful getters should have values, failed should be undefined
    expect(result.version).toBe("101");
    expect(result.pendingUpgrade).toBe("500");
    expect(result.pendingAdmin).toBeUndefined();
    expect(result.treasury).toBeUndefined();
    expect(result.pauser).toBeUndefined();
    expect(result.pendingFeeSchedule).toBeUndefined();
  });
});

describe("governanceAlerts", () => {
  const now = 1000; // fixed timestamp

  it("flags pending upgrade with ETA", () => {
    const state = { pendingUpgrade: 1050n };
    const alerts = governanceAlerts(state, now);
    expect(alerts.length).toBe(1);
    expect(alerts[0].type).toBe("pending-upgrade");
    expect(alerts[0].title).toBe("Pending contract upgrade");
    // ETA: (1050 - 1000) * 5 = 250 seconds
    expect(alerts[0].eta).toBe(250);
  });

  it("returns empty array when no pending items", () => {
    const state = { version: 101n };
    const alerts = governanceAlerts(state, now);
    expect(alerts).toEqual([]);
  });

  it("flags pending admin transfer", () => {
    const state = { pendingAdmin: "GABC123...testadmin" };
    const alerts = governanceAlerts(state, now);
    expect(alerts.length).toBe(1);
    expect(alerts[0].type).toBe("pending-admin");
    expect(alerts[0].title).toBe("Pending admin transfer");
  });

  it("flags pending fee schedule", () => {
    const state = { pendingFeeSchedule: 250n };
    const alerts = governanceAlerts(state, now);
    expect(alerts.length).toBe(1);
    expect(alerts[0].type).toBe("pending-fee-schedule");
    expect(alerts[0].title).toBe("Pending fee schedule");
    // 250 bps = 2.50%
    expect(alerts[0].detail).toContain("2.50%");
  });

  it("ignores undefined/null empty values", () => {
    const state = { pendingAdmin: "", pendingFeeSchedule: null, pendingUpgrade: undefined };
    const alerts = governanceAlerts(state, now);
    // Should only flag items with valid values
    expect(alerts.length).toBe(0);
  });
});
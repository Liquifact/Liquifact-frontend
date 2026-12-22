import test from "node:test";
import assert from "node:assert/strict";
import { capacityByCurrency, maturityLadder, riskMix, yieldHistogram } from "../lib/insights.js";

const NOW = Date.parse("2026-12-15T12:00:00Z");

test("yieldHistogram buckets valid yields and handles empty or missing data", () => {
  assert.deepEqual(yieldHistogram([], [500, 1000]), [
    { minBps: 0, maxBps: 500, count: 0 },
    { minBps: 500, maxBps: 1000, count: 0 },
    { minBps: 1000, maxBps: null, count: 0 },
  ]);
  assert.deepEqual(yieldHistogram([{ yieldBps: 500 }], [500, 1000]).map(({ count }) => count), [0, 1, 0]);
  assert.deepEqual(yieldHistogram([{ yieldBps: 499 }, { yieldBps: 500 }, { yieldBps: 1400 }, { yieldBps: "bad" }], [500, 1000]), [
    { minBps: 0, maxBps: 500, count: 1 },
    { minBps: 500, maxBps: 1000, count: 1 },
    { minBps: 1000, maxBps: null, count: 1 },
  ]);
});

test("maturityLadder groups overdue and future active invoices by UTC month", () => {
  assert.deepEqual(maturityLadder([], NOW), []);
  assert.deepEqual(maturityLadder([{ dueDate: "2027-01-02", status: "open" }], NOW), [
    { month: "2027-01", count: 1 },
  ]);
  assert.deepEqual(
    maturityLadder([
      { dueDate: "2026-12-14", status: "open" },
      { dueDate: "2026-12-31", status: "funded" },
      { dueDate: "2027-01-02", status: "open" },
      { dueDate: "2026-12-01", status: "settled" },
    ], NOW),
    [
      { month: "overdue", count: 1 },
      { month: "2026-12", count: 1 },
      { month: "2027-01", count: 1 },
    ],
  );
});

test("capacityByCurrency preserves exact 7-decimal totals across currencies and statuses", () => {
  assert.deepEqual(capacityByCurrency([]), []);
  assert.deepEqual(capacityByCurrency([{ amount: "1.0000001", currency: "XLM", status: "open" }]), [
    { currency: "XLM", total: 10_000_001n, byStatus: { open: 10_000_001n } },
  ]);
  const [xlm, usdc] = capacityByCurrency([
    { amount: "0.0000001", currency: "XLM", status: "open" },
    { amount: "0.0000002", currency: "XLM", status: "funded" },
    { amount: "0.0000003", currency: "USDC", status: "open" },
  ]);
  assert.deepEqual(xlm, {
    currency: "XLM",
    total: 3n,
    byStatus: { open: 1n, funded: 2n },
  });
  assert.deepEqual(usdc, { currency: "USDC", total: 3n, byStatus: { open: 3n } });
});

test("riskMix includes active scored invoices and ignores terminal invoices", () => {
  assert.deepEqual(riskMix([], NOW).map(({ band, count }) => ({ band, count })), [
    { band: "Low", count: 0 },
    { band: "Moderate", count: 0 },
    { band: "Elevated", count: 0 },
    { band: "High", count: 0 },
  ]);
  assert.equal(riskMix([{ status: "open", dueDate: "2027-12-01", amount: "100", currency: "USDC", yieldBps: 500 }], NOW)
    .reduce((sum, item) => sum + item.count, 0), 1);
  const mix = riskMix([
    { status: "open", dueDate: "2027-12-01", amount: "100", currency: "USDC", yieldBps: 500 },
    { status: "settled", dueDate: "2026-12-01", amount: "100", currency: "USDC", yieldBps: 500 },
  ], NOW);
  assert.equal(mix.reduce((sum, item) => sum + item.count, 0), 1);
});

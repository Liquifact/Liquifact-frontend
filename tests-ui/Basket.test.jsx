import React from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { basketReducer, loadBasket, saveBasket } from "@/lib/basket.js";
import { CONTRACT_ID } from "@/lib/config.js";

// Mock localStorage before each test
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(cleanup);

const invoice = {
  id: "INV_0001",
  sme: "Acme",
  debtor: "Globex",
  amount: 100,
  fundedAmount: 0,
  currency: "XLM",
  status: "open",
  onChain: true,
  yieldBps: 800,
  dueDate: "2027-01-17",
};

const address = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const hash = "a".repeat(64);

vi.mock("@/lib/stellar/fund.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    prepareFund: vi.fn(),
    signAndSubmit: vi.fn(),
    buildFundTx: vi.fn(),
    hashHex: vi.fn((tx) => tx ? "abc123".repeat(8).slice(0, 64) : ""),
  };
});

vi.mock("@/lib/escrow/registry.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    escrowFor: vi.fn(async (invoice) => {
      // Return a contract ID for on-chain invoices
      if (invoice.onChain && invoice.status === "open") {
        return { contractId: CONTRACT_ID, source: "registry" };
      }
      return null;
    }),
  };
});

vi.mock("@/lib/escrow/constraints.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    loadConstraints: vi.fn(() => Promise.resolve({
      minContributionFloor: 1000n,
      maxPerInvestorCap: null,
      remainingCapacity: 1000000n,
      fundingDeadline: null,
      paused: false,
      legalHold: false,
      status: 0,
      contribution: null,
      errors: [],
    })),
    validateContribution: vi.fn((amount, constraints) => {
      if (amount <= 0n) return { ok: false, code: "invalidAmount", message: "Enter a positive amount", amountStroops: null };
      if (amount > (constraints.remainingCapacity ?? 0n)) {
        return { ok: false, code: "aboveCapacity", message: "Amount exceeds remaining capacity", amountStroops: amount };
      }
      return { ok: true, code: null, message: null, amountStroops: amount };
    }),
  };
});

vi.mock("@/lib/stellar/amount.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    toStroops: vi.fn((amount) => {
      // Convert "100" to stroops - 1 XLM = 1000000 stroops typically
      // For testing, just return a positive bigint
      return 1000000n;
    }),
    remainingStroops: vi.fn(),
  };
});

test("basketReducer initial state", () => {
  const state = [];
  // Just verify the reducer function exists and handles known actions
  const result = basketReducer(state, { type: "ADD", payload: { invoiceId: "INV_001", amount: "50" } });
  assert.ok(Array.isArray(result));
});

test("basketReducer handles ADD with duplicate", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "idle", hash: "", error: null },
  ];
  const action = { type: "ADD", payload: { invoiceId: "INV_001", amount: "100" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result.error, "duplicate");
  assert.strictEqual(result.length, 1);
});

test("basketReducer handles ADD with basketFull", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "idle", hash: "", error: null },
    { invoiceId: "INV_002", amount: "100", status: "idle", hash: "", error: null },
    { invoiceId: "INV_003", amount: "150", status: "idle", hash: "", error: null },
    { invoiceId: "INV_004", amount: "200", status: "idle", hash: "", error: null },
    { invoiceId: "INV_005", amount: "250", status: "idle", hash: "", error: null },
  ];
  const action = { type: "ADD", payload: { invoiceId: "INV_006", amount: "300" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result.error, "basketFull");
  assert.strictEqual(result.length, 5);
});

test("basketReducer handles REMOVE", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "idle", hash: "", error: null },
    { invoiceId: "INV_002", amount: "100", status: "idle", hash: "", error: null },
  ];
  const action = { type: "REMOVE", payload: { invoiceId: "INV_001" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].invoiceId, "INV_002");
});

test("basketReducer handles SET_AMOUNT", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "idle", hash: "", error: null },
  ];
  const action = { type: "SET_AMOUNT", payload: { invoiceId: "INV_001", amount: "100" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].amount, "100");
});

test("basketReducer handles START_PREPARING", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "idle", hash: "", error: null },
  ];
  const action = { type: "START_PREPARING", payload: { invoiceId: "INV_001" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].status, "preparing");
});

test("basketReducer handles NEXT_ITEM with idle items", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "preparing", hash: "", error: null },
    { invoiceId: "INV_002", amount: "100", status: "idle", hash: "", error: null },
  ];
  const action = { type: "NEXT_ITEM" };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].status, "done");
  assert.strictEqual(result[1].status, "preparing");
});

test("basketReducer handles NEXT_ITEM when all done", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "done", hash: "", error: null },
  ];
  const action = { type: "NEXT_ITEM" };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].status, "done");
});

test("basketReducer handles MARK_FAILED", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "preparing", hash: "", error: null },
  ];
  const action = { type: "MARK_FAILED", payload: { invoiceId: "INV_001", error: "Insufficient funds" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].status, "failed");
  assert.strictEqual(result[0].error, "Insufficient funds");
});

test("basketReducer handles MARK_SKIPPED", () => {
  const state = [
    { invoiceId: "INV_001", amount: "50", status: "preparing", hash: "", error: null },
  ];
  const action = { type: "MARK_SKIPPED", payload: { invoiceId: "INV_001" } };
  const result = basketReducer(state, action);
  assert.strictEqual(result[0].status, "skipped");
});

test("basket i18n strings exist in en dictionary", () => {
  const en = require("../lib/i18n/dictionaries/en.js").default;
  expect(en["basket.title"]).toBeDefined();
  expect(en["basket.add"]).toBeDefined();
  expect(en["basket.status.done"]).toBeDefined();
});

test("basket i18n strings exist in es dictionary", () => {
  const es = require("../lib/i18n/dictionaries/es.js").default;
  expect(es["basket.title"]).toBeDefined();
  expect(es["basket.add"]).toBeDefined();
  expect(es["basket.status.done"]).toBeDefined();
});
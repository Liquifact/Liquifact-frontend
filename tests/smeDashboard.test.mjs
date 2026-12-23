import assert from "node:assert/strict";
import test from "node:test";
import { buildSmeDashboard } from "../lib/smeDashboard.js";
import { parse } from "../lib/money.js";

const SME = "GA7TXEBMEPQCLHIYCWDN7RKAO5IMRD2UV7O7TZXMEW6VZUMEXNR4XBB5";
const OTHER = "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR";

const invoices = [
  { id: "INV-A", smeAddress: SME, status: "open", currency: "USDC", amount: "100.10", fundedAmount: "0.10", onChain: true },
  { id: "INV-B", smeAddress: SME, status: "funded", currency: "USDC", amount: "0.20", fundedAmount: "0.20", onChain: true },
  { id: "INV-C", smeAddress: SME, status: "cancelled", currency: "USDC", amount: "80", fundedAmount: "10", onChain: true },
  { id: "INV-D", smeAddress: SME, status: "settled", currency: "XLM", amount: "50", fundedAmount: "50", onChain: false },
  { id: "INV-E", smeAddress: OTHER, status: "open", currency: "USDC", amount: "500", fundedAmount: "0", onChain: true },
];

test("only returns invoices whose smeAddress exactly matches the connected address", () => {
  const { rows } = buildSmeDashboard({ invoices, address: SME });
  assert.deepEqual(rows.map((row) => row.id), ["INV-A", "INV-B", "INV-C", "INV-D"]);

  assert.deepEqual(buildSmeDashboard({ invoices, address: `${SME} ` }).rows, []);
  assert.deepEqual(buildSmeDashboard({ invoices, address: SME.toLowerCase() }).rows, []);
  assert.deepEqual(buildSmeDashboard({ invoices, address: OTHER }).rows.map((row) => row.id), ["INV-E"]);
  assert.deepEqual(buildSmeDashboard({ invoices, address: null }), { rows: [], groups: {}, totals: [] });
  assert.deepEqual(buildSmeDashboard(), { rows: [], groups: {}, totals: [] });
});

test("groups issuer invoices by normalized status", () => {
  const { groups } = buildSmeDashboard({ invoices, address: SME });
  assert.deepEqual(Object.keys(groups).sort(), ["cancelled", "funded", "open", "settled"]);
  assert.deepEqual(groups.open.map((row) => row.id), ["INV-A"]);
  assert.deepEqual(groups.funded.map((row) => row.id), ["INV-B"]);
  assert.deepEqual(groups.cancelled.map((row) => row.id), ["INV-C"]);
  assert.deepEqual(groups.settled.map((row) => row.id), ["INV-D"]);
});

test("computes BigInt-exact per-currency raised and outstanding totals excluding cancelled invoices", () => {
  const { rows, totals } = buildSmeDashboard({ invoices, address: SME });
  assert.deepEqual(totals.map((total) => total.currency), ["USDC", "XLM"]);

  const usdc = totals.find((total) => total.currency === "USDC");
  assert.equal(typeof usdc.raised, "bigint");
  assert.equal(typeof usdc.outstanding, "bigint");
  assert.equal(usdc.raised, parse("10.3", "USDC"));
  assert.equal(usdc.outstanding, parse("100", "USDC"));
  assert.equal(usdc.count, 3);

  const xlm = totals.find((total) => total.currency === "XLM");
  assert.equal(xlm.raised, parse("50", "XLM"));
  assert.equal(xlm.outstanding, 0n);

  const cancelled = rows.find((row) => row.id === "INV-C");
  assert.equal(cancelled.outstanding, 0n);
  assert.equal(cancelled.raised, parse("10", "USDC"));
});

test("handles decimal float-drift amounts without losing precision", () => {
  const { totals, rows } = buildSmeDashboard({
    invoices: [
      { id: "F1", smeAddress: SME, status: "open", currency: "USDC", amount: "0.3", fundedAmount: "0.1" },
      { id: "F2", smeAddress: SME, status: "open", currency: "USDC", amount: "0.3", fundedAmount: "0.2" },
    ],
    address: SME,
  });
  assert.equal(totals[0].raised, parse("0.3", "USDC"));
  assert.equal(totals[0].outstanding, parse("0.3", "USDC"));
  assert.equal(rows[0].outstanding, parse("0.2", "USDC"));
  assert.equal(rows[1].outstanding, parse("0.1", "USDC"));
});

test("derives per-invoice action readiness and survives read errors", () => {
  const actionInvoices = [
    { id: "READY", smeAddress: SME, status: "funded", currency: "USDC", amount: 100, fundedAmount: 100, onChain: true },
    { id: "PENDING", smeAddress: SME, status: "open", currency: "USDC", amount: 100, fundedAmount: 0, onChain: true },
    { id: "ERROR", smeAddress: SME, status: "open", currency: "USDC", amount: 100, fundedAmount: 0, onChain: true },
    { id: "NOT-MINE", smeAddress: SME, status: "funded", currency: "USDC", amount: 100, fundedAmount: 100, onChain: true },
  ];
  const readiness = new Map([
    ["READY", {
      escrow: { sme_address: SME, status: 1, funded_amount: 100_0000000n },
      readiness: { ready_now: false, funded: true, maturity_reached: false, no_legal_hold: true },
      protocolFeeBps: 100,
    }],
    ["PENDING", {
      escrow: { sme_address: SME, status: 0 },
      readiness: { ready_now: false, funded: false, maturity_reached: false, no_legal_hold: true },
    }],
    ["ERROR", new Error("rpc down")],
    ["NOT-MINE", {
      escrow: { sme_address: OTHER, status: 1 },
      readiness: { ready_now: true, funded: true, maturity_reached: true, no_legal_hold: true },
    }],
  ]);

  const { rows } = buildSmeDashboard({ invoices: actionInvoices, address: SME, readiness });
  const byId = Object.fromEntries(rows.map((row) => [row.id, row]));

  assert.equal(byId.READY.actionReady, true);
  assert.equal(byId.READY.actions.withdraw.enabled, true);
  assert.equal(byId.READY.actions.isSme, true);
  assert.equal(byId.READY.actionError, false);

  assert.equal(byId.PENDING.actionReady, false);
  assert.equal(byId.PENDING.actions.withdraw.enabled, false);

  assert.equal(byId.ERROR.actionReady, false);
  assert.equal(byId.ERROR.actionError, true);
  assert.equal(byId.ERROR.actions, null);

  assert.equal(byId["NOT-MINE"].actionReady, false);
  assert.equal(byId["NOT-MINE"].actions.isSme, false);
});

test("deduplicates ids, skips id-less invoices and flags unsupported currencies", () => {
  const { rows, totals } = buildSmeDashboard({
    invoices: [
      { id: "A", smeAddress: SME, status: "open", currency: "USDC", amount: 10, fundedAmount: 1 },
      { id: "A", smeAddress: SME, status: "open", currency: "USDC", amount: 10, fundedAmount: 1 },
      null,
      { smeAddress: SME, status: "open", amount: 10 },
      { id: "B", smeAddress: SME, status: "open", currency: "DOGE", amount: 10, fundedAmount: 1 },
    ],
    address: SME,
  });
  assert.deepEqual(rows.map((row) => row.id), ["A", "B"]);
  assert.equal(rows[1].error, true);
  assert.equal(rows[1].amount, null);
  assert.deepEqual(totals.map((total) => total.currency), ["USDC"]);
});

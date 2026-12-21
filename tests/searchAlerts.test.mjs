import { test } from "node:test";
import assert from "node:assert/strict";
import { matchNewListings } from "../lib/notifications/searchAlerts.js";

const nowMs = Date.parse("2026-12-21T12:00:00.000Z");
const invoices = [
  { id: "A", status: "open", currency: "USDC", yieldBps: 700, dueDate: "2027-01-10", amount: 100 },
  { id: "B", status: "funded", currency: "USDC", yieldBps: 900, dueDate: "2027-01-10", amount: 100 },
  { id: "C", status: "open", currency: "XLM", yieldBps: 900, dueDate: "2027-01-10", amount: 100 },
];

test("returns one filtered alert per saved search for only previously unseen invoice ids", () => {
  const alerts = matchNewListings(
    new Set(["A"]),
    invoices,
    [
      { id: "open-usdc", name: "Open USDC", query: "status=open&currency=USDC", alerts: true },
      { id: "all", name: "All", query: "", alerts: true },
      { id: "off", name: "Disabled", query: "", alerts: false },
    ],
    nowMs,
  );
  assert.deepEqual(alerts, [{
    type: "search_match",
    searchId: "all",
    searchName: "All",
    invoiceIds: ["B", "C"],
    href: "/marketplace",
    at: new Date(nowMs).toISOString(),
  }]);

  assert.deepEqual(matchNewListings([], invoices, [
    { id: "open-usdc", name: "Open USDC", query: "status=open&currency=USDC", alerts: true },
  ], nowMs)[0].invoiceIds, ["A"]);
});

test("matches all pages and does not alert on existing ids", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    id: `INV_${i}`,
    status: "open",
    currency: "USDC",
    dueDate: "2027-01-10",
    amount: 100,
  }));
  const alerts = matchNewListings(
    many.slice(0, 3).map((invoice) => invoice.id),
    many,
    [{ id: "open", name: "Open", query: "status=open", alerts: true }],
    nowMs,
  );
  assert.equal(alerts.length, 1);
  assert.deepEqual(alerts[0].invoiceIds, many.slice(3).map((invoice) => invoice.id));
});

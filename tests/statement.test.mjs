import { test } from "node:test";
import assert from "node:assert/strict";
import {
  availableYears,
  buildStatement,
  EVENT_TYPES,
  minorToDecimalString,
  STATEMENT_COLUMNS,
  statementFilename,
  statementToCsv,
} from "../lib/statement.js";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);
const HASH_E = "e".repeat(64);

const SAMPLE_INVOICES = [
  { id: "INV_001", sme: "Acme Ltd", debtor: "Globex", currency: "USDC", dueDate: "2026-06-15T00:00:00Z" },
  { id: "INV_002", sme: "Beta Corp", debtor: "Initech", currency: "XLM", dueDate: "2026-09-01T00:00:00Z" },
  { id: "INV_003", sme: '=HYPERLINK("http://evil","Click")', debtor: "+cmd", currency: "USDC", dueDate: "2026-11-20T00:00:00Z" },
];

test("buildStatement only includes events whose timestamp falls in the selected UTC year", () => {
  const txs = [
    {
      hash: HASH_A,
      label: "Fund INV_001 (100 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2025-12-31T23:59:59.999Z"),
      updatedAt: Date.parse("2025-12-31T23:59:59.999Z"),
    },
    {
      hash: HASH_B,
      label: "Fund INV_001 (250 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: Date.parse("2026-01-01T00:00:00.000Z"),
    },
    {
      hash: HASH_C,
      label: "Claim INV_001 (270 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2026-12-31T23:59:59.999Z"),
      updatedAt: Date.parse("2026-12-31T23:59:59.999Z"),
    },
    {
      hash: HASH_D,
      label: "Fund INV_001 (500 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2027-01-01T00:00:00.000Z"),
      updatedAt: Date.parse("2027-01-01T00:00:00.000Z"),
    },
  ];

  const st2026 = buildStatement({ year: 2026, txs, invoices: SAMPLE_INVOICES });
  assert.equal(st2026.year, 2026);
  assert.equal(st2026.events.length, 2);
  assert.deepEqual(
    st2026.events.map((e) => e.hash),
    [HASH_B, HASH_C]
  );

  const st2025 = buildStatement({ year: 2025, txs, invoices: SAMPLE_INVOICES });
  assert.equal(st2025.events.length, 1);
  assert.equal(st2025.events[0].hash, HASH_A);

  const st2027 = buildStatement({ year: 2027, txs, invoices: SAMPLE_INVOICES });
  assert.equal(st2027.events.length, 1);
  assert.equal(st2027.events[0].hash, HASH_D);
});

test("buildStatement groups funding, unfund, refund, and claim by currency with BigInt-exact totals", () => {
  // Use values exceeding Number.MAX_SAFE_INTEGER to verify BigInt exactness
  const bigFund = 9007199254740993n; // MAX_SAFE_INTEGER + 2
  const bigClaim = 9007199254740999n;

  const txs = [
    {
      hash: HASH_A,
      type: EVENT_TYPES.FUNDING,
      label: "Fund INV_001",
      invoiceId: "INV_001",
      status: "SUCCESS",
      amountStroops: bigFund,
      createdAt: Date.parse("2026-02-01T10:00:00Z"),
    },
    {
      hash: HASH_B,
      label: "Unfund INV_001 (50 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2026-02-05T10:00:00Z"),
    },
    {
      hash: HASH_C,
      label: "Refund INV_002 (100 XLM)",
      invoiceId: "INV_002",
      status: "SUCCESS",
      createdAt: Date.parse("2026-03-10T12:00:00Z"),
    },
    {
      hash: HASH_D,
      type: EVENT_TYPES.CLAIM,
      label: "Claim INV_001",
      invoiceId: "INV_001",
      status: "SUCCESS",
      amountStroops: bigClaim,
      createdAt: Date.parse("2026-06-15T15:00:00Z"),
    },
    {
      // Pending tx must be ignored
      hash: HASH_E,
      label: "Fund INV_002 (999 XLM)",
      invoiceId: "INV_002",
      status: "PENDING",
      createdAt: Date.parse("2026-04-01T00:00:00Z"),
    },
  ];

  const statement = buildStatement({ year: 2026, txs, invoices: SAMPLE_INVOICES });
  assert.equal(statement.events.length, 4);
  assert.equal(statement.totals.length, 2);

  // Sorted by currency: USDC, XLM
  const [usdc, xlm] = statement.totals;
  assert.equal(usdc.currency, "USDC");
  assert.equal(usdc.funding, bigFund);
  assert.equal(usdc.unfund, 500000000n);
  assert.equal(usdc.refund, 0n);
  assert.equal(usdc.claim, bigClaim);
  assert.equal(usdc.net, bigClaim + 500000000n - bigFund);
  assert.equal(usdc.count, 3);

  assert.equal(xlm.currency, "XLM");
  assert.equal(xlm.funding, 0n);
  assert.equal(xlm.unfund, 0n);
  assert.equal(xlm.refund, 1000000000n);
  assert.equal(xlm.claim, 0n);
  assert.equal(xlm.net, 1000000000n);
  assert.equal(xlm.count, 1);

  // Verify totals match sum of event rows per currency
  for (const total of statement.totals) {
    const rows = statement.events.filter((e) => e.currency === total.currency);
    assert.equal(rows.length, total.count);
    for (const kind of Object.values(EVENT_TYPES)) {
      const sum = rows.filter((e) => e.type === kind).reduce((acc, e) => acc + e.amount, 0n);
      assert.equal(total[kind], sum);
    }
  }
});

test("buildStatement supplements with on-chain positions without duplicating tx events", () => {
  const txs = [
    {
      hash: HASH_A,
      label: "Fund INV_001 (250 USDC)",
      invoiceId: "INV_001",
      status: "SUCCESS",
      createdAt: Date.parse("2026-01-15T00:00:00Z"),
    },
  ];

  const positions = [
    {
      id: "INV_001",
      invoice: SAMPLE_INVOICES[0],
      currency: "USDC",
      status: "funded",
      contributed: 2500000000n,
      refunded: false,
      exitStatus: "active",
      error: false,
    },
    {
      id: "INV_002",
      invoice: SAMPLE_INVOICES[1],
      currency: "XLM",
      status: "cancelled",
      contributed: 1500000000n,
      refunded: true,
      exitStatus: "refunded",
      error: false,
    },
  ];

  const statement = buildStatement({ year: 2026, txs, positions, invoices: SAMPLE_INVOICES });
  // INV_001 funding comes from tx (not duplicated); INV_002 funding + refund come from position
  assert.equal(statement.events.length, 3);
  assert.equal(statement.events.filter((e) => e.invoiceId === "INV_001" && e.type === "funding").length, 1);
  assert.equal(statement.events.filter((e) => e.invoiceId === "INV_002" && e.source === "position").length, 2);
});

test("statementToCsv neutralises cells beginning with = + - @ via sanitizeCell", () => {
  const txs = [
    {
      hash: HASH_A,
      type: EVENT_TYPES.FUNDING,
      label: "Fund INV_003",
      invoiceId: "INV_003",
      status: "SUCCESS",
      amountStroops: 1255000000n, // 125.5 USDC
      createdAt: Date.parse("2026-05-01T12:00:00Z"),
    },
    {
      hash: HASH_B,
      type: EVENT_TYPES.REFUND,
      label: "Refund @INV_BAD",
      invoiceId: "@INV_BAD",
      currency: "USDC",
      status: "SUCCESS",
      amountStroops: 10000000n,
      createdAt: Date.parse("2026-05-02T12:00:00Z"),
    },
    {
      hash: HASH_C,
      type: EVENT_TYPES.UNFUND,
      label: "Unfund -INV_NEG",
      invoiceId: "-INV_NEG",
      currency: "USDC",
      status: "SUCCESS",
      amountStroops: 20000000n,
      createdAt: Date.parse("2026-05-03T12:00:00Z"),
    },
  ];

  const statement = buildStatement({ year: 2026, txs, invoices: SAMPLE_INVOICES });
  const csv = statementToCsv(statement);
  const lines = csv.trim().split("\r\n");

  assert.equal(lines[0], STATEMENT_COLUMNS.map((c) => c.label).join(","));
  // SME starts with = and debtor starts with +
  assert.ok(lines[1].includes(`"'=HYPERLINK(""http://evil"",""Click"")"`));
  assert.ok(lines[1].includes("'+cmd"));
  assert.ok(lines[1].includes(",125.5,"));
  // Invoice IDs starting with @ and - are neutralised
  assert.ok(lines[2].includes("'@INV_BAD"));
  assert.ok(lines[3].includes("'-INV_NEG"));
});

test("minorToDecimalString, statementFilename, and availableYears helpers work as expected", () => {
  assert.equal(minorToDecimalString(123456789n, "USDC"), "12.3456789");
  assert.equal(minorToDecimalString(100000000n, "XLM"), "10");
  assert.equal(minorToDecimalString(-5000000n, "USDC"), "-0.5");
  assert.equal(statementFilename(2026), "liquifact-statement-2026.csv");

  const years = availableYears({
    txs: [{ createdAt: Date.parse("2024-07-01T00:00:00Z") }],
    invoices: [{ dueDate: "2025-03-01T00:00:00Z" }],
    currentYear: 2026,
  });
  assert.deepEqual(years, [2026, 2025, 2024]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSource } from "../scripts/check-test-mocks.mjs";

test("checkSource passes on a clean test file", () => {
  const cleanFixture = `
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import OnChainFunding from "@/components/OnChainFunding";

vi.mock("@/lib/stellar/fund", () => ({ fundInvoice: vi.fn() }));
vi.mock("@/lib/stellar/freighter", () => ({ getAddress: vi.fn() }));

describe("OnChainFunding", () => {
  it("renders", () => {
    render(<OnChainFunding />);
    expect(screen.getByText("Fund")).toBeTruthy();
  });
});
`;

  const result = checkSource(cleanFixture, "tests-ui/Clean.test.jsx");
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
});

test("checkSource fails on duplicate vi.mock targets with file and line", () => {
  const duplicateMockFixture = `
import { vi } from "vitest";

vi.mock("@/lib/stellar/fund", () => ({ fundInvoice: vi.fn() }));
vi.mock("@/lib/stellar/freighter", () => ({ getAddress: vi.fn() }));
vi.mock("@/lib/stellar/fund", () => ({ fundInvoice: vi.fn() }));
`;

  const result = checkSource(duplicateMockFixture, "tests-ui/DuplicateMock.test.jsx");
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].type, "duplicate-mock");
  assert.equal(result.errors[0].file, "tests-ui/DuplicateMock.test.jsx");
  assert.equal(result.errors[0].line, 6);
  assert.equal(result.errors[0].firstLine, 4);
  assert.equal(result.errors[0].target, "@/lib/stellar/fund");
  assert.match(result.errors[0].message, /tests-ui\/DuplicateMock\.test\.jsx:6/);
  assert.match(result.errors[0].message, /@\/lib\/stellar\/fund/);
});

test("checkSource fails on duplicate imported identifiers with file and line", () => {
  const duplicateImportFixture = `
import { render, screen } from "@testing-library/react";
import { fireEvent, render } from "@testing-library/react";
`;

  const result = checkSource(duplicateImportFixture, "tests-ui/DuplicateImport.test.jsx");
  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].type, "duplicate-import");
  assert.equal(result.errors[0].file, "tests-ui/DuplicateImport.test.jsx");
  assert.equal(result.errors[0].line, 3);
  assert.equal(result.errors[0].firstLine, 2);
  assert.equal(result.errors[0].identifier, "render");
  assert.match(result.errors[0].message, /tests-ui\/DuplicateImport\.test\.jsx:3/);
  assert.match(result.errors[0].message, /render/);
});

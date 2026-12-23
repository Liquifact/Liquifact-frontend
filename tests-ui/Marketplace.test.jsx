/**
 * tests/Marketplace.test.jsx
 *
 * Component tests for app/marketplace/Marketplace.jsx.
 * Tooling: Vitest + @testing-library/react + jsdom.
 *
 * Design:
 *   - `useSearchParams` returns whatever `_qs` holds at call time.
 *   - `useRouter` returns fresh push/replace spies each render; they update
 *     `_qs` so the *next* render (triggered manually with `rerender`) sees the
 *     new params.
 *   - For tests that only need "load a URL and assert the view", setting `_qs`
 *     before `render()` is sufficient — no re-render required.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { Suspense } from "react";
import { applyQuery, DEFAULTS } from "../lib/marketplaceQuery.js";

// ---------------------------------------------------------------------------
// Shared mutable URL state
// ---------------------------------------------------------------------------
let _qs = "";

// ---------------------------------------------------------------------------
// Mocks — declared before any imports that depend on them
// ---------------------------------------------------------------------------

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

// Capture push/replace calls in module-level arrays for assertions
const pushLog = [];
const replaceLog = [];

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(_qs),
  useRouter: () => ({
    push: (url) => {
      pushLog.push(url);
      _qs = url.includes("?") ? url.split("?")[1] : "";
    },
    replace: (url) => {
      replaceLog.push(url);
      _qs = url.includes("?") ? url.split("?")[1] : "";
    },
  }),
}));

const MOCK_INVOICES = [
  { id: "INV_0001", sme: "Acme Components",      debtor: "Globex Retail",      amount: 100,   currency: "XLM",  fundedAmount: 0,     yieldBps: 800,  dueDate: "2027-01-17", status: "open",      onChain: false },
  { id: "INV_0002", sme: "Northwind Textiles",    debtor: "Initech Wholesale",  amount: 25000, currency: "USDC", fundedAmount: 18000, yieldBps: 650,  dueDate: "2026-12-30", status: "open",      onChain: false },
  { id: "INV_0003", sme: "Blue Harbor Logistics", debtor: "Umbrella Foods",     amount: 42000, currency: "USDC", fundedAmount: 42000, yieldBps: 720,  dueDate: "2026-11-28", status: "funded",    onChain: false },
  { id: "INV_0004", sme: "Sunrise Agritech",      debtor: "Stark Industries",   amount: 12500, currency: "USDC", fundedAmount: 12500, yieldBps: 900,  dueDate: "2026-09-30", status: "settled",   onChain: false },
  { id: "INV_0005", sme: "Delta Freight",         debtor: "North Star Exports", amount: 5000,  currency: "USDC", fundedAmount: 0,     yieldBps: 1000, dueDate: "2026-10-15", status: "cancelled", onChain: false },
];

const queryInvoicesMock = vi.fn();

const getAccountStateMock = vi.fn(() =>
  Promise.resolve({ exists: true, xlmBalance: 100, trustlines: [] }),
);

vi.mock("../lib/api.js", () => ({
  queryInvoices: (...args) => queryInvoicesMock(...args),
}));

vi.mock("../lib/stellar/horizon.js", () => ({
  getAccountState: (...args) => getAccountStateMock(...args),
}));

// Import after mocks are registered
const { default: Marketplace } = await import("../app/marketplace/Marketplace.jsx");
const { WalletProvider } = await import("../components/wallet/WalletProvider.jsx");
const { createWalletAdapter } = await import("../lib/stellar/wallet/adapter.js");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderMarketplace(initialQs = "") {
  _qs = initialQs;
  return render(
    <Suspense fallback={<div>Loading…</div>}>
      <Marketplace />
    </Suspense>,
  );
}

/** Re-render with a new URL (simulates Back/Forward or a push taking effect). */
function navigate(renderResult, newQs) {
  _qs = newQs;
  renderResult.rerender(
    <Suspense fallback={<div>Loading…</div>}>
      <Marketplace />
    </Suspense>,
  );
}

/**
 * Emulate the backend contract for GET /api/invoices: apply every server-side
 * filter (everything except the client-side `q`) and page the result by
 * `cursor` (treated as an offset). Mirrors queryInvoices()'s return shape.
 */
function serverQuery(source) {
  return (state, { cursor, limit } = {}) => {
    const pageSize = limit ?? DEFAULTS.pageSize;
    const filtered = applyQuery(source, {
      ...state,
      q: "", // the backend has no search endpoint
      page: 1,
      pageSize: source.length,
    }).items;
    const start = cursor ? Number(cursor) : 0;
    const page = filtered.slice(start, start + pageSize);
    const nextCursor =
      start + pageSize < filtered.length ? String(start + pageSize) : null;
    return Promise.resolve({ data: page, nextCursor, offline: false });
  };
}

beforeEach(() => {
  // Always restore real timers first — a fake-timer test that times out would
  // otherwise leave vi.useFakeTimers() active and break every subsequent test's
  // waitFor() calls (which rely on real setTimeout internally).
  vi.useRealTimers();
  _qs = "";
  pushLog.length = 0;
  replaceLog.length = 0;
  window.localStorage.removeItem("liquifact-marketplace-view");
  getAccountStateMock.mockClear();
  getAccountStateMock.mockResolvedValue({ exists: true, xlmBalance: 100, trustlines: [] });
  queryInvoicesMock.mockReset();
  queryInvoicesMock.mockImplementation(serverQuery(MOCK_INVOICES));
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Marketplace component", () => {

  // ── Initial render ────────────────────────────────────────────────────────

  it("renders all invoices on initial load (no filters)", async () => {
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(screen.getByText("Northwind Textiles")).toBeInTheDocument();
    expect(screen.getByText("Blue Harbor Logistics")).toBeInTheDocument();
  });

  it("queries the server once on mount with the default filters + page size", async () => {
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(queryInvoicesMock).toHaveBeenCalledTimes(1);
    expect(queryInvoicesMock).toHaveBeenCalledWith(DEFAULTS, { limit: DEFAULTS.pageSize });
  });

  // ── Changing a filter re-queries and replaces the list ────────────────────

  it("re-queries the server and replaces the list after a status tab click", async () => {
    const user = userEvent.setup();
    const result = renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(queryInvoicesMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Open" }));
    // router.push updated _qs; simulate the URL change taking effect
    navigate(result, _qs);

    // The server returns only the 2 open invoices and the previous list is
    // replaced (the count only reaches "2 of 2" once the query resolves).
    await waitFor(() => expect(screen.getByText(/Showing 1–2 of 2/)).toBeInTheDocument());
    expect(queryInvoicesMock).toHaveBeenCalledTimes(2);

    expect(screen.getByText("Acme Components")).toBeInTheDocument();
    expect(screen.queryByText("Blue Harbor Logistics")).not.toBeInTheDocument();
  });

  it("does NOT re-query when only the client-side search text changes", async () => {
    const user = userEvent.setup();
    const result = renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(queryInvoicesMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Open" }));
    navigate(result, _qs);
    await waitFor(() => expect(queryInvoicesMock).toHaveBeenCalledTimes(2));

    // Changing q (search) stays client-side — the server is not queried again.
    navigate(result, "status=open&q=north");
    await waitFor(() => expect(screen.getByText("Northwind Textiles")).toBeInTheDocument());
    expect(queryInvoicesMock).toHaveBeenCalledTimes(2);
  });

  // ── URL updates on discrete filter changes ────────────────────────────────

  it("calls router.push with status=funded when Funded tab is clicked", async () => {
    const user = userEvent.setup();
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Funded" }));

    expect(pushLog.some((url) => url.includes("status=funded"))).toBe(true);
  });

  it("calls router.push with sort=yield_desc when sort select changes", async () => {
    const user = userEvent.setup();
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText("Sort invoices"), "yield_desc");

    expect(pushLog.some((url) => url.includes("sort=yield_desc"))).toBe(true);
  });

  // ── Search uses router.replace with debounce ──────────────────────────────

  it("uses router.replace (not push) for search input after 250 ms debounce", async () => {
    // Use real timers throughout. Type into the search box directly via DOM
    // APIs (avoids userEvent timer complications) and wait >250ms.
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());

    const input = screen.getByRole("searchbox");
    // Simulate React controlled-input change by calling the setter + dispatching
    // a synthetic event — waitFor(+timeout) checks the result asynchronously.
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    nativeInputValueSetter.call(input, "north");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));

    // Debounce not yet fired
    expect(replaceLog.some((u) => u.includes("q=north"))).toBe(false);

    // Wait past the 250ms debounce (real timers)
    await new Promise((r) => setTimeout(r, 400));

    expect(replaceLog.some((u) => u.includes("q=north"))).toBe(true);
    expect(pushLog.some((u) => u.includes("q=north"))).toBe(false);
  });

  // ── Loading a URL with params renders the correct filtered view ───────────

  it("shows only funded invoices when URL has status=funded", async () => {
    renderMarketplace("status=funded");
    await waitFor(() => expect(screen.getByText("Blue Harbor Logistics")).toBeInTheDocument());
    expect(screen.queryByText("Acme Components")).not.toBeInTheDocument();
    expect(screen.queryByText("Northwind Textiles")).not.toBeInTheDocument();
  });

  it("filters by search query q=north from URL", async () => {
    renderMarketplace("q=north");
    // INV_0002 sme=Northwind, INV_0005 debtor=North Star Exports
    await waitFor(() => expect(screen.getByText("Northwind Textiles")).toBeInTheDocument());
    expect(screen.getByText("Delta Freight")).toBeInTheDocument();
    expect(screen.queryByText("Acme Components")).not.toBeInTheDocument();
    expect(screen.queryByText("Blue Harbor Logistics")).not.toBeInTheDocument();
  });

  it("shows cancelled invoices when URL has status=cancelled", async () => {
    renderMarketplace("status=cancelled");
    await waitFor(() => expect(screen.getByText("Delta Freight")).toBeInTheDocument());
    expect(screen.queryByText("Acme Components")).not.toBeInTheDocument();
  });

  // ── Back navigation restores previous filter ──────────────────────────────

  it("restores the open filter when URL reverts to status=open (simulates Back)", async () => {
    const result = renderMarketplace("status=funded");
    await waitFor(() => expect(screen.getByText("Blue Harbor Logistics")).toBeInTheDocument());

    // Back button: browser restores status=open
    navigate(result, "status=open");

    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(screen.getByText("Northwind Textiles")).toBeInTheDocument();
    expect(screen.queryByText("Blue Harbor Logistics")).not.toBeInTheDocument();
  });

  // ── aria-pressed on status tabs ───────────────────────────────────────────

  it("sets aria-pressed=true only on the active status tab", async () => {
    renderMarketplace("status=funded");
    await waitFor(() => expect(screen.getByText("Blue Harbor Logistics")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: "Funded" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Open" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
  });

  // ── Result count with aria-live ───────────────────────────────────────────

  it("result count element has aria-live=polite", async () => {
    renderMarketplace();
    await waitFor(() => expect(screen.getByText(/Showing/)).toBeInTheDocument());
    expect(screen.getByText(/Showing/)).toHaveAttribute("aria-live", "polite");
  });

  it("result count reflects active status filter", async () => {
    renderMarketplace("status=open");
    await waitFor(() => expect(screen.getByText(/Showing 1–2 of 2/)).toBeInTheDocument());
  });

  // ── Clear filters button ──────────────────────────────────────────────────

  it("shows Clear filters button when a non-default filter is active", async () => {
    renderMarketplace("status=open");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument(),
    );
  });

  it("does not show Clear filters when no filter is active", async () => {
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("persists a selected table view in the URL and localStorage", async () => {
    const user = userEvent.setup();
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "Table" }));

    expect(pushLog.some((url) => url.includes("view=table"))).toBe(true);
    expect(window.localStorage.getItem("liquifact-marketplace-view")).toBe("table");
  });

  it("restores a remembered table view when the URL has no view parameter", async () => {
    window.localStorage.setItem("liquifact-marketplace-view", "table");
    renderMarketplace();

    await waitFor(() => expect(replaceLog.some((url) => url.includes("view=table"))).toBe(true));
    expect(screen.getByRole("button", { name: "Table" })).toHaveAttribute("aria-pressed", "true");
  });

  it("uses an explicit cards URL view instead of a remembered table view", async () => {
    window.localStorage.setItem("liquifact-marketplace-view", "table");
    renderMarketplace("view=cards");

    await waitFor(() =>
      expect(window.localStorage.getItem("liquifact-marketplace-view")).toBe("cards"),
    );
    expect(screen.getByRole("button", { name: "Cards" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Clear filters button calls router.push to /marketplace (no query string)", async () => {
    const user = userEvent.setup();
    renderMarketplace("status=open");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(pushLog.some((url) => url === "/marketplace")).toBe(true);
  });

  // ── Empty state ───────────────────────────────────────────────────────────

  it("shows filter-specific empty state when no invoices match", async () => {
    renderMarketplace("q=zzznomatch");
    // The text appears in both the aria-live count and the h3; target the heading.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "No invoices match these filters" })).toBeInTheDocument(),
    );
  });

  // ── Offline notice ────────────────────────────────────────────────────────

  it("shows offline notice when the API reports offline=true", async () => {
    queryInvoicesMock.mockResolvedValueOnce({ data: MOCK_INVOICES, nextCursor: null, offline: true });
    renderMarketplace();
    await waitFor(() => expect(screen.getByText(/API is unreachable/)).toBeInTheDocument());
  });

  // ── Server cursor pagination (Load more) ──────────────────────────────────

  function bigList(n = 10) {
    return Array.from({ length: n }, (_, i) => ({
      id: `INV_${String(i + 1).padStart(4, "0")}`,
      sme: `SME ${i}`,
      debtor: `Debtor ${i}`,
      amount: 1000,
      currency: "USDC",
      fundedAmount: 0,
      yieldBps: 500,
      dueDate: "2027-01-01",
      status: "open",
      onChain: false,
    }));
  }

  describe("with 10 invoices (server cursor paging)", () => {
    beforeEach(() => {
      // Server emulator that honours the cursor/limit contract over 10 invoices.
      queryInvoicesMock.mockImplementation(serverQuery(bigList(10)));
    });

    it("shows a Load more control when the API returns a next cursor", async () => {
      renderMarketplace();
      const btn = await screen.findByRole("button", { name: "Load more" }, { timeout: 5000 });
      expect(btn).toBeInTheDocument();
      // Only the first page (9) is rendered, and the count flags more available.
      expect(screen.getByText(/Showing 9 invoices — more available/)).toBeInTheDocument();
      expect(screen.queryByText("SME 9")).not.toBeInTheDocument();
    });

    it("Load more requests the next page with the previous cursor and appends it", async () => {
      const user = userEvent.setup();
      renderMarketplace();
      const btn = await screen.findByRole("button", { name: "Load more" }, { timeout: 5000 });

      await user.click(btn);

      await waitFor(() => expect(queryInvoicesMock).toHaveBeenCalledTimes(2));
      // The second request carries the cursor from the first response.
      expect(queryInvoicesMock).toHaveBeenLastCalledWith(expect.anything(), {
        cursor: "9",
        limit: DEFAULTS.pageSize,
      });

      // The second page is appended and, with no further cursor, the control goes away.
      await waitFor(() => expect(screen.getByText("SME 9")).toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
    });

    it("changing a filter resets the cursor back to the first page", async () => {
      const user = userEvent.setup();
      const result = renderMarketplace();
      const btn = await screen.findByRole("button", { name: "Load more" }, { timeout: 5000 });
      await user.click(btn);
      await waitFor(() => expect(queryInvoicesMock).toHaveBeenCalledTimes(2));

      // Change the sort → a fresh first-page request (no cursor) replaces the list.
      await user.selectOptions(screen.getByLabelText("Sort invoices"), "yield_desc");
      navigate(result, _qs);

      await waitFor(() => expect(queryInvoicesMock).toHaveBeenCalledTimes(3));
      const [, opts] = queryInvoicesMock.mock.calls.at(-1);
      expect(opts.cursor).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Saved searches (#1526)
// ---------------------------------------------------------------------------

describe("Marketplace saved searches", () => {
  const PRESETS_KEY = "liquifact-saved-searches";

  beforeEach(() => {
    window.localStorage.removeItem(PRESETS_KEY);
  });

  async function openPresets(user, loadedText = "Acme Components") {
    await waitFor(() => expect(screen.getByText(loadedText)).toBeInTheDocument());
    const trigger = screen.getByRole("button", { name: /saved searches/i });
    await user.click(trigger);
    return { trigger, dialog: screen.getByRole("dialog", { name: "Saved searches" }) };
  }

  it("saves the current filters and applies them later via the URL", async () => {
    const user = userEvent.setup();
    const result = renderMarketplace("status=open&currency=USDC&sort=yield_desc&page=2&view=table");

    const { trigger, dialog } = await openPresets(user, "Northwind Textiles");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const nameInput = within(dialog).getByLabelText("Save current filters as");
    expect(nameInput).toHaveFocus();

    await user.type(nameInput, "  Open USDC  ");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("status")).toHaveTextContent("Saved “Open USDC”.");

    // Persisted canonical filters only: no page, no view.
    const stored = JSON.parse(window.localStorage.getItem(PRESETS_KEY));
    expect(stored.version).toBe(2);
    expect(stored.items).toHaveLength(1);
    expect(stored.items[0]).toMatchObject({ name: "Open USDC", query: "status=open&currency=USDC&sort=yield_desc" });

    // Move elsewhere (the popover stays open across the URL change), then apply
    // the preset. The remembered table view is restored into the URL, so it is
    // the viewer's current view and is preserved when the preset is applied.
    navigate(result, "status=funded");
    pushLog.length = 0;
    await user.click(screen.getByRole("button", { name: "Apply saved search Open USDC" }));

    expect(pushLog).toEqual(["/marketplace?status=open&currency=USDC&sort=yield_desc&view=table"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /saved searches/i })).toHaveFocus();
  });

  it("keeps the viewer's table view when applying a preset", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      PRESETS_KEY,
      JSON.stringify({ version: 1, items: [{ id: "p1", name: "Funded", query: "status=funded", createdAt: 1 }] }),
    );
    renderMarketplace("view=table");
    await openPresets(user, "Acme Components");
    await user.click(screen.getByRole("button", { name: "Apply saved search Funded" }));
    expect(pushLog.at(-1)).toBe("/marketplace?status=funded&view=table");
  });

  it("restores presets after a reload and deletes them", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      PRESETS_KEY,
      JSON.stringify({
        version: 1,
        items: [
          { id: "p1", name: "High yield", query: "minYield=900", createdAt: 1 },
          { id: "p2", name: "XLM", query: "currency=XLM", createdAt: 2 },
        ],
      }),
    );
    renderMarketplace();
    const { trigger, dialog } = await openPresets(user);
    expect(trigger).toHaveTextContent("2");
    expect(within(dialog).getByText("2 of 10 saved")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Delete saved search High yield" }));
    expect(within(dialog).queryByRole("button", { name: "Apply saved search High yield" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("status")).toHaveTextContent("Deleted “High yield”.");
    expect(JSON.parse(window.localStorage.getItem(PRESETS_KEY)).items.map((i) => i.id)).toEqual(["p2"]);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Apply saved search XLM" })).toHaveFocus());
  });

  it("persists and restores the new-listing alert toggle", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify({
      version: 1,
      items: [{ id: "p1", name: "Open", query: "status=open", createdAt: 1 }],
    }));
    const { unmount } = renderMarketplace();
    const { dialog } = await openPresets(user);
    const toggle = within(dialog).getByRole("checkbox", { name: "Alert me when new listings match Open" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    expect(JSON.parse(window.localStorage.getItem(PRESETS_KEY))).toMatchObject({
      version: 2,
      items: [{ id: "p1", alerts: true }],
    });

    unmount();
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /saved searches/i }));
    expect(screen.getByRole("checkbox", { name: "Alert me when new listings match Open" })).toBeChecked();
  });

  it("rejects duplicate names and enforces the 10 preset cap", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `Preset ${i}`, query: "", createdAt: i }));
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify({ version: 1, items }));
    renderMarketplace("status=open");
    const { dialog } = await openPresets(user);
    const input = within(dialog).getByLabelText("Save current filters as");

    await user.type(input, "preset 3{Enter}");
    expect(within(dialog).getByRole("status")).toHaveTextContent("A saved search with that name already exists.");
    expect(input).toHaveAttribute("aria-invalid", "true");

    await user.clear(input);
    await user.type(input, "Eleventh{Enter}");
    expect(within(dialog).getByRole("status")).toHaveTextContent("You can keep up to 10 saved searches.");
    expect(JSON.parse(window.localStorage.getItem(PRESETS_KEY)).items).toHaveLength(10);
  });

  it("ignores corrupt storage", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(PRESETS_KEY, "{not json");
    renderMarketplace();
    const { dialog } = await openPresets(user);
    expect(within(dialog).getByText("No saved searches yet.")).toBeInTheDocument();
  });

  it("is keyboard operable: Enter opens, Escape closes and restores focus", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      PRESETS_KEY,
      JSON.stringify({ version: 1, items: [{ id: "p1", name: "Open", query: "status=open", createdAt: 1 }] }),
    );
    renderMarketplace();
    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    const trigger = screen.getByRole("button", { name: /saved searches/i });
    trigger.focus();

    await user.keyboard("{Enter}");
    const dialog = screen.getByRole("dialog", { name: "Saved searches" });
    expect(trigger).toHaveAttribute("aria-controls", dialog.id);
    expect(within(dialog).getByLabelText("Save current filters as")).toHaveFocus();

    // Tab through: Save button, then the preset's apply button; Enter applies it.
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Save" })).toHaveFocus();
    await user.tab();
    expect(within(dialog).getByRole("button", { name: "Apply saved search Open" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.keyboard(" ");
    await user.tab();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(pushLog.at(-1)).toBe("/marketplace?status=open");
    expect(trigger).toHaveFocus();
  });
});

// ---------------------------------------------------------------------------
// Wallet context integration (non-Freighter adapter)
// ---------------------------------------------------------------------------

describe("Marketplace wallet context", () => {
  const TEST_PUBKEY = "GDQP2KPQGKIHYJGXNUIYOMHARUARCA7DJT5FO2FFOOKY3B2WSQHG4W37";

  it("does not show unfunded notice when a non-Freighter wallet is on the wrong network", async () => {
    getAccountStateMock.mockResolvedValue({ exists: false, xlmBalance: 0, trustlines: [] });
    const fakeAdapter = createWalletAdapter({
      id: "albedo",
      name: "Albedo",
      isAvailable: async () => true,
      connect: async () => TEST_PUBKEY,
      getAddress: async () => TEST_PUBKEY,
      getNetwork: async () => "mainnet",
      signTransaction: async () => ({ signedTxXdr: "" }),
    });

    render(
      <WalletProvider adapters={[fakeAdapter]} renderPicker={false}>
        <Suspense fallback={<div>Loading…</div>}>
          <Marketplace />
        </Suspense>
      </WalletProvider>,
    );

    await waitFor(() => expect(screen.getByText("Acme Components")).toBeInTheDocument());
    expect(getAccountStateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: /get started/i })).not.toBeInTheDocument();
  });

  it("shows unfunded notice when a non-Freighter wallet is on the configured network with an unfunded account", async () => {
    getAccountStateMock.mockResolvedValue({ exists: false, xlmBalance: 0, trustlines: [] });
    const fakeAdapter = createWalletAdapter({
      id: "albedo",
      name: "Albedo",
      isAvailable: async () => true,
      connect: async () => TEST_PUBKEY,
      getAddress: async () => TEST_PUBKEY,
      getNetwork: async () => "testnet",
      signTransaction: async () => ({ signedTxXdr: "" }),
    });

    render(
      <WalletProvider adapters={[fakeAdapter]} renderPicker={false}>
        <Suspense fallback={<div>Loading…</div>}>
          <Marketplace />
        </Suspense>
      </WalletProvider>,
    );

    await waitFor(() =>
      expect(getAccountStateMock).toHaveBeenCalledWith(TEST_PUBKEY, "testnet"),
    );
    expect(
      await screen.findByText(/doesn't exist on the ledger yet/i),
    ).toBeInTheDocument();
  });
});

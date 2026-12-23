/**
 * tests-ui/CompareTable.test.jsx
 *
 * Component tests for app/marketplace/compare/CompareTable.jsx (#1642).
 * Tooling: Vitest + @testing-library/react + jsdom.
 *
 * Coverage:
 *   - English render: row labels, plural day counts, best-value badges, remove aria-label.
 *   - Spanish render: translated labels, plural day counts, remove aria-label, localized numbers/dates.
 *   - The three copy-link status branches (success, fallback, failure) and their announcements.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { Suspense } from "react";

let _qs = "";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

const replaceLog = [];

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(_qs),
  useRouter: () => ({
    push: () => {},
    replace: (url) => {
      replaceLog.push(url);
      _qs = url.includes("?") ? url.split("?")[1] : "";
    },
  }),
}));

const MOCK_INVOICES = [
  { id: "INV_TODAY", sme: "Alpha Logistics", debtor: "Global Retail", amount: 25000, currency: "USDC", fundedAmount: 5000, yieldBps: 850, dueDate: "2026-12-01", status: "open", onChain: false },
  { id: "INV_SOON", sme: "Beta Foods", debtor: "Metro Mart", amount: 15000, currency: "USDC", fundedAmount: 0, yieldBps: 650, dueDate: "2026-12-03", status: "open", onChain: true, smeAddress: "GBETA" },
  { id: "INV_LATE", sme: "Gamma Textiles", debtor: "Nordic Apparel", amount: 10000, currency: "USDC", fundedAmount: 10000, yieldBps: 720, dueDate: "2026-11-28", status: "funded", onChain: true, smeAddress: "GGAMMA" },
  { id: "INV_ONE_DAY", sme: "Delta Freight", debtor: "North Star", amount: 9000, currency: "USDC", fundedAmount: 900, yieldBps: 900, dueDate: "2026-12-02", status: "open", onChain: false },
  { id: "INV_EUR", sme: "Epsilon Goods", debtor: "South Port", amount: 12000, currency: "EURC", fundedAmount: 0, yieldBps: 700, dueDate: "2026-12-10", status: "open", onChain: false },
];

const listInvoicesMock = vi.fn(() =>
  Promise.resolve({ data: MOCK_INVOICES, offline: false }),
);

vi.mock("@/lib/api", () => ({
  listInvoices: (...args) => listInvoicesMock(...args),
}));

// Import after mocks are registered
const { default: CompareTable } = await import("../app/marketplace/compare/CompareTable.jsx");
const { I18nProvider } = await import("../lib/i18n/I18nProvider.jsx");
const { getDictionary } = await import("../lib/i18n/index.js");

const NOW = Date.parse("2026-12-01T12:00:00Z");

function expectedDate(iso, locale) {
  return new Date(iso).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function renderCompare(qs, locale = "en") {
  _qs = qs;
  return render(
    <Suspense fallback={<div>Loading…</div>}>
      <I18nProvider locale={locale} dict={getDictionary(locale)}>
        <CompareTable />
      </I18nProvider>
    </Suspense>,
  );
}

function setClipboard(value) {
  Object.defineProperty(navigator, "clipboard", {
    value,
    configurable: true,
    writable: true,
  });
}

async function settleRows() {
  await waitFor(() => expect(screen.getByRole("table")).toBeTruthy());
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  _qs = "";
  replaceLog.length = 0;
  listInvoicesMock.mockClear();
  listInvoicesMock.mockResolvedValue({ data: MOCK_INVOICES, offline: false });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setClipboard(undefined);
});

describe("CompareTable localization (#1642)", () => {
  it("renders the English comparison table with translated row labels and plural day counts", async () => {
    renderCompare("ids=INV_TODAY,INV_SOON,INV_LATE");
    await settleRows();

    expect(screen.getByRole("heading", { name: "Compare Invoices" })).toBeTruthy();
    expect(screen.getByText("← Back to marketplace")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /Metric/ })).toBeTruthy();
    for (const label of ["Status", "Face value", "Yield", "Days to due", "Remaining capacity", "Funded", "Risk band", "Backing"]) {
      expect(screen.getByRole("rowheader", { name: label })).toBeTruthy();
    }

    // Plural-aware relative days: today, plural future days, overdue plural.
    expect(screen.getByText("Due today")).toBeTruthy();
    expect(screen.getByText("2 days")).toBeTruthy();
    expect(screen.getByText("Overdue (3 days)")).toBeTruthy();

    // Best-value badges and the remove affordance.
    expect(screen.getAllByText("Best").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Remove INV_TODAY from comparison" })).toBeTruthy();

    // Locale-formatted amount and date.
    expect(screen.getByText("25,000 USDC")).toBeTruthy();
    expect(screen.getByText(expectedDate("2026-12-01", "en"))).toBeTruthy();
  });

  it("ignores unknown ids with a plural-aware notice", async () => {
    renderCompare("ids=INV_TODAY,INV_MISSING,INV_MISSING2");
    await settleRows();
    expect(
      screen.getByText("Unknown invoice IDs ignored: INV_MISSING, INV_MISSING2"),
    ).toBeTruthy();
  });

  it("uses the singular unknown-id notice for a single unknown id", async () => {
    renderCompare("ids=INV_TODAY,INV_MISSING");
    await settleRows();
    expect(screen.getByText("Unknown invoice ID ignored: INV_MISSING")).toBeTruthy();
  });

  it("uses the singular day form for a one-day tenor", async () => {
    renderCompare("ids=INV_ONE_DAY");
    await settleRows();
    expect(screen.getByText("1 day")).toBeTruthy();
    expect(
      screen.getByText("Side-by-side comparison of 1 selected invoice"),
    ).toBeTruthy();
  });

  it("renders the empty state in English when no ids are selected", async () => {
    renderCompare("");
    await waitFor(() =>
      expect(screen.getByText("No invoices selected to compare")).toBeTruthy(),
    );
    expect(
      screen.getByText("Select up to 3 invoices in the marketplace to compare them side by side."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Browse marketplace" })).toBeTruthy();
  });

  it("renders the mixed-currency notice without best-value highlights", async () => {
    renderCompare("ids=INV_TODAY,INV_EUR");
    await settleRows();
    expect(
      screen.getByText(/Selected invoices use different currencies \(USDC, EURC\)\./),
    ).toBeTruthy();
    expect(screen.queryByText("Best")).toBeNull();
  });

  it("renders the Spanish comparison table with localized labels, plurals, numbers and dates", async () => {
    renderCompare("ids=INV_TODAY,INV_SOON,INV_LATE", "es");
    await settleRows();

    expect(screen.getByRole("heading", { name: "Comparar facturas" })).toBeTruthy();
    expect(screen.getByText("← Volver al mercado")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /Métrica/ })).toBeTruthy();
    for (const label of ["Estado", "Valor nominal", "Rendimiento", "Días hasta el vencimiento", "Capacidad restante", "Financiado", "Banda de riesgo", "Respaldo"]) {
      expect(screen.getByRole("rowheader", { name: label })).toBeTruthy();
    }

    expect(screen.getByText("Vence hoy")).toBeTruthy();
    expect(screen.getByText("2 días")).toBeTruthy();
    expect(screen.getByText("Vencida (hace 3 días)")).toBeTruthy();

    expect(screen.getAllByText("Mejor").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Quitar INV_TODAY de la comparación" })).toBeTruthy();
    expect(screen.getByText("Fuera de cadena")).toBeTruthy();

    // Spanish number grouping and date rendering.
    expect(screen.getByText("25.000 USDC")).toBeTruthy();
    expect(screen.getByText(expectedDate("2026-12-01", "es"))).toBeTruthy();
  });

  it("uses the Spanish singular day form for a one-day tenor", async () => {
    renderCompare("ids=INV_ONE_DAY", "es");
    await settleRows();
    expect(screen.getByText("1 día")).toBeTruthy();
    expect(
      screen.getByText("Comparación en paralelo de 1 factura seleccionada"),
    ).toBeTruthy();
  });

  it("announces the translated copy-success message", async () => {
    const user = userEvent.setup();
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    renderCompare("ids=INV_TODAY");
    await settleRows();

    await user.click(screen.getByRole("button", { name: "Copy share link" }));
    expect(await screen.findByText("Comparison link copied to clipboard.")).toBeTruthy();
    expect(screen.getByLabelText("Copy link status")).toBeTruthy();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(window.location.href);
  });

  it("announces the translated fallback message when the clipboard is unavailable", async () => {
    const user = userEvent.setup();
    setClipboard(undefined);
    renderCompare("ids=INV_TODAY");
    await settleRows();

    await user.click(screen.getByRole("button", { name: "Copy share link" }));
    expect(
      await screen.findByText("Copy the URL from your browser address bar to share."),
    ).toBeTruthy();
  });

  it("announces the translated failure message when the clipboard write rejects", async () => {
    const user = userEvent.setup();
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    renderCompare("ids=INV_TODAY");
    await settleRows();

    await user.click(screen.getByRole("button", { name: "Copy share link" }));
    expect(
      await screen.findByText("Could not copy link. Copy the URL from your address bar."),
    ).toBeTruthy();
  });

  it("announces the translated Spanish copy messages", async () => {
    const user = userEvent.setup();
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    renderCompare("ids=INV_TODAY", "es");
    await settleRows();

    await user.click(screen.getByRole("button", { name: "Copiar enlace para compartir" }));
    expect(
      await screen.findByText("Se copió el enlace de comparación al portapapeles."),
    ).toBeTruthy();
    expect(screen.getByLabelText("Estado de la copia del enlace")).toBeTruthy();
  });
});

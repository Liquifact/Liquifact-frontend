/**
 * tests-ui/YieldCalculator.test.jsx
 *
 * Component tests for components/invest/YieldCalculator.jsx.
 * Tooling: Vitest + @testing-library/react + jsdom.
 *
 * Rendering is wrapped in I18nProvider (locale + dict) to exercise the
 * translated labels and locale-aware number/percent formatting.
 */

import { afterEach, describe, it, expect } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import YieldCalculator from "../components/invest/YieldCalculator";
import { I18nProvider } from "../lib/i18n/I18nProvider";
import { getDictionary } from "../lib/i18n/index.js";

afterEach(cleanup);

// 2026-12-20; the due date below is therefore 28 days out.
const NOW_MS = Date.UTC(2026, 11, 20);
const BASE = {
  amount: "1000",
  yieldBps: 800,
  dueDate: "2027-01-17",
  currency: "USDC",
  nowMs: NOW_MS,
};

function renderWithLocale(locale, props) {
  return render(
    <I18nProvider locale={locale} dict={getDictionary(locale)}>
      <YieldCalculator {...props} />
    </I18nProvider>,
  );
}

describe("YieldCalculator", () => {
  it("renders the calculator headings and the projection for the default amount", () => {
    renderWithLocale("en", BASE);

    expect(screen.getByRole("heading", { name: "Yield calculator" })).toBeInTheDocument();
    expect(screen.getByLabelText("Investment amount (USDC)")).toHaveValue("1000");
    expect(screen.getByText("Yield 8.00% at maturity.")).toBeInTheDocument();
    expect(screen.getByText("Projected payout")).toBeInTheDocument();
    expect(screen.getByText("Profit")).toBeInTheDocument();
    expect(screen.getByText("1,080 USDC")).toBeInTheDocument();
    expect(screen.getByText("80 USDC")).toBeInTheDocument();
  });

  it("updates the projected payout and profit when the amount changes", () => {
    renderWithLocale("en", BASE);

    fireEvent.change(screen.getByLabelText("Investment amount (USDC)"), {
      target: { value: "2000" },
    });

    expect(screen.getByText("2,160 USDC")).toBeInTheDocument();
    expect(screen.getByText("160 USDC")).toBeInTheDocument();
    expect(screen.queryByText("1,080 USDC")).not.toBeInTheDocument();
  });

  it("renders translated headings and locale-formatted amounts in Spanish", () => {
    renderWithLocale("es", { ...BASE, amount: "18000" });

    expect(screen.getByRole("heading", { name: "Calculadora de rendimiento" })).toBeInTheDocument();
    expect(screen.getByText("Pago proyectado")).toBeInTheDocument();
    expect(screen.getByText("Ganancia")).toBeInTheDocument();
    expect(screen.getByText("Días hasta el vencimiento")).toBeInTheDocument();
    // Spanish formats 19,440 as 19.440.
    expect(screen.getByText("19.440 USDC")).toBeInTheDocument();
  });
});

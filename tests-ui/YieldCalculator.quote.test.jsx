import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import YieldCalculator from "@/components/invest/YieldCalculator";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getDictionary } from "@/lib/i18n/index.js";
import * as api from "@/lib/api";

const NOW_MS = Date.UTC(2026, 0, 1);
const DUE_DATE = "2026-03-15"; // 73 days after 2026-01-01

describe("YieldCalculator server quotes", () => {
  beforeEach(() => {
    cleanup();
    vi.useFakeTimers();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces rapid typing to one request and displays the server quote", async () => {
    const getQuoteSpy = vi.spyOn(api, "getQuote").mockResolvedValue({
      principal: "1000",
      coupon: "52.5",
      simpleAnnualisedBps: 2625,
      effectiveAnnualisedBps: 2910,
      daysToDue: 73,
    });

    render(
      <YieldCalculator
        invoiceId="INV-1"
        yieldBps={500}
        dueDate={DUE_DATE}
        currency="USDC"
        nowMs={NOW_MS}
      />,
    );

    const input = screen.getByLabelText(/Investment amount/i);
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.change(input, { target: { value: "100" } });
    fireEvent.change(input, { target: { value: "1000" } });

    expect(getQuoteSpy).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(getQuoteSpy).toHaveBeenCalledTimes(1);
    expect(getQuoteSpy).toHaveBeenCalledWith("INV-1", "1000", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByText(/1,052\.5 USDC/)).toBeTruthy();
    expect(screen.getByText(/^52\.5 USDC$/)).toBeTruthy();
    expect(screen.getByText(/26\.25%/)).toBeTruthy();
    expect(screen.getByText(/29\.10%/)).toBeTruthy();
    expect(screen.queryByText(/^Estimate$/i)).toBeNull();
  });

  it("aborts superseded in-flight requests when the amount changes", async () => {
    const signals = [];
    vi.spyOn(api, "getQuote").mockImplementation((_id, amount, { signal }) => {
      signals.push(signal);
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
        if (amount === "2000") {
          resolve({
            principal: "2000",
            coupon: "100",
            simpleAnnualisedBps: 2500,
            effectiveAnnualisedBps: 2762,
          });
        }
      });
    });

    render(
      <YieldCalculator
        invoiceId="INV-1"
        yieldBps={500}
        dueDate={DUE_DATE}
        currency="USDC"
        nowMs={NOW_MS}
      />,
    );

    const input = screen.getByLabelText(/Investment amount/i);
    fireEvent.change(input, { target: { value: "1000" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    fireEvent.change(input, { target: { value: "2000" } });
    expect(signals[0].aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);
    expect(screen.getByText(/2,100 USDC/)).toBeTruthy();
  });

  it("shows an inline translated error for EXCEEDS_CAPACITY", async () => {
    const err = new Error("EXCEEDS_CAPACITY");
    err.status = 422;
    err.code = "EXCEEDS_CAPACITY";
    vi.spyOn(api, "getQuote").mockRejectedValue(err);

    render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <YieldCalculator
          invoiceId="INV-1"
          amount="50000"
          yieldBps={500}
          dueDate={DUE_DATE}
          currency="USDC"
          nowMs={NOW_MS}
        />
      </I18nProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("supera la capacidad de financiación restante");
  });

  it("falls back to the local projection labelled Estimate when offline or on 5xx", async () => {
    vi.spyOn(api, "getQuote").mockRejectedValue(new TypeError("Failed to fetch"));

    render(
      <YieldCalculator
        invoiceId="INV-1"
        amount="1000"
        yieldBps={500}
        dueDate={DUE_DATE}
        currency="USDC"
        nowMs={NOW_MS}
      />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(screen.getByText(/^Estimate$/i)).toBeTruthy();
    expect(screen.getByText(/1,050 USDC/)).toBeTruthy();
    expect(screen.getByText(/25\.00%/)).toBeTruthy();
  });
});

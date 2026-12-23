import { render, screen, cleanup, act } from "@testing-library/react";
import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import EscrowRules from "@/components/escrow/EscrowRules";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import en from "@/lib/i18n/dictionaries/en.js";
import es from "@/lib/i18n/dictionaries/es.js";

const XLM = 10000000n;

const base = {
  minContributionFloor: 10n * XLM,
  maxPerInvestorCap: 400n * XLM,
  remainingCapacity: 700n * XLM,
  fundingDeadline: 1_900_000_000,
  paused: false,
  legalHold: false,
  status: 0,
  contribution: 0n,
  errors: [],
};

afterEach(cleanup);

describe("EscrowRules", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("renders min/max/remaining/deadline rows", () => {
    render(<EscrowRules constraints={base} currency="XLM" />);
    expect(screen.getByText("Min contribution")).toBeTruthy();
    expect(screen.getByText("10 XLM")).toBeTruthy();
    expect(screen.getByText("400 XLM")).toBeTruthy();
    expect(screen.getByText("700 XLM")).toBeTruthy();
    expect(screen.getByText(/Funding deadline/)).toBeTruthy();
    expect(screen.getByText(/UTC \(in /)).toBeTruthy();
    expect(screen.getByText("Open for funding")).toBeTruthy();
  });

  it("shows 'No cap' and 'No deadline' when unset", () => {
    render(<EscrowRules constraints={{ ...base, maxPerInvestorCap: null, fundingDeadline: null }} />);
    expect(screen.getByText("No cap")).toBeTruthy();
    expect(screen.getByText("No deadline")).toBeTruthy();
  });

  it("shows Paused and Legal hold flags when active", () => {
    render(<EscrowRules constraints={{ ...base, paused: true, legalHold: true }} />);
    expect(screen.getByText("Paused")).toBeTruthy();
    expect(screen.getByText("Legal hold")).toBeTruthy();
    expect(screen.queryByText("Open for funding")).toBeNull();
  });

  it("shows locale-aware pause and legal-hold timing that updates every minute", async () => {
    render(
      <I18nProvider locale="en" dict={en}>
        <EscrowRules
          constraints={{
            ...base,
            paused: true,
            legalHold: true,
            pauseRemainingSecs: 120,
            legalHoldClearableAt: Date.parse("2026-12-01T12:02:00Z") / 1000,
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("Resumes in 2 minutes")).toBeTruthy();
    expect(screen.getByText("Hold can be cleared in 2 minutes")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("Resumes in 1 minute")).toBeTruthy();
    expect(screen.getByText("Hold can be cleared in 1 minute")).toBeTruthy();
  });

  it("uses Spanish relative timing and keeps the existing flags when timing is unavailable", () => {
    const { rerender } = render(
      <I18nProvider locale="es" dict={es}>
        <EscrowRules
          constraints={{
            ...base,
            paused: true,
            legalHold: true,
            pauseRemainingSecs: 3600,
            legalHoldClearableAt: Date.parse("2026-12-01T13:00:00Z") / 1000,
          }}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("Se reanuda dentro de 1 hora")).toBeTruthy();
    expect(screen.getByText("La retención legal se puede levantar dentro de 1 hora")).toBeTruthy();

    rerender(
      <I18nProvider locale="es" dict={es}>
        <EscrowRules constraints={{ ...base, paused: true, legalHold: true }} />
      </I18nProvider>,
    );
    expect(screen.getByText("En pausa")).toBeTruthy();
    expect(screen.getByText("Retención legal")).toBeTruthy();
    expect(screen.queryByText(/Se reanuda/)).toBeNull();
    expect(screen.queryByText(/se puede levantar/)).toBeNull();
  });

  it("notes partial reads when errors are present", () => {
    render(<EscrowRules constraints={{ ...base, errors: [{ method: "x", message: "y" }] }} />);
    expect(screen.getByRole("status").textContent).toMatch(/could not be read/);
  });
});

/**
 * UI tests for fee-adjusted returns in YieldCalculator and TxReview.
 * Run with: npm run test:ui
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import YieldCalculator from "@/components/invest/YieldCalculator";
import TxReview from "@/components/invest/TxReview";

afterEach(() => {
  cleanup();
});

describe("YieldCalculator fee-adjusted payouts", () => {
  it("shows gross, performance fee, and net rows when fees load", () => {
    render(
      <YieldCalculator
        amount="1000"
        yieldBps={800}
        dueDate="2027-01-03"
        currency="USDC"
        fees={{ performanceFeeBps: 1000, protocolFeeBps: 250, schedule: null }}
        nowMs={Date.UTC(2026, 11, 22)}
      />,
    );

    expect(screen.getByTestId("calc-gross-payout")).toHaveTextContent("1,080 USDC");
    expect(screen.getByTestId("calc-performance-fee")).toHaveTextContent("-8 USDC");
    expect(screen.getByTestId("calc-net-payout")).toHaveTextContent("1,072 USDC");
    expect(screen.queryByTestId("calc-fee-error")).not.toBeInTheDocument();
  });

  it("shows gross only with an explanatory note when fee read fails", () => {
    render(
      <YieldCalculator
        amount="1000"
        yieldBps={800}
        dueDate="2027-01-03"
        currency="USDC"
        fees={null}
        feeError="RPC failed"
        nowMs={Date.UTC(2026, 11, 22)}
      />,
    );

    expect(screen.getByTestId("calc-gross-payout")).toHaveTextContent("1,080 USDC");
    expect(screen.queryByTestId("calc-performance-fee")).not.toBeInTheDocument();
    expect(screen.queryByTestId("calc-net-payout")).not.toBeInTheDocument();
    expect(screen.getByTestId("calc-fee-error")).toHaveTextContent(/gross figures only/i);
  });
});

describe("TxReview fee-adjusted payouts", () => {
  it("shows gross, performance fee, and net rows when fees load", () => {
    render(
      <TxReview
        open
        amount="1000"
        currency="USDC"
        escrow="CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P"
        fee="100"
        network="testnet"
        yieldBps={800}
        fees={{ performanceFeeBps: 1000, protocolFeeBps: 250, schedule: null }}
      />,
    );

    expect(screen.getByTestId("review-gross-payout")).toHaveTextContent("1,080 USDC");
    expect(screen.getByTestId("review-performance-fee")).toHaveTextContent("-8 USDC");
    expect(screen.getByTestId("review-net-payout")).toHaveTextContent("1,072 USDC");
    expect(screen.queryByTestId("review-fee-error")).not.toBeInTheDocument();
  });

  it("shows gross only with an explanatory note when fee read fails", () => {
    render(
      <TxReview
        open
        amount="1000"
        currency="USDC"
        escrow="CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P"
        fee="100"
        network="testnet"
        yieldBps={800}
        fees={null}
        feeError="RPC failed"
      />,
    );

    expect(screen.getByTestId("review-gross-payout")).toHaveTextContent("1,080 USDC");
    expect(screen.queryByTestId("review-performance-fee")).not.toBeInTheDocument();
    expect(screen.queryByTestId("review-net-payout")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-fee-error")).toHaveTextContent(/gross figures only/i);
  });
});

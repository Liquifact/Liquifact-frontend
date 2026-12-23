import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { axe } from "./axe.js";

const { listInvoicesMock } = vi.hoisted(() => ({ listInvoicesMock: vi.fn() }));

vi.mock("@/lib/api", () => ({
  listInvoices: (...args) => listInvoicesMock(...args),
}));

const { default: Insights } = await import("@/app/insights/Insights.jsx");

beforeEach(() => {
  listInvoicesMock.mockReset();
  listInvoicesMock.mockResolvedValue({
    offline: false,
    data: [
      { id: "one", amount: "12.0000001", currency: "USDC", yieldBps: 650, dueDate: "2027-01-15", status: "open" },
      { id: "two", amount: "3.0000002", currency: "XLM", yieldBps: 900, dueDate: "2027-02-10", status: "funded" },
    ],
  });
});

describe("Insights accessibility", () => {
  it("provides accessible chart descriptions and equivalent data tables", async () => {
    const { container } = render(<Insights />);

    await screen.findByRole("heading", { name: "Yield distribution" });
    await waitFor(() => expect(container.querySelectorAll(".insights-svg")).toHaveLength(4));

    expect(container.querySelectorAll("table.sr-only")).toHaveLength(4);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("labels fallback data as demo/offline", async () => {
    listInvoicesMock.mockResolvedValueOnce({ data: [], offline: true });
    render(<Insights />);

    expect(await screen.findByRole("status")).toHaveTextContent("Demo/offline data");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import OutboxSync from "@/components/OutboxSync";
import ToastProvider from "@/components/toast/ToastProvider";
import { createOutbox } from "@/lib/outbox";
import { createInvoice } from "@/lib/api";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import es from "@/lib/i18n/dictionaries/es.js";

vi.mock("@/lib/api", () => ({ createInvoice: vi.fn() }));

const OUTBOX_KEY = "liquifact-outbox";
const originalOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");

function renderSync() {
  return render(
    <ToastProvider>
      <OutboxSync />
    </ToastProvider>,
  );
}

function queueInvoice(id = "INV_123") {
  createOutbox(window.localStorage).enqueue({ id });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, value: true });
});

afterEach(() => {
  cleanup();
  if (originalOnLine) Object.defineProperty(Navigator.prototype, "onLine", originalOnLine);
  else delete navigator.onLine;
});

describe("OutboxSync", () => {
  it("replays queued invoices on mount and names the delivered invoice in its success toast", async () => {
    queueInvoice();
    createInvoice.mockResolvedValue({ data: { id: "INV_123" } });

    renderSync();

    expect(await screen.findByText("Queued invoice submitted")).toBeInTheDocument();
    expect(screen.getByText("Invoice INV_123 was delivered.")).toBeInTheDocument();
    expect(createInvoice).toHaveBeenCalledTimes(1);
    expect(createInvoice).toHaveBeenCalledWith(
      { id: "INV_123" },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    await waitFor(() => expect(createOutbox(window.localStorage).list()).toHaveLength(0));
  });

  it("replays a queued invoice when the browser comes online", async () => {
    Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, value: false });
    createInvoice.mockResolvedValue({ data: { id: "INV_ONLINE" } });
    renderSync();
    queueInvoice("INV_ONLINE");

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    expect(await screen.findByText("Invoice INV_ONLINE was delivered.")).toBeInTheDocument();
    expect(createInvoice).toHaveBeenCalledTimes(1);
  });

  it("announces rejected queued invoices with an error toast", async () => {
    queueInvoice("INV_REJECTED");
    createInvoice.mockRejectedValue(Object.assign(new Error("English-only API error"), { status: 422 }));

    renderSync();

    expect(await screen.findByText("Queued invoice dropped")).toBeInTheDocument();
    expect(screen.getByText("The server rejected the queued invoice.")).toBeInTheDocument();
  });

  it("uses the active locale for replay toast copy", async () => {
    queueInvoice();
    createInvoice.mockResolvedValue({ data: { id: "INV_123" } });

    render(
      <I18nProvider locale="es" dict={es}>
        <ToastProvider>
          <OutboxSync />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(await screen.findByText("Factura en cola enviada")).toBeInTheDocument();
    expect(screen.getByText("La factura INV_123 se envió correctamente.")).toBeInTheDocument();
  });

  it("does not submit twice when another replay trigger arrives during a flush", async () => {
    queueInvoice("INV_CONCURRENT");
    let finishRequest;
    createInvoice.mockImplementation(() => new Promise((resolve) => {
      finishRequest = resolve;
    }));

    renderSync();
    await waitFor(() => expect(createInvoice).toHaveBeenCalledTimes(1));

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(createInvoice).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishRequest({ data: { id: "INV_CONCURRENT" } });
    });
    expect(await screen.findByText("Invoice INV_CONCURRENT was delivered.")).toBeInTheDocument();
    expect(createInvoice).toHaveBeenCalledTimes(1);
  });
});

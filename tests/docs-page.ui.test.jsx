/**
 * Component tests for the localized /docs server page.
 * Run with: npx vitest run tests/docs-page.ui.test.jsx
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getLocaleMock } = vi.hoisted(() => ({
  getLocaleMock: vi.fn(async () => "en"),
}));

vi.mock("@/lib/i18n/server", () => ({
  getLocale: getLocaleMock,
}));

vi.mock("@/components/ContractCard", () => ({
  default: ({ contractId, network }) => (
    <div data-testid="contract-card" data-contract-id={contractId} data-network={network} />
  ),
}));

const { default: DocsPage, generateMetadata } = await import("@/app/docs/page");

const CONTRACT_METHODS = [
  "init",
  "fund",
  "withdraw",
  "settle",
  "claim_investor_payout",
  "set_legal_hold / clear_legal_hold",
  "get_escrow",
  "get_settlement_readiness",
  "get_protocol_fee_bps",
];

afterEach(() => {
  cleanup();
  getLocaleMock.mockReset();
});

describe("DocsPage i18n", () => {
  it("renders English content and preserves contract method names", async () => {
    getLocaleMock.mockResolvedValue("en");
    render(await DocsPage());

    const nav = screen.getByRole("navigation", { name: "Docs sections" });
    expect(within(nav).getByRole("link", { name: "Overview" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Smart contract" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "API reference ↗" })).toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 1, name: "LiquiFact docs" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "How to use" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Invoice lifecycle" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Run locally" })).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Submit invoice" })).toHaveAttribute("href", "/submit");
    expect(screen.getAllByRole("link", { name: "Marketplace" }).length).toBeGreaterThanOrEqual(2);

    for (const method of CONTRACT_METHODS) {
      expect(screen.getAllByText(method).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("renders Spanish content and preserves contract method names", async () => {
    getLocaleMock.mockResolvedValue("es");
    render(await DocsPage());

    const nav = screen.getByRole("navigation", { name: "Secciones de documentación" });
    expect(within(nav).getByRole("link", { name: "Resumen" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Contrato inteligente" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Referencia de la API ↗" })).toBeInTheDocument();

    expect(screen.getByRole("heading", { level: 1, name: "Documentación de LiquiFact" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Arquitectura" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Cómo usarlo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Ciclo de vida de la factura" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Ejecutar localmente" })).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Enviar factura" })).toHaveAttribute("href", "/submit");
    expect(screen.getAllByRole("link", { name: "Mercado" }).length).toBeGreaterThanOrEqual(2);

    // No English headings leak through.
    expect(screen.queryByRole("heading", { name: "LiquiFact docs" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Invoice lifecycle" })).toBeNull();

    // Contract method names stay untranslated.
    for (const method of CONTRACT_METHODS) {
      expect(screen.getAllByText(method).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("localizes metadata title and description for en and es", async () => {
    getLocaleMock.mockResolvedValue("en");
    const enMeta = await generateMetadata();
    expect(enMeta.title).toBe("Docs");
    expect(enMeta.description).toBe("LiquiFact product overview, architecture and usage guide.");

    getLocaleMock.mockResolvedValue("es");
    const esMeta = await generateMetadata();
    expect(esMeta.title).toBe("Documentación");
    expect(esMeta.description).toBe("Resumen del producto, arquitectura y guía de uso de LiquiFact.");
  });
});

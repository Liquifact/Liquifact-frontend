import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import RiskBadge from "../components/RiskBadge";
import { I18nProvider } from "../lib/i18n/I18nProvider.jsx";
import { getDictionary } from "../lib/i18n/index.js";

describe("RiskBadge component", () => {
  it("renders text and accessible name for Elevated risk", () => {
    const factors = [
      { id: "due_date", label: "Time to due date", points: 35, detail: "Due in 6 days with 20% funded" },
      { id: "on_chain", label: "On-chain backing", points: 10, detail: "Off-chain listing" },
    ];

    render(<RiskBadge band="Elevated" score={65} factors={factors} />);

    const badge = screen.getByRole("status", { name: "Risk: Elevated" });
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("Elevated");
    expect(badge.textContent).toContain("65");
    expect(badge.className).toContain("badge-risk-elevated");
    expect(badge.getAttribute("title")).toContain("Why?");
    expect(badge.getAttribute("title")).toContain("Time to due date");
  });

  it("renders distinct icons for each risk band", () => {
    const bands = ["Low", "Moderate", "Elevated", "High"];

    for (const band of bands) {
      const { container, unmount } = render(<RiskBadge band={band} score={20} />);
      const badge = screen.getByRole("status", { name: `Risk: ${band}` });
      expect(badge).not.toBeNull();
      const svg = container.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("aria-hidden")).toBe("true");
      unmount();
    }
  });

  it("returns null when band is not provided", () => {
    const { container } = render(<RiskBadge band={null} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders Spanish band, aria-label, and factor tooltip under es locale", () => {
    const factors = [
      {
        id: "due_date",
        label: "Time to due date",
        points: 35,
        detail: "Due in 6 days with only 20% funded",
        detailKey: "due_date_near_underfunded",
        detailVars: { count: 6, pct: 20 },
      },
      {
        id: "on_chain",
        label: "On-chain backing",
        points: 10,
        detail: "Off-chain listing without verified on-chain SME wallet",
        detailKey: "on_chain_none",
      },
    ];

    render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <RiskBadge band="Elevated" score={65} factors={factors} />
      </I18nProvider>,
    );

    const badge = screen.getByRole("status", { name: "Riesgo: Elevado" });
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("Elevado");
    expect(badge.textContent).toContain("65");
    expect(badge.className).toContain("badge-risk-elevated");
    expect(badge.getAttribute("title")).toContain("¿Por qué?");
    expect(badge.getAttribute("title")).toContain("Tiempo hasta el vencimiento");
    expect(badge.getAttribute("title")).toContain("Vence en 6 días con solo un 20% financiado");
  });

  it("renders all risk bands in Spanish under es locale", () => {
    const expected = [
      ["Low", "Bajo"],
      ["Moderate", "Moderado"],
      ["Elevated", "Elevado"],
      ["High", "Alto"],
    ];

    for (const [band, esLabel] of expected) {
      const { unmount } = render(
        <I18nProvider locale="es" dict={getDictionary("es")}>
          <RiskBadge band={band} score={20} />
        </I18nProvider>,
      );
      const badge = screen.getByRole("status", { name: `Riesgo: ${esLabel}` });
      expect(badge.textContent).toContain(esLabel);
      expect(badge.getAttribute("title")).toContain(`Riesgo evaluado como ${esLabel}`);
      unmount();
    }
  });
});

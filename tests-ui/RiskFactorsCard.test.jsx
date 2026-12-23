import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import RiskFactorsCard from "../components/RiskFactorsCard";
import { I18nProvider } from "../lib/i18n/I18nProvider.jsx";
import { getDictionary } from "../lib/i18n/index.js";

describe("RiskFactorsCard component", () => {
  it("renders risk factors table, points, and methodology note", () => {
    const risk = {
      score: 65,
      band: "Elevated",
      factors: [
        { id: "due_date", label: "Time to due date", points: 35, detail: "Due in 6 days with 20% funded" },
        { id: "on_chain", label: "On-chain backing", points: -15, detail: "Smart contract verified" },
        { id: "yield_outlier", label: "Yield outlier", points: 25, detail: "Yield exceeds 2x market median" },
      ],
    };

    render(<RiskFactorsCard risk={risk} />);

    // Heading and score
    expect(screen.getByRole("heading", { name: "Risk factors" })).not.toBeNull();
    expect(screen.getByText(/Deterministic score:/)).not.toBeNull();
    expect(screen.getAllByText("65").length).toBeGreaterThanOrEqual(1);

    // Risk badge with accessible name
    expect(screen.getByRole("status", { name: "Risk: Elevated" })).not.toBeNull();

    // Table of factors
    expect(screen.getByRole("table", { name: "Risk factor breakdown" })).not.toBeNull();
    expect(screen.getByText("Time to due date")).not.toBeNull();
    expect(screen.getByText("+35 pts")).not.toBeNull();
    expect(screen.getByText("Due in 6 days with 20% funded")).not.toBeNull();

    expect(screen.getByText("On-chain backing")).not.toBeNull();
    expect(screen.getByText("-15 pts")).not.toBeNull();
    expect(screen.getByText("Smart contract verified")).not.toBeNull();

    expect(screen.getByText("Yield outlier")).not.toBeNull();
    expect(screen.getByText("+25 pts")).not.toBeNull();

    // Methodology note
    const methodology = screen.getByText(/Indicative only, not credit advice/i);
    expect(methodology).not.toBeNull();
  });

  it("returns null when risk has no band (e.g. settled invoices)", () => {
    const { container } = render(<RiskFactorsCard risk={{ score: null, band: null, factors: [] }} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders Spanish headings, table labels, factor names, and details under es locale", () => {
    const risk = {
      score: 65,
      band: "Elevated",
      factors: [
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
          points: -15,
          detail: "Verified smart contract escrow and verified on-chain SME address",
          detailKey: "on_chain_with_sme",
        },
        {
          id: "yield_outlier",
          label: "Yield outlier",
          points: 25,
          detail: "Yield of 16.00% is more than 2x list median of 7.00%",
          detailKey: "yield_outlier_high",
          detailVars: { yield: "16.00", median: "7.00" },
        },
      ],
    };

    render(
      <I18nProvider locale="es" dict={getDictionary("es")}>
        <RiskFactorsCard risk={risk} />
      </I18nProvider>,
    );

    expect(screen.getByRole("heading", { name: "Factores de riesgo" })).not.toBeNull();
    expect(screen.getByText(/Puntuación determinista:/)).not.toBeNull();
    expect(screen.getByRole("status", { name: "Riesgo: Elevado" })).not.toBeNull();
    expect(screen.getByRole("table", { name: "Desglose de factores de riesgo" })).not.toBeNull();

    expect(screen.getByText("Impacto")).not.toBeNull();
    expect(screen.getByText("Detalles de la evaluación")).not.toBeNull();

    expect(screen.getByText("Tiempo hasta el vencimiento")).not.toBeNull();
    expect(screen.getByText("Vence en 6 días con solo un 20% financiado")).not.toBeNull();
    expect(screen.getByText("Respaldo on-chain")).not.toBeNull();
    expect(
      screen.getByText("Custodia en contrato inteligente verificada y dirección on-chain de la pyme verificada"),
    ).not.toBeNull();
    expect(screen.getByText("Rendimiento atípico")).not.toBeNull();
    expect(
      screen.getByText("El rendimiento del 16.00% supera en más de 2x la mediana del listado (7.00%)"),
    ).not.toBeNull();

    expect(screen.getByText(/Solo orientativo, no es asesoramiento crediticio/i)).not.toBeNull();
  });
});

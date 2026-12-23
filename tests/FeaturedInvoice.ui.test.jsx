import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import FeaturedInvoice from "@/components/FeaturedInvoice.jsx";
import { I18nProvider } from "@/lib/i18n/I18nProvider.jsx";
import { getDictionary } from "@/lib/i18n/index.js";

const invoice = {
  id: "INV_9001",
  sme: "Acme Components",
  amount: 25000,
  currency: "USDC",
  fundedAmount: 12000,
  yieldBps: 725,
  dueDate: "2027-01-30",
  status: "open",
};

async function renderFeatured(locale) {
  const dict = getDictionary(locale);
  const content = await FeaturedInvoice({
    dict,
    locale,
    now: Date.parse("2026-10-01T00:00:00Z"),
    loadInvoices: async () => [invoice],
  });

  return render(
    <I18nProvider locale={locale} dict={dict}>
      {content}
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("FeaturedInvoice", () => {
  it("renders the English listing labels", async () => {
    await renderFeatured("en");

    expect(screen.getByText("Featured listing")).toBeInTheDocument();
    expect(screen.getByText("Face value")).toBeInTheDocument();
    expect(screen.getByText("Investor yield")).toBeInTheDocument();
    expect(screen.getByText("Due", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Featured listing: INV_9001/ })).toBeInTheDocument();
    expect(screen.getByText(/25,000 USDC/)).toBeInTheDocument();
  });

  it("renders Spanish labels and locale-formatted values", async () => {
    await renderFeatured("es");

    expect(screen.getByText("Anuncio destacado")).toBeInTheDocument();
    expect(screen.getByText("Valor nominal")).toBeInTheDocument();
    expect(screen.getByText("Rendimiento del inversor")).toBeInTheDocument();
    expect(screen.getByText("Vencimiento", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Anuncio destacado: INV_9001/ })).toBeInTheDocument();
    expect(screen.getByText(/25[.\u00a0]000/)).toBeInTheDocument();
    expect(screen.getByText(/7,25/)).toBeInTheDocument();
    expect(screen.getByText(/ene/)).toBeInTheDocument();
  });
});

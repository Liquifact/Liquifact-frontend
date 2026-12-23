/**
 * UI tests for the rich interpolation helper.
 * Run with: npm run test:ui
 */
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { rich } from "../lib/i18n/rich.js";

describe("rich", () => {
  it("interpolates tagged segments in order", () => {
    const { container } = render(
      <p>{rich("Fund it with {link} on testnet.", { link: <a href="/faucet">test XLM</a> })}</p>,
    );

    expect(container.textContent).toBe("Fund it with test XLM on testnet.");
    const link = container.querySelector("a");
    expect(link).not.toBeNull();
    expect(link).toHaveAttribute("href", "/faucet");
    expect(link).toHaveTextContent("test XLM");
  });

  it("leaves missing tags intact while replacing known ones", () => {
    const { container } = render(
      <p>{rich("Connect {wallet} before funding {missing}.", { wallet: <strong>Freighter</strong> })}</p>,
    );

    expect(container.textContent).toBe("Connect Freighter before funding {missing}.");
    expect(container.querySelector("strong")).toHaveTextContent("Freighter");
  });

  it("replaces every occurrence of a repeated tag", () => {
    const { container } = render(<p>{rich("{name} funded {name}", { name: <em>Acme</em> })}</p>);

    expect(container.textContent).toBe("Acme funded Acme");
    expect(container.querySelectorAll("em")).toHaveLength(2);
  });

  it("keeps tag placeholders when no nodes are supplied", () => {
    const { container } = render(<p>{rich("Debtor: {name}")}</p>);

    expect(container.textContent).toBe("Debtor: {name}");
  });

  it("returns a single string segment when there are no tokens", () => {
    expect(rich("Funding confirmed.")).toEqual(["Funding confirmed."]);
  });
});

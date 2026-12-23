import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SavedSearches from "@/app/marketplace/SavedSearches";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { getDictionary } from "@/lib/i18n";
import { MAX_SAVED_SEARCHES, saveSearch } from "@/lib/savedSearches";

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key) {
      store.delete(key);
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
  };
}

let memoryStorage;

function renderSavedSearches({ currentQuery = "status=OPEN", onApply = vi.fn() } = {}) {
  const utils = render(
    <I18nProvider locale="en" dict={getDictionary("en")}>
      <div>
        <button type="button">Outside</button>
        <SavedSearches currentQuery={currentQuery} onApply={onApply} />
      </div>
    </I18nProvider>
  );
  return { ...utils, onApply };
}

beforeEach(() => {
  memoryStorage = createMemoryStorage();
  vi.stubGlobal("localStorage", memoryStorage);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SavedSearches", () => {
  it("focuses the name input on open and returns focus to the trigger on Escape", async () => {
    const user = userEvent.setup();
    renderSavedSearches();

    const trigger = screen.getByRole("button", { name: /Saved searches/i });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Saved searches" })).toBeInTheDocument();
    expect(screen.getByLabelText("Save current filters as")).toHaveFocus();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Saved searches" })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("closes the popover on an outside click", async () => {
    const user = userEvent.setup();
    renderSavedSearches();

    await user.click(screen.getByRole("button", { name: /Saved searches/i }));
    expect(screen.getByRole("dialog", { name: "Saved searches" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("dialog", { name: "Saved searches" })).toBeNull();
  });

  it("saves a named search and lists it", async () => {
    const user = userEvent.setup();
    renderSavedSearches({ currentQuery: "status=OPEN&sort=rate_desc" });

    await user.click(screen.getByRole("button", { name: /Saved searches/i }));
    await user.type(screen.getByLabelText("Save current filters as"), "High yield open");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("button", { name: "Apply saved search High yield open" })).toBeInTheDocument();
    expect(screen.getByLabelText("Save current filters as")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("Saved “High yield open”.");
    expect(screen.getByText(`1 of ${MAX_SAVED_SEARCHES} saved`)).toBeInTheDocument();
  });

  it("applies a saved search by calling onApply with the saved query", async () => {
    const user = userEvent.setup();
    saveSearch("Open invoices", "status=open", { storage: memoryStorage });
    const { onApply } = renderSavedSearches({ currentQuery: "" });

    const trigger = screen.getByRole("button", { name: /Saved searches/i });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Apply saved search Open invoices" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Open invoices",
        query: "status=open",
      })
    );
    expect(screen.queryByRole("dialog", { name: "Saved searches" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("deletes a saved search and removes it from the list", async () => {
    const user = userEvent.setup();
    saveSearch("Temp filter", "status=OPEN", { storage: memoryStorage });
    renderSavedSearches();

    await user.click(screen.getByRole("button", { name: /Saved searches/i }));
    expect(screen.getByRole("button", { name: "Apply saved search Temp filter" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete saved search Temp filter" }));

    expect(screen.queryByRole("button", { name: "Apply saved search Temp filter" })).toBeNull();
    expect(screen.getByText("No saved searches yet.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Deleted “Temp filter”.");
  });

  it("shows the limit error when saving at MAX_SAVED_SEARCHES", async () => {
    const user = userEvent.setup();
    for (let i = 1; i <= MAX_SAVED_SEARCHES; i += 1) {
      saveSearch(`Preset ${i}`, "status=OPEN", { storage: memoryStorage });
    }
    renderSavedSearches({ currentQuery: "status=OPEN" });

    await user.click(screen.getByRole("button", { name: /Saved searches/i }));
    const input = screen.getByLabelText("Save current filters as");
    await user.type(input, "One too many");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("status")).toHaveTextContent(
      `You can keep up to ${MAX_SAVED_SEARCHES} saved searches. Delete one first.`
    );
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("button", { name: "Apply saved search One too many" })).toBeNull();
  });
});

# Marketplace Usage Guide

This guide covers the Marketplace component (`app/marketplace/Marketplace.jsx`) and its supporting modules. The marketplace lets investors browse, filter, sort, compare, and export tokenized invoices.

---

## Table of Contents

- [Overview](#overview)
- [Module Map](#module-map)
- [URL Query Parameters](#url-query-parameters)
- [Sorting](#sorting)
- [Due Window Filter](#due-window-filter)
- [Saved Searches](#saved-searches)
- [View Toggle](#view-toggle)
- [Compare](#compare)
- [CSV Export](#csv-export)
- [Invoice Card and Table](#invoice-card-and-table)
- [Related Documentation](#related-documentation)

---

## Overview

The marketplace is a client-side experience driven by URL query parameters. All filter, sort, and search state is encoded in the URL by `lib/marketplaceQuery.js`, so any marketplace view can be shared, bookmarked, or restored on reload.

Key capabilities:

- **URL-synced filters** via `parseQuery`, `serializeQuery`, and `applyQuery`
- **Sorting** by multiple columns with direction
- **Due window** filtering (e.g. due within 30 days)
- **Saved searches** persisted locally with a hard limit
- **Card / table view toggle** with persisted preference
- **Compare** up to a fixed number of invoices on a dedicated route
- **CSV export** of the current result set, including risk columns

---

## Module Map

| Module | Responsibility |
| --- | --- |
| `app/marketplace/Marketplace.jsx` | Main marketplace container: reads/writes URL state, renders filters, view toggle, results, compare selection, and export action |
| `app/marketplace/SavedSearches.jsx` | UI for saving, loading, and deleting named searches |
| `app/marketplace/compare` | Compare route rendering selected invoices side by side |
| `components/InvoiceTable.jsx` | Table view of invoices (sortable columns, compare checkboxes) |
| `components/InvoiceCard.jsx` | Card view of a single invoice |
| `lib/marketplaceQuery.js` | `parseQuery`, `serializeQuery`, `applyQuery`, `DEFAULTS`, `DUE_WINDOW_OPTIONS` |
| `lib/savedSearches.js` | Saved search persistence and `MAX_SAVED_SEARCHES` |
| `lib/compare.js` | Compare selection helpers and `MAX_COMPARE` |
| `lib/csv.js` | `exportInvoicesCsv` for CSV download |

---

## URL Query Parameters

`parseQuery` reads the marketplace state from the URL search string and falls back to `DEFAULTS` for any missing or invalid value. `serializeQuery` writes the state back to the URL, omitting values that equal their default so URLs stay short. `applyQuery` applies a parsed query object to an invoice list (filtering and sorting).

Every parameter parsed by `parseQuery`:

| Parameter | Meaning | Default (`DEFAULTS`) |
| --- | --- | --- |
| `q` | Free-text search over issuer / invoice fields | `""` |
| `status` | Invoice status filter (comma-separated statuses) | `""` |
| `currency` | Currency code filter | `""` |
| `yieldMin` | Minimum yield percentage | `""` |
| `yieldMax` | Maximum yield percentage | `""` |
| `due` | Due window option (see [Due Window Filter](#due-window-filter)) | `""` |
| `sort` | Sort column (see [Sorting](#sorting)) | `""` |
| `dir` | Sort direction: `asc` or `desc` | `"desc"` |
| `view` | Result view: `card` or `table` | `"card"` |
| `page` | Result page number | `1` |

Notes:

- Unknown or malformed values are ignored and replaced by the corresponding default.
- `serializeQuery` drops parameters equal to their default, so a clean marketplace URL is simply `/marketplace`.
- Because state lives in the URL, browser back/forward navigation restores previous filter combinations.

Example:

```js
import { parseQuery, serializeQuery, applyQuery, DEFAULTS } from "@/lib/marketplaceQuery";

const query = parseQuery("?q=acme&status=Open&due=30d&sort=yield&dir=asc&view=table");
// { q: "acme", status: "Open", currency: "", yieldMin: "", yieldMax: "",
//   due: "30d", sort: "yield", dir: "asc", view: "table", page: 1 }

const results = applyQuery(invoices, query);
const url = serializeQuery({ ...DEFAULTS, q: "acme", view: "table" });
```

---

## Sorting

Sorting is controlled by the `sort` and `dir` query parameters.

Supported `sort` values:

| Value | Sorts by |
| --- | --- |
| `""` (default) | No explicit sort (source order) |
| `amount` | Invoice face value |
| `yield` | Expected yield percentage |
| `maturity` | Due / maturity date |

`dir` is either `asc` or `desc` (default `desc`). Clicking a sortable column header in `InvoiceTable` toggles the direction and updates the URL via `serializeQuery`.

---

## Due Window Filter

The `due` parameter filters invoices by how soon they are due. Valid options are defined in `DUE_WINDOW_OPTIONS` in `lib/marketplaceQuery.js` and rendered as a select in the marketplace filter bar.

| Option value | Meaning |
| --- | --- |
| `""` (default) | Any due date |
| `7d` | Due within 7 days |
| `30d` | Due within 30 days |
| `90d` | Due within 90 days |

`applyQuery` compares each invoice's `dueDate` against the current date and keeps only invoices falling inside the selected window. An empty value disables the filter.

---

## Saved Searches

`app/marketplace/SavedSearches.jsx` lets users name and store the current query string (the serialized URL parameters) for quick recall.

Behaviour:

- Saving stores the current serialized query under a user-provided name.
- Selecting a saved search navigates to the marketplace with that query string applied.
- Saved searches can be deleted individually.
- Persistence is local to the browser (localStorage); no server round-trip is required.
- The number of saved searches is capped at `MAX_SAVED_SEARCHES` (exported from `lib/savedSearches.js`). Once the limit is reached, saving another search is rejected and the UI prompts the user to delete an existing one first.

```js
import { MAX_SAVED_SEARCHES } from "@/lib/savedSearches";
```

---

## View Toggle

The marketplace can render results as cards (`InvoiceCard`) or as a table (`InvoiceTable`).

- The active view is stored in the `view` query parameter (`card` or `table`, default `card`).
- Toggling the view updates the URL via `serializeQuery`, so the preference survives reloads and is shareable.
- `InvoiceTable` is used for the table view; `InvoiceCard` is used for the card view.

---

## Compare

Users can select invoices to compare side by side.

- Selection is managed through helpers in `lib/compare.js`.
- The maximum number of invoices that can be compared at once is `MAX_COMPARE`. Attempting to select beyond the limit is blocked and the UI indicates the cap has been reached.
- Selected invoices are passed to the compare route under `app/marketplace/compare`, which renders the chosen invoices side by side for direct comparison.
- Compare selection is cleared when navigating away or when the user explicitly clears it.

```js
import { MAX_COMPARE } from "@/lib/compare";
```

---

## CSV Export

`exportInvoicesCsv` in `lib/csv.js` exports the current result set (after `applyQuery`) as a CSV download.

Columns include the core invoice fields plus risk columns:

| Column | Description |
| --- | --- |
| `id` | Invoice identifier |
| `issuer` | Issuer / company name |
| `amount` | Invoice face value |
| `currency` | ISO currency code |
| `dueDate` | Due / maturity date |
| `yield` | Expected yield percentage |
| `status` | Invoice status |
| `riskScore` | Risk score for the invoice |
| `riskBand` | Risk band / rating derived from the risk score |

```js
import { exportInvoicesCsv } from "@/lib/csv";

exportInvoicesCsv(results); // triggers a CSV download of the current results
```

---

## Invoice Card and Table

### InvoiceCard

Renders a single invoice as a card in the card view.

**File:** `components/InvoiceCard.jsx`

| Prop | Type | Required | Description |
| --- | --- | --- | --- |
| `invoice` | `Invoice` | Yes | Invoice data object |

The card displays issuer, amount, currency, due date, yield, and status, and links to the invoice detail page.

### InvoiceTable

Renders invoices in a sortable table for the table view.

**File:** `components/InvoiceTable.jsx`

- Column headers for sortable fields (`amount`, `yield`, `maturity`) update the `sort` and `dir` query parameters.
- Each row includes a compare checkbox wired to the compare selection helpers, respecting `MAX_COMPARE`.
- Rows link to the invoice detail page.

---

## Compare Table Localization

`/marketplace/compare` renders `app/marketplace/compare/CompareTable.jsx` from the model built by `lib/compare.js#buildComparison`. All user-facing strings come from the `compare.*` keys in `lib/i18n/dictionaries/en.js` and `es.js`:

- Row labels (`compare.row.*`), header/lead/empty-state copy, and the remove-button text and `aria-label`.
- Relative-day cells use plural-aware dictionary entries (`compare.days.overdue`, `compare.days.today`, `compare.days.remaining`), so counts such as "1 day" / "2 days" follow each locale's plural rules.
- Copy-link status messages (`compare.copy.success`, `compare.copy.fallback`, `compare.copy.error`) are announced through the `role="status"` live region labelled by `compare.copy.status`.

Amounts, percentages and dates are formatted with the active locale via `lib/format.js` (`formatAmount`, `formatPercentPoints`, `formatDate`, `bpsToPercent`). Component coverage lives in `tests-ui/CompareTable.test.jsx`.

---

## Related Documentation

- [Invoice data contract](invoice-data.md) — Data shape and API migration
- [Component Library Reference](../COMPONENTS.md) — Full component API
- [Accessibility guide](accessibility.md) — A11y patterns and testing
- [API integration](api-integration.md) — Backend contract details
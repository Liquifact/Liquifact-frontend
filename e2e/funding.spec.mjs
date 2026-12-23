import { test, expect, ONCHAIN_INVOICE } from "./fixtures.mjs";

/**
 * Helper to load the on-chain invoice detail page with the mocked invoice
 * registered in the REST API fixture.
 */
async function openOnChainInvoice(page, api) {
  api.invoices = [...api.invoices, ONCHAIN_INVOICE];
  await page.goto(`/marketplace/${ONCHAIN_INVOICE.id}`);
  await expect(page.getByRole("heading", { level: 1, name: ONCHAIN_INVOICE.sme })).toBeVisible();
  // Wait for on-chain token verification to pass before interacting.
  await expect(page.getByText(/Verified USDC/i)).toBeVisible();
}

test("happy path: connect, enter amount, review fee, confirm, see success and tx in drawer", async ({
  page,
  api,
  rpc,
  wallet,
}) => {
  await openOnChainInvoice(page, api);

  // 1. Connect stubbed Freighter wallet
  await page.getByRole("button", { name: "Connect Freighter" }).click();
  await expect(page.getByText("Wallet connected.")).toBeVisible();

  // 2. Enter funding amount and submit to open the review dialog
  const amountInput = page.getByLabel(/Amount \(USDC\)/i);
  await amountInput.fill("250");
  await page.getByRole("button", { name: "Sign and fund" }).click();

  // 3. Review dialog shows amount, escrow, estimated fee, and network
  const reviewDialog = page.getByRole("dialog", { name: "Review Transaction" });
  await expect(reviewDialog).toBeVisible();
  await expect(reviewDialog.getByTestId("review-amount")).toContainText("250 USDC");
  await expect(reviewDialog.getByTestId("review-fee")).toContainText("XLM");
  await expect(reviewDialog.getByTestId("review-network")).toContainText(/testnet/i);

  // 4. Confirm & Sign -> reaches confirmed state
  await reviewDialog.getByRole("button", { name: "Confirm & Sign" }).click();
  await expect(page.getByText("Funding confirmed.")).toBeVisible();
  await expect(page.getByRole("link", { name: /View receipt/i })).toBeVisible();

  // Verify wallet signed once and RPC submitted & polled the tx
  expect(await wallet.getSignCount()).toBe(1);
  expect(rpc.submittedHashes).toHaveLength(1);
  expect(rpc.calls.some((c) => c.method === "simulateTransaction" && c.fnName === "fund")).toBe(true);
  expect(rpc.calls.some((c) => c.method === "sendTransaction")).toBe(true);
  expect(rpc.calls.some((c) => c.method === "getTransaction")).toBe(true);

  // 5. Open the transaction activity drawer and verify the tx is listed
  await page.getByRole("button", { name: /^Transactions/ }).click();
  const drawer = page.getByRole("dialog", { name: "Transaction Activity" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText(new RegExp(`Fund ${ONCHAIN_INVOICE.id}`))).toBeVisible();
  await expect(drawer.getByText("Confirmed")).toBeVisible();
});

test("wallet rejection returns the form to an editable state with an error message", async ({
  page,
  api,
  rpc,
  wallet,
}) => {
  await openOnChainInvoice(page, api);

  await page.getByRole("button", { name: "Connect Freighter" }).click();
  await expect(page.getByText("Wallet connected.")).toBeVisible();

  // Switch stub to reject signing
  await wallet.setMode("reject");

  const amountInput = page.getByLabel(/Amount \(USDC\)/i);
  await amountInput.fill("100");
  await page.getByRole("button", { name: "Sign and fund" }).click();

  const reviewDialog = page.getByRole("dialog", { name: "Review Transaction" });
  await expect(reviewDialog).toBeVisible();
  await reviewDialog.getByRole("button", { name: "Confirm & Sign" }).click();

  // Cancellation message is shown and no transaction was submitted
  await expect(page.getByText("Signature cancelled")).toBeVisible();
  expect(await wallet.getSignCount()).toBe(1);
  expect(rpc.submittedHashes).toHaveLength(0);

  // Form returns to an editable state
  await expect(amountInput).toBeEnabled();
  await expect(amountInput).toHaveValue("100");
  await amountInput.fill("150");
  await expect(amountInput).toHaveValue("150");
  await expect(page.getByRole("button", { name: "Sign and fund" })).toBeEnabled();
});

test("wallet on the wrong network blocks signing and never receives a sign request", async ({
  page,
  api,
  rpc,
  wallet,
}) => {
  await openOnChainInvoice(page, api);

  // Connect on the expected network first, then switch wallet to mainnet (wrong network)
  await page.getByRole("button", { name: "Connect Freighter" }).click();
  await expect(page.getByText("Wallet connected.")).toBeVisible();

  await wallet.setMode("wrong-network");

  const amountInput = page.getByLabel(/Amount \(USDC\)/i);
  await amountInput.fill("100");
  await page.getByRole("button", { name: "Sign and fund" }).click();

  // Network mismatch error is surfaced; review dialog never opens; wallet never signs
  await expect(page.getByText(/Network mismatch/i)).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Review Transaction" })).toHaveCount(0);
  expect(await wallet.getSignCount()).toBe(0);
  expect(rpc.submittedHashes).toHaveLength(0);
});

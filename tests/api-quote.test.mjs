import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getQuote } from "../lib/api.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("getQuote encodes id and amount and returns the server quote", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({
        principal: "1000",
        coupon: "50",
        simpleAnnualisedBps: 2500,
        effectiveAnnualisedBps: 2762,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const result = await getQuote("INV/100 2", "1000.50");
  assert.equal(calls.length, 1);
  assert.ok(
    calls[0].url.endsWith("/api/invoices/INV%2F100%202/quote?amount=1000.50"),
    `Unexpected URL: ${calls[0].url}`,
  );
  assert.equal(result.principal, "1000");
  assert.equal(result.coupon, "50");
  assert.equal(result.simpleAnnualisedBps, 2500);
  assert.equal(result.effectiveAnnualisedBps, 2762);
});

test("getQuote does not retry 4xx responses (including 400, 422, 429)", async () => {
  for (const [status, code] of [
    [400, "INVALID_AMOUNT"],
    [422, "EXCEEDS_CAPACITY"],
    [429, "RATE_LIMITED"],
  ]) {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ code, error: code }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    };

    await assert.rejects(
      () => getQuote("INV-1", "999999"),
      (err) => err.status === status && err.code === code,
    );
    assert.equal(calls.length, 1, `Expected 1 attempt for HTTP ${status}`);
  }
});

test("getQuote forwards abort signal and does not retry when aborted", async () => {
  const calls = [];
  const controller = new AbortController();

  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Promise((_, reject) => {
      if (options.signal.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
        return;
      }
      options.signal.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  };

  const pending = getQuote("INV-1", "500", { signal: controller.signal });
  controller.abort();
  await assert.rejects(() => pending, (err) => err.name === "AbortError");
  assert.equal(calls.length, 1);
});

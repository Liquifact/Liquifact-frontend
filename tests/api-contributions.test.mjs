import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { listContributions } from "../lib/api.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("listContributions passes limit and cursor and returns nextCursor", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify({
        data: [
          { id: "c1", investor: "GAAAA1111", amount: 250, createdAt: "2026-01-01T10:00:00Z" },
        ],
        nextCursor: "cur_2",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const result = await listContributions("INV-100", { limit: 10, cursor: "cur_1" });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith("/api/invoices/INV-100/contributions?limit=10&cursor=cur_1"), `unexpected url: ${calls[0].url}`);
  assert.equal(result.data.length, 1);
  assert.equal(result.data[0].id, "c1");
  assert.equal(result.nextCursor, "cur_2");
  assert.equal(result.offline, false);
});

test("listContributions omits query params when not provided and defaults nextCursor to null", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const result = await listContributions("INV/200");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith("/api/invoices/INV%2F200/contributions"), `unexpected url: ${calls[0]}`);
  assert.deepEqual(result.data, []);
  assert.equal(result.nextCursor, null);
  assert.equal(result.offline, false);
});

test("listContributions flags stale cached responses as offline", async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [{ id: "c1", amount: 50 }], nextCursor: null }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "x-liquifact-cache": "stale",
        "x-liquifact-cached-at": "2026-01-01T00:00:00Z",
      },
    });

  const result = await listContributions("INV-300");
  assert.equal(result.offline, true);
  assert.equal(result.data.length, 1);
});

test("listContributions rejects on 404 without retrying", async () => {
  let count = 0;
  globalThis.fetch = async () => {
    count++;
    return new Response(JSON.stringify({ error: "Invoice not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };

  await assert.rejects(listContributions("MISSING"), (err) => err.status === 404);
  assert.equal(count, 1);
});

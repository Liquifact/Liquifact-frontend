import { test } from "node:test";
import assert from "node:assert/strict";
import es from "../lib/i18n/dictionaries/es.js";
import { t } from "../lib/i18n/index.js";
import { translateKnown } from "../lib/i18n/rich.js";

const CHAIN_MESSAGES = {
  Preparing: "invoice.phase.preparing",
  "Wallet connected.": "invoice.chain.walletConnected",
};

test("translateKnown maps a known English message to its translated key", () => {
  const seen = [];
  const translate = (key) => {
    seen.push(key);
    return `translated:${key}`;
  };

  assert.equal(translateKnown(translate, CHAIN_MESSAGES, "Preparing"), "translated:invoice.phase.preparing");
  assert.equal(
    translateKnown(translate, CHAIN_MESSAGES, "Wallet connected."),
    "translated:invoice.chain.walletConnected",
  );
  assert.deepEqual(seen, ["invoice.phase.preparing", "invoice.chain.walletConnected"]);
});

test("translateKnown works with the real dictionary t() helper", () => {
  const translate = (key) => t(es, key);

  assert.equal(translateKnown(translate, CHAIN_MESSAGES, "Preparing"), "Preparando");
  assert.equal(translateKnown(translate, CHAIN_MESSAGES, "Wallet connected."), "Billetera conectada.");
});

test("translateKnown returns unknown messages unchanged without translating them", () => {
  const seen = [];
  const translate = (key) => {
    seen.push(key);
    return `translated:${key}`;
  };

  const rawRpcError = "HostError: Error(Contract, #9): insufficient balance";
  assert.equal(translateKnown(translate, CHAIN_MESSAGES, rawRpcError), rawRpcError);
  assert.equal(translateKnown(translate, {}, "Preparing"), "Preparing");
  assert.deepEqual(seen, []);
});

test("translateKnown returns null, undefined and empty inputs unchanged without throwing", () => {
  const seen = [];
  const translate = (key) => {
    seen.push(key);
    return `translated:${key}`;
  };

  for (const input of [null, undefined, ""]) {
    assert.equal(translateKnown(translate, CHAIN_MESSAGES, input), input);
  }
  assert.deepEqual(seen, []);
});

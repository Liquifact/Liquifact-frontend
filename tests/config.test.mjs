import { test } from "node:test";
import assert from "node:assert/strict";
import {
  explorerAccountUrl,
  explorerContractUrl,
  explorerSegment,
  explorerTxUrl,
  networkLabel,
} from "../lib/config.js";

test("networkLabel returns Mainnet for 'public'", () => {
  assert.equal(networkLabel("public"), "Mainnet");
});

test("networkLabel returns Mainnet for 'mainnet'", () => {
  assert.equal(networkLabel("mainnet"), "Mainnet");
});

test("networkLabel returns Mainnet for 'pubnet'", () => {
  assert.equal(networkLabel("pubnet"), "Mainnet");
});

test("networkLabel returns Testnet for 'testnet'", () => {
  assert.equal(networkLabel("testnet"), "Testnet");
});

test("networkLabel returns Testnet for unknown values", () => {
  assert.equal(networkLabel("staging"), "Testnet");
  assert.equal(networkLabel(""), "Testnet");
  assert.equal(networkLabel(undefined), "Testnet");
});

test("explorerSegment maps testnet to testnet", () => {
  assert.equal(explorerSegment("testnet"), "testnet");
});

test("explorerSegment maps public, mainnet, and pubnet to public", () => {
  assert.equal(explorerSegment("public"), "public");
  assert.equal(explorerSegment("mainnet"), "public");
  assert.equal(explorerSegment("pubnet"), "public");
});

test("explorerSegment normalizes case and whitespace and defaults unknown networks to testnet", () => {
  assert.equal(explorerSegment(" MAINNET "), "public");
  assert.equal(explorerSegment("PubNet"), "public");
  assert.equal(explorerSegment("staging"), "testnet");
  assert.equal(explorerSegment(""), "testnet");
});

test("explorerContractUrl uses the normalized network segment", () => {
  const id = "CDQCKR2YU6IVQ4GYPBMXBPZ4FGFQB5H25AI7ZSETHS2CZ5ZRCWQDSO6P";
  assert.equal(
    explorerContractUrl(id, "testnet"),
    `https://stellar.expert/explorer/testnet/contract/${id}`
  );
  assert.equal(
    explorerContractUrl(id, "mainnet"),
    `https://stellar.expert/explorer/public/contract/${id}`
  );
  assert.equal(
    explorerContractUrl(id, "pubnet"),
    `https://stellar.expert/explorer/public/contract/${id}`
  );
});

test("explorerTxUrl uses the normalized network segment and does not depend on EXPLORER_URL", () => {
  const hash = "a".repeat(64);
  assert.equal(
    explorerTxUrl(hash, "testnet"),
    `https://stellar.expert/explorer/testnet/tx/${hash}`
  );
  assert.equal(
    explorerTxUrl(hash, "mainnet"),
    `https://stellar.expert/explorer/public/tx/${hash}`
  );
  assert.equal(
    explorerTxUrl(hash, "pubnet"),
    `https://stellar.expert/explorer/public/tx/${hash}`
  );
});

test("explorerAccountUrl uses the normalized network segment", () => {
  const address = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  assert.equal(
    explorerAccountUrl(address, "testnet"),
    `https://stellar.expert/explorer/testnet/account/${address}`
  );
  assert.equal(
    explorerAccountUrl(address, "mainnet"),
    `https://stellar.expert/explorer/public/account/${address}`
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { scValToNative } from "@stellar/stellar-sdk";
import { loadAttestations, matchDigest } from "../lib/escrow/attestation.js";

const digest = (byte) => byte.toString(16).padStart(2, "0").repeat(32);

test("loadAttestations normalizes digests and reads paginated revocation flags", async () => {
  const primary = digest(1);
  const appended = [digest(2), digest(3)];
  const calls = [];
  const call = async ({ method, args = [] }) => {
    calls.push(method);
    if (method === "get_primary_attestation_hash") return Buffer.from(primary, "hex");
    if (method === "get_attestation_digests") {
      const [start, limit] = args.map((arg) => Number(scValToNative(arg)));
      return appended.slice(start, start + limit).map((value) => Buffer.from(value, "hex"));
    }
    if (method === "is_attestation_revoked") {
      const value = Buffer.from(scValToNative(args[0])).toString("hex");
      return value === appended[0];
    }
    throw new Error(`unexpected method ${method}`);
  };

  const records = await loadAttestations({ contractId: "Ctest", pageSize: 1, call });
  assert.deepEqual(records, [
    { index: 0, digest: primary, revoked: false, kind: "primary" },
    { index: 1, digest: appended[0], revoked: true, kind: "appended" },
    { index: 2, digest: appended[1], revoked: false, kind: "appended" },
  ]);
  assert.equal(calls.filter((method) => method === "get_attestation_digests").length, 3);
});

test("matchDigest distinguishes primary, appended, revoked and unknown digests", () => {
  const records = [
    { digest: digest(1), kind: "primary", revoked: false },
    { digest: digest(2), kind: "appended", revoked: false },
    { digest: digest(3), kind: "appended", revoked: true },
  ];
  assert.equal(matchDigest(digest(1).toUpperCase(), records), "primary");
  assert.equal(matchDigest(digest(2), records), "appended");
  assert.equal(matchDigest(digest(3), records), "revoked");
  assert.equal(matchDigest(digest(4), records), "none");
});

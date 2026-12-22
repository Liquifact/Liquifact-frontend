// Read the invoice's attestation log from Soroban.
import { CONTRACT_ID } from "../config.js";
import { simulateCall, u32Arg } from "../stellar/rpc.js";
import { nativeToScVal } from "@stellar/stellar-sdk";

export const DEFAULT_ATTESTATION_PAGE_SIZE = 20;

function normalizeDigest(value) {
  if (typeof value === "string") {
    const hex = value.startsWith("0x") ? value.slice(2) : value;
    if (/^[0-9a-f]{64}$/i.test(hex)) return hex.toLowerCase();
  } else if (value instanceof Uint8Array) {
    if (value.length === 32) {
      return [...value].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }
  }
  throw new Error("Contract returned an invalid SHA-256 attestation digest.");
}

function digestArg(hex) {
  const bytes = Uint8Array.from(hex.match(/.{2}/g), (byte) => Number.parseInt(byte, 16));
  return nativeToScVal(bytes, { type: "bytes" });
}

/**
 * Load the primary and appended attestation digests, including revocation state.
 * @param {object} [opts]
 * @param {string} [opts.contractId]
 * @param {(params: {contractId: string, method: string, args: unknown[]}) => Promise<unknown>} [opts.call]
 * @param {number} [opts.pageSize]
 * @returns {Promise<Array<{index: number, digest: string, revoked: boolean, kind: "primary" | "appended"}>>}
 */
export async function loadAttestations({
  contractId = CONTRACT_ID,
  call = simulateCall,
  pageSize = DEFAULT_ATTESTATION_PAGE_SIZE,
} = {}) {
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : DEFAULT_ATTESTATION_PAGE_SIZE;
  const primaryValue = await call({ contractId, method: "get_primary_attestation_hash", args: [] });
  const records = [];

  if (primaryValue !== null && primaryValue !== undefined) {
    const digest = normalizeDigest(primaryValue);
    const revoked = await call({
      contractId,
      method: "is_attestation_revoked",
      args: [digestArg(digest)],
    });
    if (typeof revoked !== "boolean") throw new Error("Contract returned an invalid attestation revocation flag.");
    records.push({ index: 0, digest, revoked, kind: "primary" });
  }

  for (let start = 0; ; start += size) {
    const raw = await call({
      contractId,
      method: "get_attestation_digests",
      args: [u32Arg(start), u32Arg(size)],
    });
    if (!Array.isArray(raw)) throw new Error("Contract returned an invalid attestation page.");

    const page = await Promise.all(raw.map(async (value, offset) => {
      const digest = normalizeDigest(value);
      const revoked = await call({
        contractId,
        method: "is_attestation_revoked",
        args: [digestArg(digest)],
      });
      if (typeof revoked !== "boolean") throw new Error("Contract returned an invalid attestation revocation flag.");
      return { index: start + offset + 1, digest, revoked, kind: "appended" };
    }));
    records.push(...page);
    if (raw.length < size) break;
  }

  return records;
}

/**
 * Identify whether a SHA-256 fingerprint is attested or revoked.
 * @param {string} hex
 * @param {Array<{digest: string, revoked: boolean, kind: string}>} attestations
 * @returns {"primary" | "appended" | "revoked" | "none"}
 */
export function matchDigest(hex, attestations) {
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/i.test(hex)) return "none";
  const matches = (attestations || []).filter((entry) => entry.digest?.toLowerCase() === hex.toLowerCase());
  if (matches.some((entry) => entry.revoked)) return "revoked";
  if (matches.some((entry) => entry.kind === "primary")) return "primary";
  if (matches.length) return "appended";
  return "none";
}

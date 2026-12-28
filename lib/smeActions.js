import { MAX_I128, parseToStroops } from "./stellar/amount.js";

const STATUS_FUNDED = 1;
const BPS_DENOMINATOR = 10_000n;

function value(object, ...keys) {
  for (const key of keys) {
    if (object?.[key] !== undefined && object[key] !== null) return object[key];
  }
  return undefined;
}

function isTrueFlag(flag) {
  return flag === true || flag === 1 || flag === 1n;
}

function toBigIntOrNull(raw) {
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

export function deriveSmeActions({ escrow, readiness, connected, owed, shortfall }) {
  const smeAddress = value(escrow, "sme_address", "smeAddress");
  const isSme = Boolean(
    connected && smeAddress && connected === smeAddress,
  );
  const status = value(escrow, "status");
  const withdrawEnabled = isSme && Number(status) === STATUS_FUNDED;

  const fundedFlag = value(readiness, "funded", "is_funded");
  const maturityFlag = value(readiness, "maturity_reached", "maturityReached");
  const noLegalHoldFlag = value(
    readiness,
    "no_legal_hold",
    "noLegalHold",
  );
  const legalHoldFlag = value(readiness, "legal_hold", "legal_hold_active");
  const funded = fundedFlag === undefined
    ? Number(status) === STATUS_FUNDED
    : isTrueFlag(fundedFlag);
  const maturityReached = maturityFlag !== undefined && isTrueFlag(maturityFlag);
  const noLegalHold = noLegalHoldFlag !== undefined
    ? isTrueFlag(noLegalHoldFlag)
    : legalHoldFlag !== undefined
      ? !isTrueFlag(legalHoldFlag)
      : false;
  const readyNow = value(readiness, "ready_now", "readyNow");
  const shortfallAmount = toBigIntOrNull(
    shortfall ?? value(readiness, "shortfall", "settlement_shortfall"),
  );
  const settleChecks = [
    [funded, "notFunded", "Invoice is not funded."],
    [maturityReached, "maturityNotReached", "Maturity has not been reached."],
    [noLegalHold, "legalHold", "A legal hold is active."],
  ];
  if (shortfallAmount !== null) {
    settleChecks.push([
      shortfallAmount <= 0n,
      "shortfall",
      "Settlement pool has a shortfall.",
    ]);
  }
  const failedSettleChecks = settleChecks.filter(([passed]) => !passed);
  const settleReasonCodes = failedSettleChecks.map(([, code]) => code);
  const settleReasons = failedSettleChecks.map(([, , reason]) => reason);
  const settleEnabled = isSme && isTrueFlag(readyNow) && settleReasons.length === 0;

  const withdrawReasonCode = withdrawEnabled
    ? null
    : Number(status) === STATUS_FUNDED
      ? "notSme"
      : "notFunded";
  const withdrawReason = withdrawEnabled
    ? null
    : Number(status) === STATUS_FUNDED
      ? "Only the SME wallet can withdraw liquidity."
      : "Liquidity can be withdrawn only after the invoice is funded.";

  const finalSettleReasonCodes = settleEnabled
    ? []
    : !isSme
      ? ["notSme"]
      : settleReasonCodes.length
        ? settleReasonCodes
        : ["readinessUnavailable"];
  const settleReason = settleEnabled
    ? null
    : !isSme
      ? "Only the SME wallet can settle this invoice."
      : settleReasons.length
        ? settleReasons.join(" ")
        : "Settlement readiness is unavailable.";

  const owedAmount = toBigIntOrNull(owed ?? value(readiness, "owed"));
  const repayEnabled = isSme && owedAmount !== null && owedAmount > 0n;
  const repayReasonCode = repayEnabled
    ? null
    : !isSme
      ? "notSme"
      : owedAmount === null
        ? "repaymentUnavailable"
        : "nothingOwed";
  const repayReason = repayEnabled
    ? null
    : !isSme
      ? "Only the SME wallet can repay this invoice."
      : owedAmount === null
        ? "Repayment status is unavailable."
        : "Nothing is owed on this escrow.";

  return {
    isSme,
    withdraw: {
      enabled: withdrawEnabled,
      reasonCode: withdrawReasonCode,
      reason: withdrawReason,
    },
    settle: {
      enabled: settleEnabled,
      reasonCode: finalSettleReasonCodes[0] ?? null,
      reasonCodes: finalSettleReasonCodes,
      reason: settleReason,
    },
    repay: {
      enabled: repayEnabled,
      reasonCode: repayReasonCode,
      reason: repayReason,
    },
  };
}

/**
 * Validate a user-entered repayment amount against decimal precision (<= 7 dp)
 * and the remaining owed balance before signing.
 *
 * @param {string} rawInput
 * @param {bigint | number | string | null | undefined} [owed]
 * @returns {{ ok: true, stroops: bigint } | { ok: false, errorCode: string, error: string }}
 */
export function validateRepayAmount(rawInput, owed) {
  const trimmed = typeof rawInput === "string" ? rawInput.trim() : "";
  if (!trimmed) {
    return { ok: false, errorCode: "empty", error: "Enter a repayment amount." };
  }
  const stroops = parseToStroops(trimmed);
  if (stroops === null) {
    if (/^\d+\.\d{8,}$/.test(trimmed)) {
      return {
        ok: false,
        errorCode: "tooManyDecimals",
        error: "Enter an amount with at most 7 decimal places.",
      };
    }
    return {
      ok: false,
      errorCode: "invalid",
      error: "Enter a valid positive amount (up to 7 decimal places).",
    };
  }
  if (stroops <= 0n) {
    return {
      ok: false,
      errorCode: "nonPositive",
      error: "Repayment amount must be greater than zero.",
    };
  }
  if (stroops > MAX_I128) {
    return {
      ok: false,
      errorCode: "tooLarge",
      error: "Repayment amount is too large.",
    };
  }
  const owedAmount = toBigIntOrNull(owed);
  if (owedAmount !== null && stroops > owedAmount) {
    return {
      ok: false,
      errorCode: "exceedsOwed",
      error: "Repayment amount exceeds the owed balance.",
    };
  }
  return { ok: true, stroops };
}

export function calculateNetWithdrawal(fundedAmount, feeBps) {
  const amount = BigInt(fundedAmount);
  const fee = BigInt(feeBps);
  if (amount < 0n) throw new RangeError("Funded amount cannot be negative.");
  if (fee < 0n || fee > BPS_DENOMINATOR) {
    throw new RangeError("Protocol fee must be between 0 and 10000 bps.");
  }
  return (amount * (BPS_DENOMINATOR - fee)) / BPS_DENOMINATOR;
}

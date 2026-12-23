/**
 * @typedef {"XLM" | "USDC" | "EURC"} Currency
 */

/**
 * @typedef {object} Invoice
 * @property {string} [id]
 * @property {string} [contractId]
 * @property {string} [escrowContractId]
 * @property {Currency | string} [currency]
 * @property {number} [amount]
 * @property {number} [fundedAmount]
 * @property {number} [yieldBps]
 * @property {string} [dueDate]
 * @property {string} [status]
 * @property {boolean} [onChain]
 */

/**
 * @typedef {object} WalletAdapterResult
 * @property {string} [signedTxXdr]
 * @property {string} [signedXdr]
 * @property {string} [signerAddress]
 */

/**
 * @typedef {object} WalletAdapter
 * @property {string} id
 * @property {string} name
 * @property {() => boolean | Promise<boolean>} isAvailable
 * @property {() => Promise<string>} connect
 * @property {() => Promise<string | null>} getAddress
 * @property {() => Promise<string | null>} getNetwork
 * @property {(xdr: string, options?: Record<string, any>) => Promise<string | WalletAdapterResult>} signTransaction
 */

/**
 * @typedef {object} EscrowConstraints
 * @property {bigint | null} minContributionFloor
 * @property {bigint | null} maxPerInvestorCap
 * @property {bigint | null} remainingCapacity
 * @property {number | null} fundingDeadline
 * @property {{ count: number, originalDeadline: number | null } | null} [fundingDeadlineExtensions]
 * @property {boolean | null} expired
 * @property {boolean | null} paused
 * @property {boolean | null} legalHold
 * @property {number | null} pauseRemainingSecs
 * @property {number | null} legalHoldClearableAt
 * @property {number | null} status
 * @property {bigint | null} contribution
 * @property {boolean | null} allowlistActive
 * @property {boolean | null} allowlisted
 * @property {number | null} allowlistExpiresAt
 * @property {boolean | null} frozen
 * @property {Array<{method: string, message: string}>} errors
 */

/**
 * @typedef {object} InvestorPosition
 * @property {string} investor
 * @property {bigint} contribution - cumulative principal in stroops (i128 minor units)
 * @property {number} shareBps - pro-rata share of the funded total, 0-10000
 * @property {number} yieldBps - effective yield in basis points
 * @property {number} claimNotBefore - earliest claim ledger timestamp (unix seconds); 0 = no gate
 * @property {boolean} claimed - payout already claimed
 * @property {boolean} refunded - principal refunded in a cancelled escrow
 * @property {bigint} claimablePayout - live claimable payout in stroops
 * @property {Array<{method: string, message: string}>} errors - failed on-chain reads
 */

/**
 * @typedef {object} ContributionValidation
 * @property {boolean} ok
 * @property {number} amount
 * @property {"REQUIRED" | "NOT_OPEN" | "NOT_A_NUMBER" | "NON_POSITIVE" | "TOO_MANY_DECIMALS" | "EXCEEDS_REMAINING" | null} error
 */

export {};

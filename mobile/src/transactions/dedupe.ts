/**
 * Duplicate detection for imported transactions.
 *
 * The fingerprint is a deterministic, human-readable identity string rather
 * than a hash: two shares describing the same payment (re-shared screenshot,
 * same UPI SMS forwarded twice) always produce the same key, so re-imports
 * collapse. A collision can only mean "same counterparty, same amount, same
 * day, same direction" — which is exactly the case worth flagging as a
 * possible duplicate anyway.
 */

import { normalizeMerchantKey } from "./textParser";
import type { ParsedTransaction, TransactionDirection } from "./types";

/** Maximum distance (ms) between two events considered the same payment. */
export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Amount tolerance for float artefacts (₹120.00 vs ₹120). */
const AMOUNT_EPSILON = 0.005;

export interface FingerprintInput {
  merchantKey?: string;
  counterparty?: string;
  amount: number;
  /** yyyy-MM-dd */
  date: string;
  direction: TransactionDirection;
}

/**
 * Stable identity for a transaction: normalized merchant | amount | day |
 * direction. Amount is encoded in minor units to avoid float ambiguity.
 */
export function fingerprintOf(input: FingerprintInput): string {
  const merchant =
    input.merchantKey ??
    (input.counterparty ? normalizeMerchantKey(input.counterparty) : "unknown");
  const amountMinor = Math.round(input.amount * 100);
  return `${merchant}|${amountMinor}|${input.date}|${input.direction}`;
}

/** Minimal shape the comparison needs (works on rows straight from SQLite). */
export interface DuplicateCandidate {
  fingerprint: string;
  amount: number;
  direction: string;
  occurredAt: string;
  counterparty: string;
}

/**
 * Find an existing transaction that represents the same real-world payment.
 * Matching rules, from strongest to weakest:
 *  1. Identical fingerprint (re-shared content).
 *  2. Same amount + direction within the time window and a matching
 *     normalized counterparty.
 */
export function findDuplicate<T extends DuplicateCandidate>(
  candidate: { fingerprint: string; amount: number; direction: string; occurredAt: string; counterparty?: string; merchantKey?: string },
  existing: T[]
): T | null {
  const byFingerprint = existing.find(
    (row) => row.fingerprint && row.fingerprint === candidate.fingerprint
  );
  if (byFingerprint) return byFingerprint;

  const candidateMerchant = candidate.merchantKey
    ? candidate.merchantKey
    : candidate.counterparty
    ? normalizeMerchantKey(candidate.counterparty)
    : "";

  const candidateTime = Date.parse(candidate.occurredAt);

  for (const row of existing) {
    if (row.direction !== candidate.direction) continue;
    if (Math.abs(row.amount - candidate.amount) > AMOUNT_EPSILON) continue;

    const rowTime = Date.parse(row.occurredAt);
    if (
      Number.isFinite(candidateTime) &&
      Number.isFinite(rowTime) &&
      Math.abs(candidateTime - rowTime) > DUPLICATE_WINDOW_MS
    ) {
      continue;
    }

    const rowMerchant = normalizeMerchantKey(row.counterparty || "");
    if (!candidateMerchant || !rowMerchant) {
      // One side is unknown: same amount + same day + same direction is
      // still worth surfacing rather than silently saving twice.
      return row;
    }
    if (rowMerchant === candidateMerchant) return row;
    // Substring match catches "Blue Tokai" vs "Blue Tokai Coffee Roasters".
    if (rowMerchant.includes(candidateMerchant) || candidateMerchant.includes(rowMerchant)) {
      return row;
    }
  }

  return null;
}

/** Convenience wrapper over `findDuplicate` for a parsed result. */
export function findDuplicateForParsed<T extends DuplicateCandidate>(
  parsed: ParsedTransaction,
  existing: T[]
): T | null {
  if (!parsed.amount || !parsed.date) return null;
  return findDuplicate(
    {
      fingerprint: fingerprintOf({
        merchantKey: parsed.merchantKey,
        counterparty: parsed.counterparty,
        amount: parsed.amount,
        date: parsed.date,
        direction: parsed.direction ?? "spent",
      }),
      amount: parsed.amount,
      direction: parsed.direction ?? "spent",
      occurredAt: parsed.occurredAt ?? `${parsed.date}T12:00:00.000Z`,
      counterparty: parsed.counterparty,
      merchantKey: parsed.merchantKey,
    },
    existing
  );
}

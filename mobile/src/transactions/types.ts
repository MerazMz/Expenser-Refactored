/**
 * Shared types for the Smart Transaction Import feature.
 *
 * The daily-budget model in this app stores one aggregate `expenses` row per
 * (userId, accountId, date). Imported payments are additionally persisted as
 * individual rows in the `transactions` ledger, which powers dedupe, learning,
 * undo and per-merchant insights — while the day aggregate remains the single
 * source of truth for the existing UI.
 */

export type TransactionDirection = "spent" | "received";

export type ImportSource = "share_text" | "screenshot" | "manual";

/** Payment rails we can currently recognise from shared content. */
export type PaymentMethod =
  | "upi"
  | "card"
  | "netbanking"
  | "wallet"
  | "cash"
  | "unknown";

export const TRANSACTION_CATEGORIES = [
  "Food & Drinks",
  "Groceries",
  "Transport",
  "Shopping",
  "Bills & Recharge",
  "Health",
  "Entertainment",
  "Transfers",
  "Rent",
  "Income",
  "Other",
] as const;

export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number];

/**
 * A confirmed transaction in the local ledger (mirrors the SQLite `transactions`
 * table and the server `Transaction` model).
 */
export interface Transaction {
  id: string;
  userId: string;
  accountId: string;
  /** Local calendar date (yyyy-MM-dd) the transaction is counted against. */
  date: string;
  /** Full timestamp when known, otherwise `date` at midnight local time. */
  occurredAt: string;
  /** Absolute amount, always positive. Direction carries the sign. */
  amount: number;
  direction: TransactionDirection;
  counterparty: string;
  method: PaymentMethod | string;
  category: string;
  /** Human-readable note (what the user sees). */
  note: string;
  source: ImportSource;
  /** Originating app/package when it could be identified (e.g. "PhonePe"). */
  sourceApp?: string;
  /** Deterministic identity used for duplicate detection. */
  fingerprint: string;
  /** Exact fragment appended to the daily note; enables clean undo. */
  noteFragment: string;
  /** 1 when this transaction has already been merged into the day aggregate. */
  appliedToExpense: number;
  /** Extraction confidence at import time (0..1). */
  confidence: number;
  synced: number;
  createdAt: string;
  updatedAt: string;
}

/** Confidence per extracted field, 0..1. */
export interface FieldConfidence {
  amount: number;
  direction: number;
  counterparty: number;
  date: number;
  method: number;
}

/** Structured result of parsing shared content. All fields optional except scores. */
export interface ParsedTransaction {
  amount?: number;
  direction?: TransactionDirection;
  counterparty?: string;
  /** yyyy-MM-dd */
  date?: string;
  /** Full ISO timestamp when the content carries one. */
  occurredAt?: string;
  method: PaymentMethod;
  category?: string;
  /** Normalised identity of the counterparty for matching/learning. */
  merchantKey?: string;
  /** Overall extraction confidence, 0..1. */
  confidence: number;
  fieldConfidence: FieldConfidence;
}

/** Raw content handed to the pipeline by the share-intake service. */
export interface SharedContent {
  source: ImportSource;
  /** Plain text content (shared directly or produced by OCR). */
  text?: string;
  /** Local file URIs for image shares (processed with on-device OCR). */
  files?: string[];
  /** Originating app label/package when the OS provides one. */
  sourceApp?: string;
}

/** What the pipeline decided to do with a share. */
export type ImportDecision =
  | { kind: "auto_save"; transaction: Transaction }
  | { kind: "needs_review"; parsed: ParsedTransaction; reason: string }
  | { kind: "duplicate"; transaction: Transaction }
  | { kind: "unrecognized"; reason: string };

export const IMPORT_EVENTS = {
  /** A share was parsed and either auto-saved or queued for review. */
  IMPORT_RESULT: "import_result",
} as const;

export type ImportEvent =
  | { type: "auto_saved"; transaction: Transaction }
  | { type: "needs_review"; parsed: ParsedTransaction; sharedContent: SharedContent }
  | { type: "duplicate_ignored"; transaction: Transaction }
  | { type: "transaction_removed" }
  | { type: "unrecognized"; reason: string };

/**
 * Orchestrates one share → one saved (or previewed) transaction:
 *
 *   extract (text or on-device OCR) → parse → learn/enrich → dedupe
 *     → confidence gate → auto-save | preview | duplicate notice
 *
 * The module is UI-free; results are emitted on the import event bus.
 * `processSharedContent` requires an ImportContext (user + active account)
 * supplied by the coordinator, keeping the pipeline testable and decoupled
 * from auth/account providers.
 */

import { parseTransactionText, normalizeMerchantKey } from "./textParser";
import { suggestCategory, composeNoteFragment } from "./categoryModel";
import { fingerprintOf, findDuplicate } from "./dedupe";
import { extractTextFromImage, cleanupOcrFiles } from "./ocr";
import {
  saveLocalTransaction,
  findPotentialDuplicateRows,
  getMerchantLearning,
  upsertMerchantLearning,
} from "../db/sqlite";
import { emitImportEvent } from "./importEvents";
import { isAutoSaveEnabled } from "./importSettings";
import { annotateLastShare } from "./shareIntakeService";
import type {
  ParsedTransaction,
  SharedContent,
  Transaction,
  TransactionDirection,
} from "./types";

/** Overall confidence required to save without showing a preview. */
const AUTO_SAVE_THRESHOLD = 0.75;

/** Below this the content is not recognisable as a transaction at all. */
const MIN_PARSE_CONFIDENCE = 0.45;

export interface ImportContext {
  userId: string;
  accountId: string;
}

/** Compose the day-note fragment from a (possibly user-edited) parsed result. */
export function buildNoteFragment(parsed: {
  direction: TransactionDirection;
  amount: number;
  counterparty?: string;
  category?: string;
}): string {
  return composeNoteFragment({
    direction: parsed.direction,
    amount: parsed.amount,
    counterparty: parsed.counterparty,
    category: parsed.category,
  });
}

/** Convert a confirmed parse into a storable ledger entry. */
export async function commitTransaction(
  ctx: ImportContext,
  parsed: ParsedTransaction,
  content: SharedContent
): Promise<Transaction | null> {
  if (!parsed.amount || parsed.amount <= 0 || !parsed.date || !parsed.direction) {
    return null;
  }

  const direction: TransactionDirection = parsed.direction;
  const merchantKey = normalizeMerchantKey(parsed.counterparty || "");
  const noteFragment = buildNoteFragment({
    direction,
    amount: parsed.amount,
    counterparty: parsed.counterparty,
    category: parsed.category,
  });

  const result = await saveLocalTransaction({
    userId: ctx.userId,
    accountId: ctx.accountId,
    date: parsed.date,
    occurredAt: parsed.occurredAt ?? `${parsed.date}T12:00:00.000Z`,
    amount: parsed.amount,
    direction: parsed.direction,
    counterparty: parsed.counterparty ?? "",
    method: parsed.method,
    category: parsed.category ?? "Other",
    note: noteFragment,
    source: content.source,
    sourceApp: content.sourceApp,
    fingerprint: fingerprintOf({
      merchantKey: merchantKey || undefined,
      counterparty: parsed.counterparty,
      amount: parsed.amount,
      date: parsed.date,
      direction: parsed.direction,
    }),
    noteFragment,
    confidence: parsed.confidence,
  });

  if (result.duplicate) {
    emitImportEvent({ type: "duplicate_ignored", transaction: result.transaction });
    return result.transaction;
  }

  // Learn from every confirmed save so the next share from this merchant
  // pre-fills category and description.
  if (merchantKey) {
    const noteTemplate = noteFragment.replace(/₹[\d,.]+/, "₹{amount}");
    try {
      await upsertMerchantLearning(ctx.userId, merchantKey, {
        displayName: parsed.counterparty ?? "",
        category: parsed.category ?? "Other",
        noteTemplate,
        recordUse: true,
      });
    } catch (e) {
      console.log("Failed to record merchant learning:", e);
    }
  }

  emitImportEvent({ type: "auto_saved", transaction: result.transaction });
  return result.transaction;
}

/** Process one share end-to-end and emit the resulting import event. */
export async function processSharedContent(
  content: SharedContent,
  ctx: ImportContext
): Promise<void> {
  try {
    let text = content.text?.trim() ?? "";

    if (content.files && content.files.length > 0) {
      // Payment apps typically share images. OCR whenever an image is present,
      // and prefer it over weak shared text (links, marketing copy) since the
      // screenshot is the source of truth for the payment.
      const ocr = await extractTextFromImage(content.files[0]);
      const ocrUsable = ocr.text.length > 0;
      const textUsable =
        text.length > 0 && parseTransactionText(text).confidence >= MIN_PARSE_CONFIDENCE;

      if (ocrUsable && (!textUsable || content.source === "screenshot")) {
        text = ocr.text;
      }
      annotateLastShare({ ocrDebug: ocr.debug, ocrText: ocr.text.slice(0, 1500) });
      await cleanupOcrFiles(content.files);
    }

    if (!text) {
      emitImportEvent({
        type: "unrecognized",
        reason: "No readable content in the shared item.",
      });
      return;
    }

    const parsed = parseTransactionText(text);
    const autoSaveEnabled = await isAutoSaveEnabled();

    // Enrich with this user's learned preferences.
    let learning = null;
    if (parsed.merchantKey) {
      learning = await getMerchantLearning(ctx.userId, parsed.merchantKey);
    }
    if (learning && parsed.merchantKey === learning.merchantKey) {
      const suggestion = suggestCategory(
        { text, counterparty: parsed.counterparty, merchantKey: parsed.merchantKey },
        learning
      );
      parsed.category = suggestion.category;
      parsed.confidence = Math.min(1, parsed.confidence + 0.05);
    } else if (!parsed.category) {
      parsed.category = suggestCategory({
        text,
        counterparty: parsed.counterparty,
        merchantKey: parsed.merchantKey,
      }).category;
    }

    if (!parsed.amount || parsed.confidence < MIN_PARSE_CONFIDENCE) {
      emitImportEvent({
        type: "unrecognized",
        reason: "Could not find a transaction in the shared content.",
      });
      return;
    }

    if (!parsed.direction || parsed.confidence < AUTO_SAVE_THRESHOLD || !parsed.counterparty) {
      emitImportEvent({ type: "needs_review", parsed, sharedContent: content });
      return;
    }

    // Fuzzy duplicate check before saving: a re-parsed screenshot of the same
    // payment (different fingerprint) is sent to review instead of double-
    // counting. Exact re-shares are caught by the fingerprint guard on save.
    const duplicate = await checkDuplicateForParsed(ctx, parsed);
    if (duplicate) {
      emitImportEvent({ type: "needs_review", parsed, sharedContent: content });
      return;
    }

    if (autoSaveEnabled) {
      await commitTransaction(ctx, parsed, content);
    } else {
      emitImportEvent({ type: "needs_review", parsed, sharedContent: content });
    }
  } catch (e) {
    console.error("Import pipeline error:", e);
    emitImportEvent({
      type: "unrecognized",
      reason: "Something went wrong while reading the shared content.",
    });
  }
}
/** Check a parsed result against the ledger and report duplicates. */
export async function checkDuplicateForParsed(
  ctx: ImportContext,
  parsed: ParsedTransaction
): Promise<Transaction | null> {
  if (!parsed.amount || !parsed.date) return null;
  const direction = parsed.direction ?? "spent";
  const merchantKey = normalizeMerchantKey(parsed.counterparty || "");

  const candidate = {
    fingerprint: fingerprintOf({
      merchantKey: merchantKey || undefined,
      counterparty: parsed.counterparty,
      amount: parsed.amount,
      date: parsed.date,
      direction,
    }),
    amount: parsed.amount,
    direction,
    occurredAt: parsed.occurredAt ?? `${parsed.date}T12:00:00.000Z`,
    counterparty: parsed.counterparty,
    merchantKey: merchantKey || undefined,
  };

  const rows = await findPotentialDuplicateRows(ctx.userId, candidate);
  return findDuplicate(candidate, rows);
}

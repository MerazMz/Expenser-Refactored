/**
 * Pure, dependency-free parser that extracts a transaction from payment share
 * text: UPI confirmation share cards (PhonePe / Google Pay / Paytm), bank SMS
 * and card notifications, and OCR output from payment screenshots.
 *
 * Everything here is deterministic and side-effect free so it can be unit
 * tested against real-world share text fixtures.
 */

import type {
  FieldConfidence,
  ParsedTransaction,
  PaymentMethod,
  TransactionDirection,
} from "./types";

const EMPTY_FIELD_CONFIDENCE: FieldConfidence = {
  amount: 0,
  direction: 0,
  counterparty: 0,
  date: 0,
  method: 0,
};

/** Relative weights used to blend field confidences into an overall score. */
const FIELD_WEIGHTS = {
  amount: 0.35,
  direction: 0.25,
  counterparty: 0.25,
  date: 0.1,
  method: 0.05,
} as const;

export interface ParseOptions {
  /** Reference clock for resolving "today"/"yesterday". Defaults to `new Date()`. */
  now?: Date;
}

interface AmountCandidate {
  value: number;
  index: number;
  /** Ranking score among candidates (higher wins). */
  score: number;
  /** 0..1 confidence reported to the pipeline. */
  confidence: number;
  currencyQualified: boolean;
}

/** Non-global variant for single `test` calls (global flags keep lastIndex state). */
const CURRENCY_TEST = /(?:₹|\brs\b|\binr\b)/i;

/**
 * Matches currency-qualified amounts: "₹1,250.50", "Rs. 80", "INR 250/-",
 * tolerating OCR noise around the symbol and trailing "/-".
 */
const CURRENCY_AMOUNT = /(?:₹|rs\.?|inr)\s*[-–—]?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?/gi;

/** Labeled amounts common in screenshots/SMS: "Amount: ₹250" / "Total 250". */
const LABELED_AMOUNT =
  /\b(?:amount|amt|total|paid|sent|received|credited|debited|value)\b[:\s]*[-–—]?(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d{1,2})?)\b/gi;

/**
 * OCR misreads of the rupee symbol that keep the glyph shape: "₹250" →
 * "?250", "€250", "£250".
 */
const MISREAD_SYMBOL_AMOUNT = /[?€£]\s*(\d[\d,]*(?:\.\d{1,2})?)/g;

/** A line that contains only a number (the amount is rendered alone). */
const STANDALONE_AMOUNT_LINE = /^\s*[7₹?€£]?\s*\d[\d,]*(?:\.\d{1,2})?\s*$/;

/** Lines whose numbers are amounts (label or keyword present). */
const AMOUNT_CONTEXT_WORDS =
  /\b(?:paid|sent|received|credited|debited|spent|amount|amt|total|value)\b/i;

/** Clock times must never be read as amounts ("10:30 AM"). */
const TIME_PATTERN = /\b\d{1,2}[:.]\d{2}\s*(?:[ap]\.?m\.?)?/i;

const MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/** Words that signal money leaving the account, with evidence weights. */
const SPENT_SIGNALS: [RegExp, number][] = [
  [/\bpaid to\b/i, 3],
  [/\byou paid\b/i, 3],
  [/\bdebited\b/i, 3],
  [/\bpaid\b/i, 2],
  [/\bsent\b/i, 2],
  [/\bspent\b/i, 2],
  [/\bpurchase[ds]?\b/i, 2],
  [/\bpayment (?:of|made|successful|done)\b/i, 2],
  [/\border(?:ed)?\b/i, 1],
];

/** Words that signal money arriving in the account, with evidence weights. */
const RECEIVED_SIGNALS: [RegExp, number][] = [
  [/\breceived\b/i, 3],
  [/\bcredited\b/i, 3],
  [/\bdeposited\b/i, 2],
  [/\brefund(?:ed)?\b/i, 2],
  [/\bcashback\b/i, 2],
  [/\bgot\b/i, 1],
];

const METHOD_SIGNALS: [RegExp, PaymentMethod][] = [
  [/\bupi\b|\bvpa\b|\b@ok[a-z]+\b|\b@ybl\b|\b@paytm\b|\b@upi\b/i, "upi"],
  [/\bphonepe\b/i, "upi"],
  [/\bgoogle\s*pay\b|\bgpay\b/i, "upi"],
  [/\bpaytm\b/i, "upi"],
  [/\b(?:credit|debit)\s*card\b/i, "card"],
  [/\bcard(?:\s*ending)?\b/i, "card"],
  [/\bimps\b/i, "netbanking"],
  [/\bneft\b/i, "netbanking"],
  [/\brtgs\b/i, "netbanking"],
  [/\bbank\s*transfer\b/i, "netbanking"],
  [/\bcash\b/i, "cash"],
];

/** Legal/organisational suffixes stripped when normalising a merchant key. */
const MERCHANT_SUFFIXES =
  /\b(pvt\.?|private|ltd\.?|limited|llp|llc|inc\.?|india|store|stores|shop|technologies|solutions|services|foods?|restaurants?)\b/gi;

const HONORIFICS = /\b(mr|mrs|ms|dr|shri|smt)\.?\s+/gi;

/** Words that can appear after "to" but are never a counterparty. */
const STOPWORDS =
  /^(?:the|a|an|upi|vpa|bank|account|a\/c|your|me|you|self|self$|via|using|on|at|for|from|with|and|or)$/i;

/** Text anchors that indicate this really is a payment confirmation. */
const PAYMENT_ANCHORS = [
  /payment\s+successful/i,
  /transaction\s+successful/i,
  /transaction\s+id\b/i,
  /upi\s+(?:transaction|ref(?:erence)?)\s*(?:id)?[:\s]*[0-9]{6,}/i,
  /\btxn\s*id\b/i,
  /paid\s+(?:₹|rs|inr)/i,
  /debit(?:ed)?\s+(?:₹|rs|inr)/i,
  /credit(?:ed)?\s+(?:₹|rs|inr)/i,
];

/**
 * Parse free payment text into a structured transaction with per-field
 * confidence. Returns confidence 0 fields when content is not recognised.
 */
export function parseTransactionText(raw: string, options: ParseOptions = {}): ParsedTransaction {
  const now = options.now ?? new Date();
  const text = normalizeText(raw);

  const amount = extractAmount(text);
  const amountConfidence = amount?.confidence ?? 0;
  const direction = extractDirection(text);
  const counterparty = extractCounterparty(text);
  const dateResult = extractDate(text, now);
  const method = extractMethod(text);

  const fieldConfidence: FieldConfidence = {
    amount: amountConfidence,
    direction: direction?.confidence ?? 0,
    counterparty: counterparty?.confidence ?? 0,
    date: dateResult.confidence,
    method: method.confidence,
  };

  let confidence = blendConfidence(fieldConfidence);

  if (PAYMENT_ANCHORS.some((re) => re.test(text))) {
    // Strong contextual anchors lift borderline parses above the review line.
    confidence = Math.min(1, confidence + 0.1);
  }

  // A recovered amount (₹ misread as 7, bare keyword-adjacent number) must
  // never reach the auto-save threshold on the strength of other fields.
  if (amount && amount.confidence < 0.65) {
    confidence = Math.min(confidence, 0.7);
  }

  const counterpartyDisplay = counterparty?.value ?? "";
  const parsed: ParsedTransaction = {
    amount: amount?.value,
    direction: direction?.value,
    counterparty: counterpartyDisplay || undefined,
    date: dateResult.date,
    occurredAt: dateResult.occurredAt,
    method: method.value,
    merchantKey: counterpartyDisplay ? normalizeMerchantKey(counterpartyDisplay) : undefined,
    confidence: Math.round(confidence * 100) / 100,
    fieldConfidence,
  };

  const isRecognizable =
    (parsed.amount ?? 0) > 0 && (parsed.direction !== undefined || confidence > 0.45);
  if (!isRecognizable) {
    return { ...parsed, confidence: Math.min(parsed.confidence, 0.2) };
  }

  return parsed;
}

/** Collapse whitespace and remove obvious separators that break line-based regexes. */
function normalizeText(raw: string): string {
  return (raw || "")
    .replace(/ /g, " ")
    .replace(/[\r\t]+/g, " ")
    .replace(/\n+/g, "\n")
    .trim();
}

/** Weighted blend of field confidences. */
function blendConfidence(fc: FieldConfidence): number {
  let total = 0;
  for (const key of Object.keys(FIELD_WEIGHTS) as (keyof FieldConfidence)[]) {
    total += fc[key] * FIELD_WEIGHTS[key];
  }
  return total;
}

// ---------------------------------------------------------------------------
// Amount
// ---------------------------------------------------------------------------

function extractAmount(text: string): AmountCandidate | null {
  const candidates: AmountCandidate[] = [];

  collectCandidates(text, CURRENCY_AMOUNT, 3, 0.9, candidates, true);
  collectCandidates(text, LABELED_AMOUNT, 2, 0.75, candidates, false);
  collectCandidates(text, MISREAD_SYMBOL_AMOUNT, 2, 0.7, candidates, true);
  collectBareCandidates(text, candidates);

  const best = candidates
    .filter((c) => isPlausibleAmount(c.value, c.currencyQualified))
    .sort((a, b) => b.score - a.score || b.index - a.index)[0];

  return best ? { ...best, value: round2(best.value) } : null;
}

function collectCandidates(
  text: string,
  regex: RegExp,
  baseScore: number,
  confidence: number,
  out: AmountCandidate[],
  currencyQualified: boolean
): void {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const value = parseNumberToken(match[1]);
    if (value === null) continue;
    out.push({
      value,
      index: match.index,
      score: baseScore,
      confidence,
      currencyQualified,
    });
    // Guard against pathological zero-length loops.
    if (match.index === regex.lastIndex) regex.lastIndex++;
  }
}

/**
 * Fallback for OCR output where the currency symbol was lost or misread.
 * Two layouts are handled:
 *  - the number sits next to a direction keyword ("Paid 250.00 to X")
 *  - the number is the whole line (screenshots render the amount alone)
 *
 * ₹ is frequently misread as a leading "7" ("₹250.00" → "7250.00"), so
 * comma-less numbers of 4+ leading digits get BOTH readings — the stripped
 * one preferred with deliberately low confidence so ambiguous cases land in
 * the review sheet instead of an auto-save with the wrong amount.
 */
function collectBareCandidates(text: string, out: AmountCandidate[]): void {
  const lines = text.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || TIME_PATTERN.test(trimmed)) continue;

    const standalone = STANDALONE_AMOUNT_LINE.test(trimmed);
    if (!standalone && !AMOUNT_CONTEXT_WORDS.test(trimmed)) continue;

    const numberPattern = /\b(\d[\d,]*(?:\.\d{1,2})?)\b/g;
    let m: RegExpExecArray | null;
    while ((m = numberPattern.exec(trimmed)) !== null) {
      const raw = m[1];
      const value = parseNumberToken(raw);
      if (value === null) continue;

      const intPart = raw.split(".")[0];
      const hasComma = raw.includes(",");
      const hasDecimals = /\.\d{1,2}$/.test(raw);
      // Reference ids (UPI/txn/order numbers) are long bare integers.
      if (!hasDecimals && !hasComma && intPart.length > 5) continue;
      if (value > 100_000) continue;

      // "₹" is frequently OCR'd as a leading "7". Only strip when the
      // remainder looks like a real amount — leading zeros ("₹050") never
      // occur in real currency amounts, so "7050.00" stays ₹7,050.
      const remainder = raw.slice(1);
      const strippedCandidate =
        intPart.startsWith("7") && intPart.length >= 4 && !remainder.startsWith("0")
          ? parseNumberToken(remainder)
          : null;

      if (strippedCandidate !== null && strippedCandidate > 0) {
        if (value > 50_000) {
          // "71,250.00" is far more likely a misread "₹1,250.00" than a
          // genuine ₹71,250 daily payment — prefer the stripped reading.
          out.push({ value: strippedCandidate, index: m.index, score: 1.2, confidence: 0.5, currencyQualified: false });
          out.push({ value, index: m.index, score: 0.7, confidence: 0.35, currencyQualified: false });
        } else if (!hasComma) {
          // "7250.00" → most likely "₹250.00" with the symbol misread as 7.
          out.push({ value: strippedCandidate, index: m.index, score: 1.2, confidence: 0.55, currencyQualified: false });
          out.push({ value, index: m.index, score: 0.8, confidence: 0.4, currencyQualified: false });
        } else {
          // "7,250.00" — proper grouping suggests genuine digits.
          out.push({ value, index: m.index, score: 1.1, confidence: 0.6, currencyQualified: false });
          out.push({ value: strippedCandidate, index: m.index, score: 0.9, confidence: 0.45, currencyQualified: false });
        }
      } else if (standalone) {
        out.push({ value, index: m.index, score: 1, confidence: 0.65, currencyQualified: false });
      } else {
        out.push({ value, index: m.index, score: 1, confidence: 0.6, currencyQualified: false });
      }
    }
  }
}

/** Validate a raw numeric token: comma grouping and sanity bounds. */
function parseNumberToken(token: string): number | null {
  const cleaned = token.replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  // Preserve the original grouping check on the raw token.
  if (/,/.test(token) && !/^[1-9]\d{0,2}(,\d{2,3})*(\.\d{1,2})?$/.test(token)) return null;
  const value = parseFloat(cleaned);
  return Number.isFinite(value) ? value : null;
}

function isPlausibleAmount(value: number, currencyQualified: boolean): boolean {
  if (value <= 0 || value > 10_000_000) return false;
  // Bare years (1900–2099) that appear without a currency marker are dates,
  // not amounts — "₹2024" is a real (if rare) payment, "2024" in SMS is a year.
  if (!currencyQualified && Number.isInteger(value) && value >= 1900 && value <= 2099) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Direction
// ---------------------------------------------------------------------------

function extractDirection(
  text: string
): { value: TransactionDirection; confidence: number } | null {
  let spentScore = 0;
  let receivedScore = 0;
  for (const [re, weight] of SPENT_SIGNALS) {
    if (re.test(text)) spentScore += weight;
  }
  for (const [re, weight] of RECEIVED_SIGNALS) {
    if (re.test(text)) receivedScore += weight;
  }

  if (spentScore === 0 && receivedScore === 0) return null;
  if (spentScore === receivedScore) {
    return { value: "spent", confidence: 0.3 }; // Ambiguous: force review.
  }

  const winner = spentScore > receivedScore ? "spent" : "received";
  const margin = Math.abs(spentScore - receivedScore);
  // A clear margin is strong evidence; a 1-point margin is a coin flip.
  const confidence = margin >= 3 ? 1 : margin === 2 ? 0.8 : 0.55;
  return { value: winner, confidence };
}

// ---------------------------------------------------------------------------
// Counterparty
// ---------------------------------------------------------------------------

interface CounterpartyCandidate {
  value: string;
  confidence: number;
}

function extractCounterparty(text: string): CounterpartyCandidate | null {
  const lines = text.split("\n");

  // 1. Labeled fields: "To: CCD" / "From: Rahul" / "Paid to: X"
  const labeled = matchFirst(
    lines,
    /^\s*(?:to|from|paid to|sent to|received from|merchant|beneficiary|name)\s*[:\-]\s*(.+)$/i
  );
  if (labeled) {
    const cleaned = cleanCounterparty(labeled[1]);
    if (cleaned) return { value: cleaned, confidence: 0.9 };
  }

  // 1b. Short standalone lines from screenshots: "To  Blue Tokai" / "From Rahul"
  const bare = lines
    .filter((line) => line.trim().length <= 44)
    .map((line) => line.match(/^\s*(to|from)\s+([^\n|·:]{2,60})$/i))
    .find(Boolean);
  if (bare) {
    const cleaned = cleanCounterparty(bare[2]);
    if (cleaned) return { value: cleaned, confidence: 0.75 };
  }

  // 2. Inline prose, direction-aware so "credited to your account … from ACME"
  //    captures the sender, not the account.
  const inlineSpent = matchFirst(
    lines,
    /(?:\bpaid\b|\bsent\b|\bspent\b|\bdebited\b)[^|\n]{0,60}?\bto\s+([^\n|,;·]{2,60})/i
  );
  const inlineReceived = matchFirst(
    lines,
    /(?:\breceived\b|\bcredited\b|\bdeposited\b)[^|\n]{0,60}?\bfrom\s+([^\n|,;·]{2,60})/i
  );
  const inline = inlineSpent ?? inlineReceived;
  if (inline) {
    const cleaned = cleanCounterparty(inline[1]);
    if (cleaned) return { value: cleaned, confidence: 0.85 };
  }

  // 3. Screenshot layout: a label line ("Paid To" / "To" / "From") whose
  //    value sits on the next OCR line.
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(?:paid\s+to|sent\s+to|received\s+from|to|from)\s*$/i.test(lines[i])) continue;
    const next = lines.slice(i + 1).find((l) => l.trim());
    if (!next) continue;
    const cleaned = cleanCounterparty(next);
    if (cleaned) {
      return { value: cleaned, confidence: /from/i.test(lines[i]) ? 0.7 : 0.65 };
    }
  }

  // 4. UPI handles: "rahul.sharma@okhdfcbank" → "Rahul Sharma"
  const vpa = text.match(/([\w.\-]{2,})@([a-z]{2,})/i);
  if (vpa) {
    const name = titleCase(vpa[1].replace(/[._\-]+/g, " "));
    if (name) return { value: name, confidence: 0.7 };
  }

  // 5. Card-present style: "at STARBUCKS" / "at Amazon Pay"
  const at = matchFirst(lines, /\bat\s+([A-Za-z0-9&'.\-][A-Za-z0-9&'.\- ]{1,50})/);
  if (at) {
    const cleaned = cleanCounterparty(at[1]);
    if (cleaned) return { value: cleaned, confidence: 0.65 };
  }

  return null;
}

/** Extract the first regex match across lines, returning match groups. */
function matchFirst(lines: string[], re: RegExp): RegExpExecArray | null {
  for (const line of lines) {
    const m = line.match(re);
    if (m) return m as RegExpExecArray;
  }
  return null;
}

/**
 * Trim noise off a raw counterparty capture: trailing metadata, honorifics,
 * payment-rail fragments, and values that are clearly not names.
 */
function cleanCounterparty(raw: string): string | null {
  let value = raw.trim();

  // Cut at the first metadata boundary — anything after is usually a date,
  // reference id, payment rail ("via UPI", "on 24 Dec", "|", "·", "Ref:")
  // or the start of the next sentence.
  value = value.split(
    /\s+(?:via|using|through|on\s+\d|at\s+\d|for\s+₹?|ref\.?|ref#|upi|utr|txn|transaction|td:|\|)|[|·]|\s+-\s+|\.(?:\s|$)/i
  )[0];

  // Strip leading connector words and trailing punctuation.
  value = value
    .replace(/^(?:to|from)\s+/i, "")
    .replace(/^["'`]+|["'`.,;:]+$/g, "")
    .trim();

  // Drop common UI leftovers from screenshots ("Paid to" already consumed,
  // "Your" prefix, bracketed app labels).
  value = value.replace(/^\s*(?:your|the)\s+/i, "").replace(/\s*\([^)]*\)\s*$/, "");

  value = value.replace(HONORIFICS, "").replace(/\s{2,}/g, " ").trim();

  // UPI handles become names: "rahul.sharma@okhdfcbank" → "Rahul Sharma".
  if (value.includes("@")) {
    const handle = value.split("@")[0].replace(/[._\-]+/g, " ").trim();
    value = titleCase(handle) || value;
  }

  if (!value || value.length < 2 || value.length > 60) return null;
  if (STOPWORDS.test(value)) return null;
  if (/^\d+$/.test(value)) return null; // Bare account/phone numbers.
  // Bank/account references ("a/c XX1234", "Acct 0034") are not merchants.
  if (/^(?:a\/c|acct?|account|upi|vpa)\b/i.test(value)) return null;
  if (CURRENCY_TEST.test(value)) return null;
  if (/^(?:successful|done|completed|failed|pending)$/i.test(value)) return null;

  // Title-case shouting OCR ("CCD COFFEE") but keep existing casing otherwise.
  if (value === value.toUpperCase() && value.length > 3) {
    value = titleCase(value.toLowerCase());
  }

  return value;
}

/** Normalise a display name into a stable learning/dedupe key. */
export function normalizeMerchantKey(name: string): string {
  return (name || "")
    .toLowerCase()
    .replace(MERCHANT_SUFFIXES, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

// ---------------------------------------------------------------------------
// Date / time
// ---------------------------------------------------------------------------

function extractDate(
  text: string,
  now: Date
): { date: string; occurredAt?: string; confidence: number } {
  const lower = text.toLowerCase();

  if (/\btoday\b|\bjust now\b|\bnow\b/.test(lower)) {
    return withTime(text, now, 0.85, shiftDays(now, 0));
  }
  if (/\byesterday\b/.test(lower)) {
    return withTime(text, now, 0.85, shiftDays(now, -1));
  }

  // ISO format first so "2024-12-08" is not misread as DD-MM-YY.
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const year = parseInt(iso[1], 10);
    const month = parseInt(iso[2], 10) - 1;
    const day = parseInt(iso[3], 10);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const candidate = new Date(year, month, day, 12, 0, 0);
      return withTime(text, candidate, 0.9, candidate);
    }
  }

  // "24 Dec 2024", "24 Dec 24", "Dec 24, 2024"
  const dmy = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})(?:\s+,?(\d{2,4}))?\b|\b([A-Za-z]{3,9})\s+(\d{1,2})(?:\s*,\s*(\d{2,4}))?\b/i
  );
  if (dmy) {
    const day = parseInt(dmy[1] ?? dmy[5], 10);
    const monthName = (dmy[2] ?? dmy[4] ?? "").toLowerCase();
    const month =
      MONTHS[monthName] !== undefined ? MONTHS[monthName] : MONTHS[monthName.slice(0, 3)];
    if (Number.isInteger(month) && day >= 1 && day <= 31) {
      let year = dmy[3] !== undefined ? normalizeYear(dmy[3]) : dmy[6] !== undefined ? normalizeYear(dmy[6]) : now.getFullYear();
      const candidate = new Date(year, month, day, 12, 0, 0);
      // A future date without an explicit year almost always means last year.
      if (dmy[3] === undefined && dmy[6] === undefined && candidate > now) {
        year -= 1;
        candidate.setFullYear(year);
      }
      return withTime(text, candidate, 0.8, candidate);
    }
  }

  // "24-12-2024", "24/12/24", "24.12.24" — Indian convention is DD/MM/YYYY.
  const numeric = text.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/);
  if (numeric) {
    const day = parseInt(numeric[1], 10);
    const month = parseInt(numeric[2], 10) - 1;
    const year = normalizeYear(numeric[3]);
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const candidate = new Date(year, month, day, 12, 0, 0);
      return withTime(text, candidate, 0.8, candidate);
    }
  }

  // Fallback: today with low confidence (most shares happen moments after paying).
  return withTime(text, now, 0.4, now);
}

/** Attach a parsed clock time ("3:45 pm", "15:07") to a date when available. */
function withTime(
  text: string,
  day: Date,
  confidence: number,
  fallback: Date
): { date: string; occurredAt?: string; confidence: number } {
  const time = text.match(/\b(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?\b/i);
  const base = toLocalDateKey(fallback);
  if (!time) {
    return { date: base, occurredAt: fallback.toISOString(), confidence };
  }
  let hours = parseInt(time[1], 10);
  const minutes = parseInt(time[2], 10);
  const meridiem = time[3]?.replace(/\./g, "").toLowerCase();
  if (meridiem === "pm" && hours < 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) {
    return { date: base, occurredAt: fallback.toISOString(), confidence };
  }
  const local = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, 0);
  return { date: base, occurredAt: local.toISOString(), confidence };
}

function normalizeYear(raw: string): number {
  const year = parseInt(raw, 10);
  if (raw.length === 2) return year < 70 ? 2000 + year : 1900 + year;
  return year;
}

function shiftDays(date: Date, days: number): Date {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + days);
  return shifted;
}

/** Local calendar date key (yyyy-MM-dd) without timezone shifting. */
export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ---------------------------------------------------------------------------
// Method
// ---------------------------------------------------------------------------

function extractMethod(text: string): { value: PaymentMethod; confidence: number } {
  for (const [re, method] of METHOD_SIGNALS) {
    if (re.test(text)) {
      return { value: method, confidence: 0.8 };
    }
  }
  return { value: "unknown", confidence: 0.2 };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

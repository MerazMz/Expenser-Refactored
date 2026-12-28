/**
 * Category assignment for imported transactions.
 *
 * Combines a built-in keyword table with per-user learned overrides
 * (populated by the learning store). Pure and side-effect free so the
 * classification table can be unit tested and later expanded.
 */

import type { TransactionCategory } from "./types";

export interface CategorySuggestion {
  category: TransactionCategory;
  /** 0..1 — how strongly the evidence supports this category. */
  confidence: number;
  /** Where the suggestion came from, useful for debugging and tests. */
  origin: "learned" | "keyword" | "default";
}

/**
 * Keyword → category table. Order matters: earlier entries win on ties.
 * Keys are matched as substrings against the lower-cased text blob
 * (counterparty + note + raw share text).
 */
const KEYWORD_RULES: [TransactionCategory, string[]][] = [
  [
    "Food & Drinks",
    [
      "restaurant", "cafe", "coffee", "chai", "tea", "food", "kitchen", "swiggy",
      "zomato", "dominos", "pizza", "burger", "mcdonald", "kfc", "starbucks",
      "bar", "brewery", "bakery", "juice", "ice cream", "dhaba", "hotel ",
      "eatery", "canteen", "mess", "tiffin", "biryani", "rolls", "momos",
    ],
  ],
  [
    "Groceries",
    [
      "grocery", "groceries", "supermarket", "dmart", "bigbasket", "blinkit",
      "zepto", "instamart", "swiggy instamart", "jio mart", "jiomart",
      "more supermarket", "vegetable", "kirana", "vegetables", "fruits", "milk",
      "dairy", "reliance fresh", "star bazaar", "nature's basket",
    ],
  ],
  [
    "Transport",
    [
      "ola", "uber", "rapido", "metro", "irctc", "railway", "redbus", "fuel",
      "petrol", "diesel", "hp petro", "indian oil", "shell", "bpcl", "iocl",
      "parking", "toll", "fastag", "auto fare", "cab", "taxi", "flight",
      "indigo", "vistara", "air india", "spicejet", "makemytrip", "goibibo",
    ],
  ],
  [
    "Bills & Recharge",
    [
      "electricity", "water bill", "gas", "piped gas", "bill payment", "recharge",
      "mobile recharge", "airtel", "jio", "vi ", "vodafone", "bsnl", "broadband",
      "wifi", "act fibernet", "dth", "tata play", "sun direct", "insurance",
      "lic ", "emi", "credit card bill", "fastag recharge", "property tax",
    ],
  ],
  [
    "Shopping",
    [
      "amazon", "flipkart", "myntra", "ajio", "meesho", "nykaa", "shopping",
      "mall", "decathlon", "croma", "reliance digital", "vijay sales",
      "lifestyle", "zara", "h&m", "ikea", "pepperfry", "urban ladder",
      "tata cliq", "firstcry", "book store", "samsung", "apple store",
    ],
  ],
  [
    "Health",
    [
      "pharmacy", "pharmeasy", "apollo", "1mg", "netmeds", "hospital", "clinic",
      "doctor", "dentist", "medical", "diagnostic", "lab test", "dr lal",
      "thyrocare", "health", "medicine", "gym", "fitness", "cult.fit", "anytime fitness",
    ],
  ],
  [
    "Entertainment",
    [
      "netflix", "spotify", "prime video", "hotstar", "jiocinema", "youtube",
      "movie", "pvr", "inox", "bookmyshow", "cinema", "game", "steam", "playstation",
      "xbox", "dream11", "fantasy", "concert", "event", "ticket", "zomato district",
    ],
  ],
  [
    "Rent",
    ["rent", "maintenance", "society", "housing", "landlord", "broker", "deposit "],
  ],
  [
    "Transfers",
    [
      "transfer", "sent to self", "self account", "friend", "split", "settle up",
      "lent", "borrowed", "repay", "returned money",
    ],
  ],
];

/** How many keyword hits are needed before a keyword match is confident. */
const KEYWORD_CONFIDENCE_SINGLE = 0.65;
const KEYWORD_CONFIDENCE_MULTI = 0.85;

/**
 * Suggest a category from raw share text plus the counterparty display name.
 * `learned` (when provided) always wins — it reflects this specific user's
 * own correction history, which beats generic keyword tables.
 */
export function suggestCategory(
  input: { text: string; counterparty?: string; merchantKey?: string },
  learned?: { category: string; uses: number } | null
): CategorySuggestion {
  if (learned?.category) {
    const confidence = learned.uses >= 3 ? 0.95 : learned.uses === 2 ? 0.85 : 0.7;
    return { category: learned.category as TransactionCategory, confidence, origin: "learned" };
  }

  const blob = `${input.counterparty ?? ""} ${input.text}`.toLowerCase();

  let best: { category: TransactionCategory; hits: number } | null = null;
  for (const [category, keywords] of KEYWORD_RULES) {
    let hits = 0;
    for (const keyword of keywords) {
      if (blob.includes(keyword)) hits++;
    }
    if (hits > 0 && (!best || hits > best.hits)) {
      best = { category, hits };
    }
  }

  if (best) {
    return {
      category: best.category,
      confidence: best.hits >= 2 ? KEYWORD_CONFIDENCE_MULTI : KEYWORD_CONFIDENCE_SINGLE,
      origin: "keyword",
    };
  }

  return { category: "Other", confidence: 0.3, origin: "default" };
}

/**
 * Compose the human-readable note fragment that gets appended to the daily
 * expense note and stored on the transaction row.
 *
 *   spent:    "Blue Tokai ₹120"
 *   received: "+ ₹500 from Rahul"
 */
export function composeNoteFragment(input: {
  direction: "spent" | "received";
  amount: number;
  counterparty?: string;
  category?: string;
}): string {
  const amountLabel = formatAmountLabel(input.amount);
  if (input.direction === "received") {
    return input.counterparty
      ? `+ ${amountLabel} from ${input.counterparty}`
      : `+ ${amountLabel} received`;
  }
  return input.counterparty
    ? `${input.counterparty} ${amountLabel}`
    : `${input.category ? `${input.category} ` : ""}${amountLabel}`;
}

/** Compact, locale-stable amount label: 1250.5 → "₹1,250.50", 120 → "₹120". */
export function formatAmountLabel(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  const formatted = rounded.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `₹${formatted}`;
}

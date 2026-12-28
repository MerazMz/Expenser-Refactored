import {
  fingerprintOf,
  findDuplicate,
  findDuplicateForParsed,
  DUPLICATE_WINDOW_MS,
} from "../src/transactions/dedupe";
import { parseTransactionText } from "../src/transactions/textParser";

const NOW = new Date(2024, 11, 25, 18, 0, 0);

function row(overrides: Partial<Parameters<typeof fingerprintOf>[0]> & Record<string, unknown>) {
  return {
    fingerprint: "",
    amount: 0,
    direction: "spent",
    occurredAt: "",
    counterparty: "",
    ...overrides,
  } as {
    fingerprint: string;
    amount: number;
    direction: string;
    occurredAt: string;
    counterparty: string;
  };
}

describe("fingerprintOf", () => {
  test("is deterministic for the same payment", () => {
    const a = fingerprintOf({ counterparty: "Blue Tokai", amount: 120, date: "2024-12-25", direction: "spent" });
    const b = fingerprintOf({ counterparty: "BLUE TOKAI", amount: 120, date: "2024-12-25", direction: "spent" });
    expect(a).toBe(b);
  });

  test("differs when amount, day, direction or merchant differ", () => {
    const base = { counterparty: "X", amount: 100, date: "2024-12-25", direction: "spent" as const };
    expect(fingerprintOf(base)).not.toBe(fingerprintOf({ ...base, amount: 101 }));
    expect(fingerprintOf(base)).not.toBe(fingerprintOf({ ...base, date: "2024-12-24" }));
    expect(fingerprintOf(base)).not.toBe(fingerprintOf({ ...base, direction: "received" }));
    expect(fingerprintOf(base)).not.toBe(fingerprintOf({ ...base, counterparty: "Y" }));
  });
});

describe("findDuplicate", () => {
  const existing = [
    row({
      fingerprint: "blue tokai|12000|2024-12-25|spent",
      amount: 120,
      direction: "spent",
      occurredAt: "2024-12-25T10:30:00.000Z",
      counterparty: "Blue Tokai",
    }),
  ];

  test("matches identical fingerprint", () => {
    const candidate = row({
      fingerprint: "blue tokai|12000|2024-12-25|spent",
      amount: 120,
      direction: "spent",
      occurredAt: "2024-12-25T10:35:00.000Z",
      counterparty: "Blue Tokai",
    });
    expect(findDuplicate(candidate, existing)).toBe(existing[0]);
  });

  test("matches fuzzy merchant within the window", () => {
    const candidate = row({
      fingerprint: "blue tokai coffee roasters|12000|2024-12-25|spent",
      amount: 120,
      direction: "spent",
      occurredAt: "2024-12-25T15:00:00.000Z",
      counterparty: "Blue Tokai Coffee Roasters",
    });
    expect(findDuplicate(candidate, existing)).toBe(existing[0]);
  });

  test("rejects different amounts", () => {
    const candidate = row({
      fingerprint: "blue tokai|13000|2024-12-25|spent",
      amount: 130,
      direction: "spent",
      occurredAt: "2024-12-25T15:00:00.000Z",
      counterparty: "Blue Tokai",
    });
    expect(findDuplicate(candidate, existing)).toBeNull();
  });

  test("rejects outside the time window", () => {
    const candidate = row({
      fingerprint: "blue tokai|12000|2024-12-27|spent",
      amount: 120,
      direction: "spent",
      occurredAt: new Date(Date.parse(existing[0].occurredAt) + DUPLICATE_WINDOW_MS + 1).toISOString(),
      counterparty: "Blue Tokai",
    });
    expect(findDuplicate(candidate, existing)).toBeNull();
  });

  test("rejects different direction", () => {
    const candidate = row({
      fingerprint: "blue tokai|12000|2024-12-25|received",
      amount: 120,
      direction: "received",
      occurredAt: "2024-12-25T10:35:00.000Z",
      counterparty: "Blue Tokai",
    });
    expect(findDuplicate(candidate, existing)).toBeNull();
  });
});

describe("findDuplicateForParsed", () => {
  test("flags a re-shared confirmation text", () => {
    const text = "Payment Successful!\nYou have paid ₹250.00 to CCD Cyberspace.\nUPI Transaction ID: 4235";
    const parsed = parseTransactionText(text, { now: NOW });

    const existing = [
      row({
        fingerprint: fingerprintOf({
          merchantKey: "ccd cyberspace",
          amount: 250,
          date: "2024-12-25",
          direction: "spent",
        }),
        amount: 250,
        direction: "spent",
        occurredAt: "2024-12-25T09:00:00.000Z",
        counterparty: "CCD Cyberspace",
      }),
    ];

    expect(findDuplicateForParsed(parsed, existing)).toBe(existing[0]);
  });

  test("returns null for a fresh payment", () => {
    const parsed = parseTransactionText("Paid ₹80 to Chaayos today", { now: NOW });
    expect(findDuplicateForParsed(parsed, [])).toBeNull();
  });
});

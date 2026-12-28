import {
  parseTransactionText,
  normalizeMerchantKey,
  toLocalDateKey,
} from "../src/transactions/textParser";

// Fixed reference clock: Wed, 25 Dec 2024, 18:00 local.
const NOW = new Date(2024, 11, 25, 18, 0, 0);

describe("parseTransactionText — spent shares", () => {
  test("PhonePe payment-success share card", () => {
    const text = [
      "Payment Successful!",
      "You have paid ₹250.00 to CCD Cyberspace.",
      "Tue, 24 Dec 2024, 10:30 AM",
      "UPI Transaction ID: 423512345678",
    ].join("\n");

    const parsed = parseTransactionText(text, { now: NOW });

    expect(parsed.amount).toBe(250);
    expect(parsed.direction).toBe("spent");
    expect(parsed.counterparty).toBe("CCD Cyberspace");
    expect(parsed.date).toBe("2024-12-24");
    expect(parsed.method).toBe("upi");
    expect(parsed.confidence).toBeGreaterThanOrEqual(0.8);
    expect(parsed.merchantKey).toBe("ccd cyberspace");
  });

  test("Paytm recharge receipt", () => {
    const parsed = parseTransactionText("Paid ₹99 to Jio Recharge. Successful.", { now: NOW });

    expect(parsed.amount).toBe(99);
    expect(parsed.direction).toBe("spent");
    expect(parsed.counterparty).toBe("Jio Recharge");
  });

  test("bank debit SMS with Rs and DD-MM-YYYY", () => {
    const parsed = parseTransactionText(
      "Rs 1,250.50 debited from a/c XX1234 on 24-12-2024 10:30 towards Amazon Pay India",
      { now: NOW }
    );

    expect(parsed.amount).toBe(1250.5);
    expect(parsed.direction).toBe("spent");
    expect(parsed.date).toBe("2024-12-24");
    expect(new Date(parsed.occurredAt!).getHours()).toBe(10);
  });

  test("comma-grouped amount with paise", () => {
    const parsed = parseTransactionText("You paid ₹12,480.75 to Croma", { now: NOW });
    expect(parsed.amount).toBe(12480.75);
  });

  test("sent to a UPI handle becomes a name", () => {
    const parsed = parseTransactionText("₹150 sent to rahul.sharma@okhdfcbank via UPI", {
      now: NOW,
    });

    expect(parsed.amount).toBe(150);
    expect(parsed.direction).toBe("spent");
    expect(parsed.counterparty).toBe("Rahul Sharma");
    expect(parsed.method).toBe("upi");
  });
});

describe("parseTransactionText — received shares", () => {
  test("GPay received share", () => {
    const parsed = parseTransactionText("You received ₹500.00 from Rahul Sharma\nToday, 8:45 PM", {
      now: NOW,
    });

    expect(parsed.amount).toBe(500);
    expect(parsed.direction).toBe("received");
    expect(parsed.counterparty).toBe("Rahul Sharma");
    expect(parsed.date).toBe(toLocalDateKey(NOW));
    expect(new Date(parsed.occurredAt!).getHours()).toBe(20);
  });

  test("bank credit SMS", () => {
    const parsed = parseTransactionText(
      "Rs 5,000 credited to your account 0034XXXX from ACME PVT LTD on 20 Dec",
      { now: NOW }
    );

    expect(parsed.amount).toBe(5000);
    expect(parsed.direction).toBe("received");
    expect(parsed.counterparty).toBe("Acme Pvt Ltd");
    expect(parsed.date).toBe("2024-12-20");
  });

  test("cashback counts as received", () => {
    const parsed = parseTransactionText("Cashback of Rs 25 credited to your wallet", { now: NOW });
    expect(parsed.direction).toBe("received");
    expect(parsed.amount).toBe(25);
  });
});

describe("parseTransactionText — confidence and edge cases", () => {
  test("unrelated text is not recognized", () => {
    const parsed = parseTransactionText("Morning stuff 250 hahaha", { now: NOW });
    expect(parsed.amount).toBeUndefined();
    expect(parsed.confidence).toBeLessThanOrEqual(0.2);
  });

  test("bare years are not treated as amounts", () => {
    const parsed = parseTransactionText("Payment made in 2024 completed", { now: NOW });
    expect(parsed.amount).toBeUndefined();
  });

  test("currency-qualified year-like values still count", () => {
    const parsed = parseTransactionText("You have paid ₹2024 to Skydiving Club", { now: NOW });
    expect(parsed.amount).toBe(2024);
  });

  test("ambiguous direction lowers confidence", () => {
    const parsed = parseTransactionText("₹500 reference credited paid", { now: NOW });
    expect(parsed.direction).toBeDefined();
    expect(parsed.confidence).toBeLessThan(0.75);
  });

  test("screenshot-style labeled To line", () => {
    const text = ["Paid successfully", "To: Blue Tokai Coffee", "₹120.00", "UPI"].join("\n");
    const parsed = parseTransactionText(text, { now: NOW });

    expect(parsed.counterparty).toBe("Blue Tokai Coffee");
    expect(parsed.amount).toBe(120);
    expect(parsed.direction).toBe("spent");
  });
});

describe("normalizeMerchantKey", () => {
  test("strips legal suffixes, punctuation and casing", () => {
    expect(normalizeMerchantKey("Blue Tokai Coffee Roasters Pvt. Ltd.")).toBe(
      "blue tokai coffee roasters"
    );
    expect(normalizeMerchantKey("  SWIGGY  ")).toBe("swiggy");
    expect(normalizeMerchantKey("Rahul Sharma!")).toBe("rahul sharma");
  });
});

describe("date resolution", () => {
  test("today/yesterday resolve against the reference clock", () => {
    const today = parseTransactionText("Paid ₹50 to Chaayos today", { now: NOW });
    const yesterday = parseTransactionText("Paid ₹50 to Chaayos yesterday", { now: NOW });

    expect(today.date).toBe("2024-12-25");
    expect(yesterday.date).toBe("2024-12-24");
  });

  test("two-digit years map to the right century", () => {
    const parsed = parseTransactionText("Rs 99 debited on 05-06-23", { now: NOW });
    expect(parsed.date).toBe("2023-06-05");
  });

  test("future month-day without a year rolls back a year", () => {
    const parsed = parseTransactionText("Paid ₹300 to Air India on 5 Jan", { now: NOW });
    expect(parsed.date).toBe("2024-01-05");
  });
});

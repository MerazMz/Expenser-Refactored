import { suggestCategory, composeNoteFragment, formatAmountLabel } from "../src/transactions/categoryModel";

describe("suggestCategory", () => {
  test("learned preference wins over keywords", () => {
    const result = suggestCategory(
      { text: "Paid ₹250 to Swiggy" },
      { category: "Entertainment", uses: 4 }
    );
    expect(result.category).toBe("Entertainment");
    expect(result.origin).toBe("learned");
    expect(result.confidence).toBeGreaterThanOrEqual(0.9);
  });

  test("keyword match: food delivery", () => {
    const result = suggestCategory({ text: "You have paid ₹250.00 to Swiggy" });
    expect(result.category).toBe("Food & Drinks");
    expect(result.origin).toBe("keyword");
  });

  test("keyword match uses counterparty too", () => {
    const result = suggestCategory({ text: "Paid ₹80", counterparty: "Ola Cabs" });
    expect(result.category).toBe("Transport");
  });

  test("multiple keyword hits are more confident", () => {
    const single = suggestCategory({ text: "Paid to Cafe" });
    const multi = suggestCategory({ text: "Cafe coffee day restaurant order" });
    expect(multi.confidence).toBeGreaterThan(single.confidence);
  });

  test("falls back to Other", () => {
    const result = suggestCategory({ text: "Paid ₹50 to Someone" });
    expect(result.category).toBe("Other");
    expect(result.origin).toBe("default");
  });
});

describe("composeNoteFragment", () => {
  test("spent fragment is merchant-first", () => {
    expect(
      composeNoteFragment({ direction: "spent", amount: 120, counterparty: "Blue Tokai" })
    ).toBe("Blue Tokai ₹120");
  });

  test("received fragment is signed", () => {
    expect(
      composeNoteFragment({ direction: "received", amount: 500, counterparty: "Rahul" })
    ).toBe("+ ₹500 from Rahul");
  });

  test("falls back to category when no counterparty", () => {
    expect(composeNoteFragment({ direction: "spent", amount: 50, category: "Transport" })).toBe(
      "Transport ₹50"
    );
  });
});

describe("formatAmountLabel", () => {
  test("Indian digit grouping", () => {
    expect(formatAmountLabel(1250.5)).toBe("₹1,250.50");
    expect(formatAmountLabel(120)).toBe("₹120");
    expect(formatAmountLabel(12480.75)).toBe("₹12,480.75");
  });
});

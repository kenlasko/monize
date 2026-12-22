import { describe, expect, it } from "vitest";
import {
  transactionEntryChoices,
  transactionEntryPrefill,
} from "./shared-entry-transaction";
import { canLinkSharedExpense, isOwnTransaction } from "./shared-link";
import { TransactionStatus, type Transaction } from "@/types/transaction";

const row = (patch: Partial<Transaction> = {}): Transaction =>
  ({
    id: "row",
    userId: "owner",
    accountId: "account",
    transactionDate: "2026-10-25",
    amount: -98.1,
    currencyCode: "USD",
    originalAmount: null,
    originalCurrencyCode: null,
    payee: null,
    payeeName: "Harbour restaurant",
    description: "Private memo about the night",
    category: { id: "cat", name: "Meals" },
    tags: [{ id: "tag", name: "trip" }],
    attachmentCount: 2,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    ...patch,
  }) as unknown as Transaction;

const group = { myParticipantId: "me" };

describe("transactionEntryPrefill", () => {
  it("opens with the original amount and currency of a foreign row (example 9)", () => {
    const { values, amountLeftEmpty } = transactionEntryPrefill(
      row({ originalAmount: -90, originalCurrencyCode: "EUR" }),
      "EXPENSE",
      group,
    );
    expect(amountLeftEmpty).toBeNull();
    expect(values).toEqual({
      type: "EXPENSE",
      amount: "90",
      currencyCode: "EUR",
      date: "2026-10-25",
      title: "Harbour restaurant",
      contributions: [{ participantId: "me", value: "90" }],
    });
  });

  it("never copies the note, tags, category or attachments", () => {
    const { values } = transactionEntryPrefill(row(), "EXPENSE", group);
    expect(JSON.stringify(values)).not.toMatch(/memo|trip|Meals|cat|tag|attach/);
    expect(values).not.toHaveProperty("note");
    expect(values).not.toHaveProperty("categoryLabel");
  });

  it("never cuts the title through the middle of a character", () => {
    const description = `${"b".repeat(119)}\u{1F600}`;
    expect(
      transactionEntryPrefill(
        row({ payeeName: null, description }),
        "EXPENSE",
        group,
      ).values.title,
    ).toBe("b".repeat(119));
  });

  it("titles from the payee record, then the description, cut to 120", () => {
    expect(
      transactionEntryPrefill(
        row({ payee: { name: "Cafe" } as never }),
        "EXPENSE",
        group,
      ).values.title,
    ).toBe("Cafe");
    expect(
      transactionEntryPrefill(
        row({ payeeName: null, description: `a\n${"b".repeat(200)}` }),
        "EXPENSE",
        group,
      ).values.title,
    ).toBe(`a ${"b".repeat(118)}`);
    expect(
      transactionEntryPrefill(
        row({ payeeName: null, description: null }),
        "EXPENSE",
        group,
      ).values,
    ).not.toHaveProperty("title");
  });

  it("leaves an amount with more than four decimals empty, never rounded", () => {
    const { values, amountLeftEmpty } = transactionEntryPrefill(
      row({ amount: -0.12345678, currencyCode: "BTC" }),
      "EXPENSE",
      group,
    );
    expect(amountLeftEmpty).toBe("precision");
    expect(values.amount).toBe("");
    expect(values.contributions).toEqual([{ participantId: "me", value: "" }]);
  });

  it("keeps four decimals and large figures exactly", () => {
    expect(
      transactionEntryPrefill(row({ amount: -0.1234 }), "EXPENSE", group).values
        .amount,
    ).toBe("0.1234");
    expect(
      transactionEntryPrefill(
        row({ amount: -999999999999.1234 }),
        "EXPENSE",
        group,
      ).values.amount,
    ).toBe("999999999999.1234");
  });

  it("puts the reader on the sending side of a payment and receiving side of a deposit", () => {
    expect(
      transactionEntryPrefill(row(), "REPAYMENT", group).values,
    ).toMatchObject({ fromParticipantId: "me", toParticipantId: "" });
    const deposit = transactionEntryPrefill(
      row({ amount: 100 }),
      "REPAYMENT",
      group,
    ).values;
    expect(deposit).toMatchObject({
      fromParticipantId: "",
      toParticipantId: "me",
      amount: "100",
    });
    expect(deposit).not.toHaveProperty("contributions");
    expect(
      transactionEntryPrefill(row({ amount: 100 }), "INCOME", group).values
        .contributions,
    ).toEqual([{ participantId: "me", value: "100" }]);
  });

  it("offers choices by direction", () => {
    expect(transactionEntryChoices(-1)).toEqual(["EXPENSE", "REPAYMENT"]);
    expect(transactionEntryChoices(1)).toEqual([
      "REPAYMENT",
      "INCOME",
      "REFUND",
    ]);
  });

  it("records a refund in the expense's currency, leaving the amount when it differs", () => {
    const same = transactionEntryPrefill(row({ amount: 20 }), "REFUND", group, {
      currencyCode: "USD",
    });
    expect(same.values.amount).toBe("20");
    const other = transactionEntryPrefill(row({ amount: 20 }), "REFUND", group, {
      currencyCode: "EUR",
    });
    expect(other.amountLeftEmpty).toBe("currency");
    expect(other.values).toMatchObject({ amount: "", currencyCode: "EUR" });
  });
});

describe("shared link eligibility", () => {
  it("is the reader's own row, outside a delegate session", () => {
    expect(isOwnTransaction(row(), "owner", null)).toBe(true);
    expect(isOwnTransaction(row(), "other", null)).toBe(false);
    expect(isOwnTransaction(row(), "owner", "other")).toBe(false);
    expect(isOwnTransaction(row(), null, null)).toBe(true);
  });

  it("allows a reconciled, split or foreign row", () => {
    for (const patch of [
      { status: TransactionStatus.RECONCILED },
      { isSplit: true },
      { originalAmount: -90, originalCurrencyCode: "EUR" },
    ])
      expect(canLinkSharedExpense(row(patch), "owner", null)).toBe(true);
  });

  it.each([
    ["a transfer", { isTransfer: true }],
    ["an investment row", { linkedInvestmentTransactionId: "inv" }],
    ["a split line", { parentTransactionId: "parent" }],
    ["a void row", { status: TransactionStatus.VOID }],
    ["a booked row", { sharedExpensePostingId: "posting" }],
    ["a zero row", { amount: 0 }],
    [
      "a linked row",
      {
        sharedLink: { id: "l", groupId: "g", entryId: "e", title: "Dinner" },
      },
    ],
  ])("refuses %s", (_name, patch) => {
    expect(
      canLinkSharedExpense(row(patch as Partial<Transaction>), "owner", null),
    ).toBe(false);
  });
});

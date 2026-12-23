import { describe, expect, it } from "vitest";
import { TransactionStatus } from "@/types/transaction";
import { createEmptySplits } from "./split-rows";
import { newEntryHoldsWork, type NewEntryFields } from "./new-entry-work";

const presets = {
  accountId: "acc-1",
  date: "2026-12-23",
  payeeName: "Grocer",
  categoryIds: ["cat-preset", undefined, null],
};
const blank: NewEntryFields = {
  accountId: "acc-1",
  date: "2026-12-23",
  payeeName: "Grocer",
  categoryId: "cat-preset",
  status: TransactionStatus.UNRECONCILED,
  tagIds: [],
  splits: [],
  transferToAccountId: "",
  transferPayeeName: "",
  stagedFileCount: 0,
};
const [emptySplit] = createEmptySplits(0, "CAD");

describe("newEntryHoldsWork", () => {
  it.each<[string, Partial<NewEntryFields>]>([
    ["only what the form opened with", {}],
    ["no category", { categoryId: "" }],
    ["an amount of zero", { amount: 0, foreignAmount: 0 }],
    ["emptied text fields", { description: "", referenceNumber: "" }],
    [
      "the empty lines Split opens with",
      { splits: createEmptySplits(0, "CAD") },
    ],
  ])("is false for %s", (_name, change) => {
    expect(newEntryHoldsWork({ ...blank, ...change }, presets)).toBe(false);
  });

  it.each<[string, Partial<NewEntryFields>]>([
    ["an amount", { amount: -5 }],
    ["a foreign amount with no rate yet", { foreignAmount: 5 }],
    ["a description", { description: "x" }],
    ["a reference number", { referenceNumber: "12" }],
    ["another payee", { payeeName: "Baker" }],
    ["a cleared payee", { payeeName: undefined }],
    ["another category", { categoryId: "cat-2" }],
    ["another account", { accountId: "acc-2" }],
    ["another date", { date: "2026-12-01" }],
    ["another status", { status: TransactionStatus.CLEARED }],
    ["a tag", { tagIds: ["tag-1"] }],
    [
      "a split line with a category",
      { splits: [{ ...emptySplit, categoryId: "cat-2" }] },
    ],
    [
      "a split line with an amount",
      { splits: [{ ...emptySplit, amount: -1 }] },
    ],
    ["a split line with a memo", { splits: [{ ...emptySplit, memo: "x" }] }],
    [
      "a split line with a tag",
      { splits: [{ ...emptySplit, tagIds: ["tag-1"] }] },
    ],
    [
      "a transfer split line",
      { splits: [{ ...emptySplit, splitType: "transfer" }] },
    ],
    ["a transfer account", { transferToAccountId: "acc-2" }],
    ["a received amount", { transferTargetAmount: 5 }],
    ["a transfer payee", { transferPayeeName: "Bank" }],
    ["a staged file", { stagedFileCount: 1 }],
  ])("is true for %s", (_name, change) => {
    expect(newEntryHoldsWork({ ...blank, ...change }, presets)).toBe(true);
  });
});

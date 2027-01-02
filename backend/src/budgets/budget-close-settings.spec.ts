import { closeSettingsOf, parseCloseSettings } from "./budget-close-settings";
import { Budget } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";

const LINE = "11111111-1111-4111-8111-111111111111";
const INCOME = "22222222-2222-4222-8222-222222222222";
const CATEGORY = "33333333-3333-4333-8333-333333333333";
const ACCOUNT = "44444444-4444-4444-8444-444444444444";
const BUCKET = "55555555-5555-4555-8555-555555555555";

const budget = {
  incomeLinked: true,
  config: { excludedAccountIds: [ACCOUNT], transfersInAsIncome: true },
  categories: [
    {
      id: LINE,
      categoryId: CATEGORY,
      transferAccountId: null,
      isTransfer: false,
      isIncome: false,
      isFloat: false,
      includeSubcategories: true,
      // NUMERIC columns can arrive as strings.
      amount: "12.5" as unknown as number,
      rolloverType: RolloverType.QUARTERLY,
      rolloverCap: "40" as unknown as number,
      bucketId: BUCKET,
    },
    {
      id: INCOME,
      categoryId: null,
      transferAccountId: ACCOUNT,
      isTransfer: true,
      isIncome: true,
      amount: 100,
      rolloverType: RolloverType.NONE,
      rolloverCap: null,
    },
  ] as BudgetCategory[],
} as Budget;

const settings = closeSettingsOf(budget, new Set([LINE]), [
  { id: BUCKET, carryOver: true, carryCap: "25" as unknown as number },
]);
const stored = () => JSON.parse(JSON.stringify(settings));

describe("closeSettingsOf", () => {
  it("records what a close counted with, as numbers", () => {
    expect(settings).toEqual({
      incomeLinked: true,
      excludedAccountIds: [ACCOUNT],
      transfersInAsIncome: true,
      lines: [
        {
          id: LINE,
          categoryId: CATEGORY,
          transferAccountId: null,
          isTransfer: false,
          isIncome: false,
          isFloat: false,
          includeSubcategories: true,
          amount: 12.5,
          rolloverType: RolloverType.QUARTERLY,
          rolloverCap: 40,
          bucketId: BUCKET,
          counted: true,
          transferFunding: false,
        },
        {
          id: INCOME,
          categoryId: null,
          transferAccountId: ACCOUNT,
          isTransfer: true,
          isIncome: true,
          isFloat: false,
          includeSubcategories: false,
          amount: 100,
          rolloverType: RolloverType.NONE,
          rolloverCap: null,
          bucketId: null,
          counted: false,
          transferFunding: true,
        },
      ],
      buckets: [{ id: BUCKET, carryOver: true, carryCap: 25 }],
    });
  });
});

describe("parseCloseSettings", () => {
  it("reads back what a close stored", () => {
    expect(parseCloseSettings(stored())).toEqual(settings);
  });

  it.each<[string, (s: any) => unknown]>([
    ["nothing", () => null],
    ["an array", () => []],
    ["a missing switch", (s) => ({ ...s, transfersInAsIncome: undefined })],
    ["a bad account id", (s) => ({ ...s, excludedAccountIds: ["x' OR 1=1"] })],
    ["lines that are no list", (s) => ({ ...s, lines: {} })],
    [
      "a line without an id",
      (s) => ({ ...s, lines: [{ ...s.lines[0], id: 1 }] }),
    ],
    [
      "an unknown rollover type",
      (s) => ({ ...s, lines: [{ ...s.lines[0], rolloverType: "WEEKLY" }] }),
    ],
    [
      "an amount that is no number",
      (s) => ({ ...s, lines: [{ ...s.lines[0], amount: "12" }] }),
    ],
    [
      "a bucket without its switch",
      (s) => ({ ...s, buckets: [{ id: BUCKET, carryCap: null }] }),
    ],
  ])("reads %s as no settings", (_name, change) => {
    expect(parseCloseSettings(change(stored()))).toBeNull();
  });
});

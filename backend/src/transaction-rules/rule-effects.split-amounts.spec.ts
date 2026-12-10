import { RuleAction } from "./rule-action.types";
import {
  PlannableRule,
  RulePlanContext,
  planRuleEffects,
} from "./rule-effects";
import { RuleFactsInput, buildRuleFacts } from "./rule-facts";

/**
 * A `split` whose parts are fixed amounts or percentages of the row (spec
 * `docs/specs/transaction-rules-structural-actions.md` section 3.4): no
 * capture is needed, the parts take the row's sign, a percentage is rounded
 * at the row currency's places and the parts always add up to the row.
 */
const OWN = "00000000-0000-4000-8000-000000000001";
const SAVINGS = "00000000-0000-4000-8000-000000000003";
const CAT_A = "00000000-0000-4000-8000-0000000000c1";
const CAT_B = "00000000-0000-4000-8000-0000000000c2";
const CAT_C = "00000000-0000-4000-8000-0000000000c3";

const ACCOUNTS: RulePlanContext["accounts"] = new Map([
  [SAVINGS, { currencyCode: "USD" }],
]);

const row = (over: Partial<RuleFactsInput> = {}) =>
  buildRuleFacts({
    accountId: OWN,
    currencyCode: "USD",
    amount: -150,
    isTransfer: false,
    payeeId: null,
    payeeText: "INSURANCE CO",
    categoryId: null,
    description: null,
    tagIds: [],
    hasSplits: false,
    transactionDate: "2026-10-05",
    status: "UNRECONCILED",
    ...over,
  });

const splitOf = (amounts: string[]): RuleAction =>
  ({
    type: "split",
    parts: amounts.map((amount, i) => ({
      amount,
      categoryId: [CAT_A, CAT_B, CAT_C][i],
    })),
  }) as unknown as RuleAction;

const rule = (actions: RuleAction[]): PlannableRule => ({
  id: "r1",
  enabled: true,
  stopProcessing: false,
  condition: {
    all: [{ field: "payeeText", op: "contains", value: "INSURANCE" }],
  },
  actions,
});

const plan = (
  amounts: string[],
  input: Partial<RuleFactsInput> = {},
  context: RulePlanContext = {
    accounts: ACCOUNTS,
    currencyPlaces: new Map([["USD", 2]]),
  },
) => planRuleEffects(row(input), [rule([splitOf(amounts)])], context);

const amounts = (effects: ReturnType<typeof plan>) =>
  effects.changes.structure?.kind === "split"
    ? effects.changes.structure.parts.map((p) => p.amount)
    : undefined;

const skippedReasons = (effects: ReturnType<typeof plan>): string[] =>
  effects.trace.flatMap((t) => t.skipped.map((s) => s.reason));

describe("planRuleEffects: split by fixed amounts", () => {
  it("gives fixed parts the row's sign and the rest what they leave", () => {
    expect(amounts(plan(["100", "30", "rest"]))).toEqual([-100, -30, -20]);
  });

  it("gives an income's fixed parts a positive sign", () => {
    expect(amounts(plan(["100", "rest"], { amount: 150 }))).toEqual([100, 50]);
  });

  it("plans fixed parts that add up to the row without a rest part", () => {
    expect(amounts(plan(["100", "50"]))).toEqual([-100, -50]);
  });

  it("refuses fixed parts that do not add up to the row", () => {
    const effects = plan(["100", "40"]);
    expect(effects.changes.structure).toBeUndefined();
    expect(skippedReasons(effects)).toEqual(["split_sum_mismatch"]);
  });

  it("refuses fixed parts over the row's amount beside a rest part", () => {
    const effects = plan(["100", "60", "rest"]);
    expect(skippedReasons(effects)).toEqual(["split_sum_mismatch"]);
  });

  it("drops a rest part left with nothing", () => {
    expect(amounts(plan(["100", "50", "rest"]))).toEqual([-100, -50]);
  });
});

describe("planRuleEffects: split by percentages", () => {
  it("plans percentages of the row's amount", () => {
    expect(amounts(plan(["60%", "25%", "15%"]))).toEqual([-90, -37.5, -22.5]);
  });

  it("rounds at the row currency's places and leaves the difference to the last percentage", () => {
    expect(
      amounts(plan(["33.33%", "33.33%", "33.34%"], { amount: -100 })),
    ).toEqual([-33.33, -33.33, -33.34]);
    expect(amounts(plan(["50%", "50%"], { amount: -0.05 }))).toEqual([
      -0.03, -0.02,
    ]);
  });

  it("rounds at the currency's own places, not two", () => {
    expect(
      amounts(
        plan(
          ["50%", "50%"],
          { amount: -1001, currencyCode: "JPY" },
          {
            currencyPlaces: new Map([["JPY", 0]]),
          },
        ),
      ),
    ).toEqual([-501, -500]);
  });

  it("rounds at the column default, 2, when the places are not known", () => {
    expect(amounts(plan(["50%", "50%"], { amount: -0.05 }, {}))).toEqual([
      -0.03, -0.02,
    ]);
  });

  it("gives the rest part what percentages and fixed parts leave", () => {
    expect(amounts(plan(["10", "50%", "rest"]))).toEqual([-10, -75, -65]);
  });

  it("refuses when a fixed part and percentages exceed the row beside a rest part", () => {
    const effects = plan(["100", "50%", "rest"]);
    expect(skippedReasons(effects)).toEqual(["split_sum_mismatch"]);
  });

  it("refuses when a percentage rounds to nothing and fewer than two parts remain", () => {
    const effects = plan(["50%", "50%"], { amount: -0.01 });
    expect(skippedReasons(effects)).toEqual(["split_too_few_parts"]);
  });

  it("plans a transfer part by percentage", () => {
    const effects = planRuleEffects(
      row(),
      [
        rule([
          {
            type: "split",
            parts: [
              { amount: "20%", transferAccountId: SAVINGS },
              { amount: "rest", categoryId: CAT_A },
            ],
          } as unknown as RuleAction,
        ]),
      ],
      { accounts: ACCOUNTS, currencyPlaces: new Map([["USD", 2]]) },
    );
    expect(
      effects.changes.structure?.kind === "split" &&
        effects.changes.structure.parts.map((p) => [
          p.amount,
          p.transferAccountId ?? p.categoryId,
        ]),
    ).toEqual([
      [-30, SAVINGS],
      [-120, CAT_A],
    ]);
  });
});

describe("planRuleEffects: a part with more decimals than the row currency carries", () => {
  it("skips a fixed part past the money precision instead of planning a write that would throw", () => {
    const effects = plan(["12.12345", "rest"]);
    expect(effects.changes.structure).toBeUndefined();
    expect(skippedReasons(effects)).toEqual(["split_amount_precision"]);
  });

  it("holds a part to the fiat precision, 4, when the places are not known", () => {
    expect(skippedReasons(plan(["12.12345", "rest"], {}, {}))).toEqual([
      "split_amount_precision",
    ]);
    expect(amounts(plan(["12.1234", "rest"], {}, {}))).toEqual([
      -12.1234, -137.8766,
    ]);
  });

  it("plans a coin's eight decimals at the coin's places", () => {
    expect(
      amounts(
        plan(
          ["0.00002501", "rest"],
          { amount: -0.001, currencyCode: "BTC" },
          { currencyPlaces: new Map([["BTC", 8]]) },
        ),
      ),
    ).toEqual([-0.00002501, -0.00097499]);
  });

  it("skips a captured amount past the money precision the same way", () => {
    const effects = planRuleEffects(
      row({ payeeText: "FEE 1.123456 X" }),
      [
        {
          ...rule([
            {
              type: "split",
              parts: [
                { amount: "{fee}", categoryId: CAT_A },
                { amount: "rest", categoryId: CAT_B },
              ],
            } as unknown as RuleAction,
          ]),
          condition: {
            all: [{ field: "payeeText", op: "matches", value: "FEE {fee} X" }],
          },
        },
      ],
      { currencyPlaces: new Map([["USD", 2]]) },
    );
    expect(effects.trace[0].matched).toBe(true);
    expect(skippedReasons(effects)).toEqual(["split_amount_precision"]);
  });
});

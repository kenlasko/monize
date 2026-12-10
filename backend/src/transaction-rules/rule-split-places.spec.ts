import { EntityManager } from "typeorm";
import { RuleAction } from "./rule-action.types";
import { loadRuleSplitPlaces, rulesSplitByPercent } from "./rule-split-places";

const splitRule = (...amounts: string[]) => ({
  actions: [
    {
      type: "split",
      parts: amounts.map((amount) => ({ amount })),
    } as unknown as RuleAction,
  ],
});

const managerWith = (rows: Array<{ code: string; decimalPlaces: number }>) => {
  const find = jest.fn().mockResolvedValue(rows);
  const m = {
    getRepository: jest.fn().mockReturnValue({ find }),
  } as unknown as EntityManager;
  return { m, find };
};

describe("rulesSplitByPercent", () => {
  it("is true only for a split with a percentage part", () => {
    expect(rulesSplitByPercent([splitRule("25%", "rest")])).toBe(true);
    expect(rulesSplitByPercent([splitRule("25", "rest")])).toBe(false);
    expect(rulesSplitByPercent([splitRule("{principal}", "rest")])).toBe(false);
    expect(
      rulesSplitByPercent([
        {
          actions: [
            {
              type: "set_description",
              template: "25%",
              mode: "replace",
              onlyIfEmpty: false,
            },
          ],
        },
      ]),
    ).toBe(false);
  });
});

describe("loadRuleSplitPlaces", () => {
  it("reads nothing when no rule splits by percentage", async () => {
    const { m, find } = managerWith([]);
    await expect(
      loadRuleSplitPlaces(m, [splitRule("100", "rest")], ["USD"]),
    ).resolves.toEqual(new Map());
    expect(find).not.toHaveBeenCalled();
  });

  it("reads the places of the row currencies, by upper-case code", async () => {
    const { m, find } = managerWith([
      { code: "USD", decimalPlaces: 2 },
      { code: "JPY", decimalPlaces: 0 },
    ]);
    await expect(
      loadRuleSplitPlaces(m, [splitRule("50%", "rest")], ["usd", "JPY", null]),
    ).resolves.toEqual(
      new Map([
        ["USD", 2],
        ["JPY", 0],
      ]),
    );
    expect(find).toHaveBeenCalledTimes(1);
  });
});

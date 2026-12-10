import { EntityManager } from "typeorm";
import { RuleAction } from "./rule-action.types";
import {
  loadRuleSplitPlaces,
  rulesSplit,
  seedPlacesCache,
} from "./rule-split-places";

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
  const query = jest.fn().mockResolvedValue(
    rows.map((row) => ({
      code: row.code,
      decimal_places: row.decimalPlaces,
    })),
  );
  const m = {
    getRepository: jest.fn().mockReturnValue({ find, query }),
  } as unknown as EntityManager;
  return { m, find, query };
};

describe("rulesSplit", () => {
  it("is true for any split, whatever its part amounts, and for nothing else", () => {
    expect(rulesSplit([splitRule("25%", "rest")])).toBe(true);
    expect(rulesSplit([splitRule("25", "rest")])).toBe(true);
    expect(rulesSplit([splitRule("{principal}", "rest")])).toBe(true);
    expect(
      rulesSplit([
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
  it("reads nothing when no rule splits", async () => {
    const { m, find } = managerWith([]);
    await expect(
      loadRuleSplitPlaces(
        m,
        [{ actions: [{ type: "add_tags", tagIds: [] } as RuleAction] }],
        ["USD"],
        { lock: true },
      ),
    ).resolves.toBeUndefined();
    expect(find).not.toHaveBeenCalled();
  });

  it("reads the places of the row currencies, by upper-case code", async () => {
    const { m, find } = managerWith([
      { code: "USD", decimalPlaces: 2 },
      { code: "JPY", decimalPlaces: 0 },
    ]);
    await expect(
      loadRuleSplitPlaces(m, [splitRule("50%", "rest")], ["usd", "JPY", null], {
        lock: false,
      }),
    ).resolves.toEqual(
      new Map([
        ["USD", 2],
        ["JPY", 0],
      ]),
    );
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("reads them FOR KEY SHARE for a plan a write acts on", async () => {
    const { m, find, query } = managerWith([{ code: "USD", decimalPlaces: 2 }]);
    await expect(
      loadRuleSplitPlaces(m, [splitRule("100", "rest")], ["USD"], {
        lock: true,
      }),
    ).resolves.toEqual(new Map([["USD", 2]]));
    expect(find).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toContain("FOR KEY SHARE");
  });
});

describe("seedPlacesCache", () => {
  it("files the locked places under each code the plan asked for, found or not", () => {
    const cache = new Map<string, ReadonlyMap<string, number>>();
    const places = new Map([["USD", 2]]);
    seedPlacesCache(cache, places, ["usd", "XYZ", null]);
    expect(cache.get("USD")).toBe(places);
    expect(cache.get("XYZ")).toBe(places);
    expect(cache.size).toBe(2);
  });

  it("files nothing when the plan read no places", () => {
    const cache = new Map<string, ReadonlyMap<string, number>>();
    seedPlacesCache(cache, undefined, ["USD"]);
    expect(cache.size).toBe(0);
  });
});

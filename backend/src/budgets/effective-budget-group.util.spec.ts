import {
  effectiveBudgetGroup,
  loadEffectiveBudgetMarks,
  resolveLineGroups,
} from "./effective-budget-group.util";
import { CategoryGroup } from "./entities/budget-category.entity";
import type { EntityManager } from "typeorm";

/** A manager whose one query answers with the user's category rows. */
const managerWith = (
  rows: {
    id: string;
    parent_id: string | null;
    budget_mark: string | null;
  }[],
) => {
  const query = jest.fn().mockResolvedValue(
    rows.map((r) => ({
      ...r,
      category_group_id: null,
      group_name: null,
    })),
  );
  return { query, m: { query } as unknown as EntityManager };
};

describe("effectiveBudgetGroup (CT-6 truth table)", () => {
  it.each([
    [CategoryGroup.WANT, "NEED", CategoryGroup.WANT],
    [CategoryGroup.SAVING, null, CategoryGroup.SAVING],
    [null, "NEED", CategoryGroup.NEED],
    [null, "WANT", CategoryGroup.WANT],
    [null, "SAVING", CategoryGroup.SAVING],
    [null, "REGULAR_INCOME", null],
    [null, "IRREGULAR_INCOME", null],
    [null, null, null],
    [undefined, undefined, null],
  ] as const)("line %s with mark %s is %s", (line, mark, expected) => {
    expect(effectiveBudgetGroup(line, mark)).toBe(expected);
  });
});

describe("resolveLineGroups", () => {
  const tree = [
    { id: "grand", parent_id: null, budget_mark: "NEED" },
    { id: "parent", parent_id: "grand", budget_mark: null },
    { id: "child", parent_id: "parent", budget_mark: null },
    { id: "pay", parent_id: null, budget_mark: "REGULAR_INCOME" },
    { id: "plain", parent_id: null, budget_mark: null },
  ];

  it("inherits a mark set on the grandparent, and an explicit value wins", async () => {
    const { m, query } = managerWith(tree);
    const groups = await resolveLineGroups(m, "u1", [
      { id: "l1", categoryId: "child", categoryGroup: null },
      { id: "l2", categoryId: "child", categoryGroup: CategoryGroup.WANT },
      { id: "l3", categoryId: "pay", categoryGroup: null },
      { id: "l4", categoryId: "plain", categoryGroup: null },
      { id: "l5", categoryId: null, categoryGroup: null },
    ]);
    expect(Object.fromEntries(groups)).toEqual({
      l1: CategoryGroup.NEED,
      l2: CategoryGroup.WANT,
      l3: null,
      l4: null,
      l5: null,
    });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("reads nothing when every line names its own group or has no category", async () => {
    const { m, query } = managerWith(tree);
    await resolveLineGroups(m, "u1", [
      { id: "l1", categoryId: "child", categoryGroup: CategoryGroup.NEED },
      { id: "l2", categoryId: null, categoryGroup: null },
    ]);
    expect(query).not.toHaveBeenCalled();
    expect((await loadEffectiveBudgetMarks(m, "u1", [])).size).toBe(0);
  });
});

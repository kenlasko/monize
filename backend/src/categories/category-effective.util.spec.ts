import {
  CategoryEffectiveSource,
  loadCategoryAncestry,
  loadCategoryGroupNames,
  resolveEffectiveCategoryValues,
} from "./category-effective.util";

const node = (
  id: string,
  parentId: string | null,
  over: Partial<CategoryEffectiveSource> = {},
): CategoryEffectiveSource => ({
  id,
  parentId,
  categoryGroupId: null,
  budgetMark: null,
  ...over,
});

describe("resolveEffectiveCategoryValues", () => {
  const names = new Map([
    ["g-household", "Household"],
    ["g-kids", "Kids"],
  ]);

  it("takes the nearest ancestor's group and mark, through two ancestors", () => {
    const tree = [
      node("grand", null, {
        categoryGroupId: "g-household",
        budgetMark: "NEED",
      }),
      node("parent", "grand"),
      node("child", "parent"),
    ];

    const effective = resolveEffectiveCategoryValues(tree, names);

    expect(effective.get("child")).toEqual({
      effectiveCategoryGroupId: "g-household",
      effectiveCategoryGroupName: "Household",
      effectiveBudgetMark: "NEED",
    });
    expect(effective.get("parent")).toEqual(effective.get("child"));
  });

  it("walks group and mark separately: each stops at its own nearest value", () => {
    const tree = [
      node("grand", null, {
        categoryGroupId: "g-household",
        budgetMark: "NEED",
      }),
      node("parent", "grand", { budgetMark: "WANT" }),
      node("child", "parent", { categoryGroupId: "g-kids" }),
    ];

    const effective = resolveEffectiveCategoryValues(tree, names);

    expect(effective.get("child")).toEqual({
      effectiveCategoryGroupId: "g-kids",
      effectiveCategoryGroupName: "Kids",
      effectiveBudgetMark: "WANT",
    });
    expect(effective.get("parent")).toEqual({
      effectiveCategoryGroupId: "g-household",
      effectiveCategoryGroupName: "Household",
      effectiveBudgetMark: "WANT",
    });
  });

  it("is none for a category with no value anywhere above it", () => {
    const effective = resolveEffectiveCategoryValues(
      [node("root", null), node("leaf", "root")],
      names,
    );

    expect(effective.get("leaf")).toEqual({
      effectiveCategoryGroupId: null,
      effectiveCategoryGroupName: null,
      effectiveBudgetMark: null,
    });
  });

  it("does not depend on the order the list holds the tree in", () => {
    const tree = [
      node("child", "parent"),
      node("parent", "grand"),
      node("grand", null, { budgetMark: "SAVING" }),
    ];

    const effective = resolveEffectiveCategoryValues(tree, names);

    expect(effective.get("child")?.effectiveBudgetMark).toBe("SAVING");
  });

  it("stops at a parent outside the list and survives a cycle", () => {
    const effective = resolveEffectiveCategoryValues(
      [
        node("orphan", "missing"),
        node("a", "b"),
        node("b", "a", { budgetMark: "WANT" }),
      ],
      names,
    );

    expect(effective.get("orphan")?.effectiveBudgetMark).toBeNull();
    expect(effective.get("a")?.effectiveBudgetMark).toBe("WANT");
    expect(effective.get("b")?.effectiveBudgetMark).toBe("WANT");
  });

  it("leaves the name null for a group missing from the name map", () => {
    const effective = resolveEffectiveCategoryValues(
      [node("x", null, { categoryGroupId: "g-gone" })],
      names,
    );

    expect(effective.get("x")).toEqual({
      effectiveCategoryGroupId: "g-gone",
      effectiveCategoryGroupName: null,
      effectiveBudgetMark: null,
    });
  });
});

describe("loadCategoryGroupNames", () => {
  it("reads no names when no category names a group", async () => {
    const m = { query: jest.fn() };

    const names = await loadCategoryGroupNames(m as never, "u", [
      { categoryGroupId: null },
    ]);

    expect(names.size).toBe(0);
    expect(m.query).not.toHaveBeenCalled();
  });

  it("reads the owner's group names in one query", async () => {
    const m = { query: jest.fn().mockResolvedValue([{ id: "g", name: "G" }]) };

    const names = await loadCategoryGroupNames(m as never, "u", [
      { categoryGroupId: "g" },
      { categoryGroupId: null },
    ]);

    expect([...names]).toEqual([["g", "G"]]);
    expect(m.query).toHaveBeenCalledTimes(1);
    expect(m.query.mock.calls[0][1]).toEqual(["u"]);
  });
});

describe("loadCategoryAncestry", () => {
  it("maps the chain and the names of the groups it names", async () => {
    const m = {
      query: jest.fn().mockResolvedValue([
        {
          id: "child",
          parent_id: "parent",
          category_group_id: null,
          budget_mark: null,
          group_name: null,
        },
        {
          id: "parent",
          parent_id: null,
          category_group_id: "g",
          budget_mark: "NEED",
          group_name: "Household",
        },
      ]),
    };

    const { chain, groupNames } = await loadCategoryAncestry(
      m as never,
      "u",
      "child",
    );

    expect(chain).toEqual([
      node("child", "parent"),
      node("parent", null, { categoryGroupId: "g", budgetMark: "NEED" }),
    ]);
    expect([...groupNames]).toEqual([["g", "Household"]]);
    const [sql, params] = m.query.mock.calls[0];
    expect(sql).toMatch(/WITH RECURSIVE/);
    expect(params.slice(0, 2)).toEqual(["child", "u"]);
  });
});

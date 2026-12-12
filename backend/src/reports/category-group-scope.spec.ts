import type { CategoryEffectiveSource } from "../categories/category-effective.util";
import {
  CATEGORY_GROUP_FILTER_ID,
  categoryGroupFilterOf,
  categoryGroupFilterSql,
  categoryGroupScope,
  loadCategoryGroupScope,
  NO_CATEGORY_GROUP,
} from "./category-group-scope";

const node = (
  id: string,
  parentId: string | null,
  categoryGroupId: string | null = null,
): CategoryEffectiveSource => ({
  id,
  parentId,
  categoryGroupId,
  budgetMark: null,
});

const G_HOME = "11111111-1111-4111-8111-111111111111";
const G_KIDS = "22222222-2222-4222-8222-222222222222";

describe("categoryGroupScope", () => {
  const scope = categoryGroupScope(
    [
      node("grand", null, G_HOME),
      node("parent", "grand"),
      node("child", "parent"),
      node("own", "parent", G_KIDS),
      node("loose", null),
    ],
    new Map([
      [G_HOME, "Home"],
      [G_KIDS, "Kids"],
    ]),
  );

  it("keys a child by its grandparent's group, and its own over an ancestor's", () => {
    expect(scope.keyOf("child")).toBe(G_HOME);
    expect(scope.keyOf("parent")).toBe(G_HOME);
    expect(scope.keyOf("own")).toBe(G_KIDS);
  });

  it("keys no group, no category and an unknown category as No group", () => {
    expect(scope.keyOf("loose")).toBe(NO_CATEGORY_GROUP);
    expect(scope.keyOf(null)).toBe(NO_CATEGORY_GROUP);
    expect(scope.keyOf(undefined)).toBe(NO_CATEGORY_GROUP);
    expect(scope.keyOf("uncategorized")).toBe(NO_CATEGORY_GROUP);
  });

  it("names a group, and not No group", () => {
    expect(scope.nameOf(G_HOME)).toBe("Home");
    expect(scope.nameOf(NO_CATEGORY_GROUP)).toBeNull();
    expect(scope.nameOf("33333333-3333-4333-8333-333333333333")).toBeNull();
  });

  it("admits every category whose effective group is named", () => {
    expect(scope.filterFor([G_HOME])).toEqual({
      categoryIds: ["grand", "parent", "child"],
      includeUncategorized: false,
    });
    // The case of a pasted id does not matter.
    expect(scope.filterFor([G_KIDS.toUpperCase()])?.categoryIds).toEqual([
      "own",
    ]);
  });

  it("admits the categories with no group and the uncategorized lines under No group", () => {
    expect(scope.filterFor([NO_CATEGORY_GROUP, G_KIDS])).toEqual({
      categoryIds: ["own", "loose"],
      includeUncategorized: true,
    });
  });

  // A saved report can hold a group deleted since (no foreign key): the dead
  // id is ignored, and a filter of dead ids only is no filter at all.
  it("ignores an id that names no live group, and answers no filter when every id is dead", () => {
    const DEAD = "33333333-3333-4333-8333-333333333333";
    expect(scope.filterFor([DEAD, G_KIDS])).toEqual({
      categoryIds: ["own"],
      includeUncategorized: false,
    });
    expect(scope.filterFor([DEAD])).toBeUndefined();
    expect(scope.filterFor([DEAD, NO_CATEGORY_GROUP])).toEqual({
      categoryIds: ["loose"],
      includeUncategorized: true,
    });
  });

  it("admits nothing for a live group no category has", () => {
    const EMPTY = "44444444-4444-4444-8444-444444444444";
    const withEmpty = categoryGroupScope(
      [node("loose", null)],
      new Map([[EMPTY, "Empty"]]),
    );
    expect(withEmpty.filterFor([EMPTY])).toEqual({
      categoryIds: [],
      includeUncategorized: false,
    });
  });
});

describe("loadCategoryGroupScope", () => {
  it("reads the whole tree and its group names in one query", async () => {
    const query = jest.fn().mockResolvedValue([
      {
        id: "grand",
        parent_id: null,
        category_group_id: G_HOME,
        budget_mark: null,
        group_name: "Home",
      },
      {
        id: "child",
        parent_id: "grand",
        category_group_id: null,
        budget_mark: null,
        group_name: null,
      },
      // A group no category names: no category, but a live group.
      {
        id: null,
        parent_id: null,
        category_group_id: G_KIDS,
        budget_mark: null,
        group_name: "Kids",
      },
    ]);

    const scope = await loadCategoryGroupScope({ query } as never, "user-1");

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual(["user-1"]);
    // Every live group rides in the same statement, a group no category
    // names included, so a filter can tell an empty group from a dead one.
    expect(query.mock.calls[0][0]).toMatch(
      /UNION ALL[\s\S]*FROM category_groups g/,
    );
    expect(scope.keyOf("child")).toBe(G_HOME);
    expect(scope.nameOf(G_HOME)).toBe("Home");
    expect(scope.filterFor([G_KIDS])).toEqual({
      categoryIds: [],
      includeUncategorized: false,
    });
  });
});

describe("categoryGroupFilterSql", () => {
  it("matches the named categories", () => {
    expect(
      categoryGroupFilterSql("c.id", "$4", {
        categoryIds: ["a"],
        includeUncategorized: false,
      }),
    ).toBe("c.id = ANY($4::uuid[])");
  });

  it("adds the rows with no category under No group", () => {
    expect(
      categoryGroupFilterSql("c.id", "$4", {
        categoryIds: [],
        includeUncategorized: true,
      }),
    ).toBe("(c.id = ANY($4::uuid[]) OR c.id IS NULL)");
  });
});

describe("CATEGORY_GROUP_FILTER_ID", () => {
  it.each([G_HOME, G_HOME.toUpperCase(), "none", "NONE"])(
    "accepts %s",
    (value) => expect(CATEGORY_GROUP_FILTER_ID.test(value)).toBe(true),
  );

  it.each(["", "nothing", "uncategorized", `${G_HOME}x`, "1 OR 1=1"])(
    "refuses %s",
    (value) => expect(CATEGORY_GROUP_FILTER_ID.test(value)).toBe(false),
  );
});

describe("categoryGroupFilterOf", () => {
  const G_DEAD = "99999999-9999-4999-8999-999999999999";
  const scope = categoryGroupScope(
    [node("a", null, G_HOME), node("b", null)],
    new Map([[G_HOME, "Home"]]),
  );

  it("is no filter without ids or without a scope", () => {
    expect(categoryGroupFilterOf(undefined, scope)).toBeUndefined();
    expect(categoryGroupFilterOf(null, scope)).toBeUndefined();
    expect(categoryGroupFilterOf([], scope)).toBeUndefined();
    expect(categoryGroupFilterOf([G_HOME], undefined)).toBeUndefined();
  });

  it("is no filter when every saved id names a deleted group", () => {
    expect(categoryGroupFilterOf([G_DEAD], scope)).toBeUndefined();
    expect(categoryGroupFilterOf([G_DEAD, "not-an-id"], scope)).toBeUndefined();
  });

  it("filters on the live ids of a mixed list, ignoring the dead", () => {
    expect(categoryGroupFilterOf([G_DEAD, G_HOME], scope)).toEqual({
      categoryIds: ["a"],
      includeUncategorized: false,
    });
  });

  it("filters on No group beside a dead id", () => {
    expect(categoryGroupFilterOf([G_DEAD, NO_CATEGORY_GROUP], scope)).toEqual({
      categoryIds: ["b"],
      includeUncategorized: true,
    });
  });

  it("agrees with the scope's own filterFor", () => {
    for (const keys of [[G_DEAD], [G_DEAD, G_HOME], [G_HOME]]) {
      expect(categoryGroupFilterOf(keys, scope)).toEqual(scope.filterFor(keys));
    }
  });
});

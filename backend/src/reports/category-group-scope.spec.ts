import type { CategoryEffectiveSource } from "../categories/category-effective.util";
import {
  CATEGORY_GROUP_FILTER_ID,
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
    expect(scope.filterFor([G_KIDS.toUpperCase()]).categoryIds).toEqual([
      "own",
    ]);
  });

  it("admits the categories with no group and the uncategorized lines under No group", () => {
    expect(scope.filterFor([NO_CATEGORY_GROUP, G_KIDS])).toEqual({
      categoryIds: ["own", "loose"],
      includeUncategorized: true,
    });
  });

  it("admits nothing for a group no category has", () => {
    expect(scope.filterFor(["33333333-3333-4333-8333-333333333333"])).toEqual({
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
    ]);

    const scope = await loadCategoryGroupScope({ query } as never, "user-1");

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual(["user-1"]);
    expect(scope.keyOf("child")).toBe(G_HOME);
    expect(scope.nameOf(G_HOME)).toBe("Home");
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

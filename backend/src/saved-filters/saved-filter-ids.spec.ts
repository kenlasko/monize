import {
  isSavedFilterIdKey,
  rewriteSavedFilterRow,
  savedFilterIdLists,
  savedFilterRowIdLists,
} from "./saved-filter-ids";

describe("saved filter ids", () => {
  it.each(["payeeId", "payeeIds", "excludePayeeIds", "accountIds"])(
    "reads %s as a parameter that names records",
    (key) => expect(isSavedFilterIdKey(key)).toBe(true),
  );

  it.each(["search", "timePeriod", "statuses", "Idea", "tagKey"])(
    "reads %s as one that does not",
    (key) => expect(isSavedFilterIdKey(key)).toBe(false),
  );

  it("splits a comma-joined list of ids and leaves everything else as it was", () => {
    expect(
      savedFilterIdLists({
        payeeIds: "a, b,,c",
        tagIds: ["d", "e"],
        categoryId: "f",
        excludePayeeIds: "",
        search: "milk, bread",
        statuses: "CLEARED,PENDING",
      }),
    ).toEqual({
      payeeIds: ["a", "b", "c"],
      tagIds: ["d", "e"],
      categoryId: "f",
      excludePayeeIds: "",
      search: "milk, bread",
      statuses: "CLEARED,PENDING",
    });
  });

  it("passes through what is not a set of parameters", () => {
    expect(savedFilterIdLists(null)).toBeNull();
    expect(savedFilterIdLists(["a,b"])).toEqual(["a,b"]);
    expect(savedFilterRowIdLists("row")).toBe("row");
    expect(savedFilterRowIdLists({ id: "x" })).toEqual({ id: "x" });
  });

  it("gives a Sankey account node a new id, and leaves every other node", () => {
    const old = "6a7b8c9d-0000-4000-8000-000000000001";
    const rewrite = (row: unknown) =>
      JSON.parse(JSON.stringify(row).replaceAll(`"${old}"`, '"new"'));
    const through = (flowNode: string) =>
      rewriteSavedFilterRow(
        { id: "x", filters: { flowNode, flowAccountIds: `${old},b` } },
        rewrite,
      );
    expect(through(`account:${old.toUpperCase()}`)).toEqual({
      id: "x",
      filters: { flowNode: "account:new", flowAccountIds: ["new", "b"] },
    });
    for (const node of ["account:unlinked", "class:savings"]) {
      expect(through(node)).toMatchObject({ filters: { flowNode: node } });
    }
    expect(rewriteSavedFilterRow("row", (row) => row)).toBe("row");
  });

  it("splits them inside a row of a backup file", () => {
    expect(
      savedFilterRowIdLists({ id: "x", filters: { tagIds: "a,b" } }),
    ).toEqual({ id: "x", filters: { tagIds: ["a", "b"] } });
  });
});

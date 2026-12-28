import {
  isSavedFilterIdKey,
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

  it("splits them inside a row of a backup file", () => {
    expect(
      savedFilterRowIdLists({ id: "x", filters: { tagIds: "a,b" } }),
    ).toEqual({ id: "x", filters: { tagIds: ["a", "b"] } });
  });
});

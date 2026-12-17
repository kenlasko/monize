import { repeatedCategoryLines } from "./budget-undo";

describe("repeatedCategoryLines (#2710 M-10)", () => {
  it("restores the oldest line of a category and skips the rest", () => {
    const lines = [
      { id: "l2", categoryId: "groceries", createdAt: "2026-01-02T00:00:00Z" },
      { id: "l1", categoryId: "groceries", createdAt: "2026-01-01T00:00:00Z" },
      { id: "l3", categoryId: "groceries", createdAt: null },
      { id: "rent", categoryId: "rent", createdAt: null },
      { id: "float", categoryId: null, createdAt: null },
      { id: "transfer", categoryId: null, createdAt: null },
    ];
    expect([...repeatedCategoryLines(lines)].sort()).toEqual(["l2", "l3"]);
  });

  it("skips nothing in a snapshot without repeats", () => {
    expect(
      repeatedCategoryLines([
        { id: "a", categoryId: "x" },
        { id: "b", categoryId: "y" },
      ]).size,
    ).toBe(0);
  });
});

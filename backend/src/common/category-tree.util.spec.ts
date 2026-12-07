import { Repository } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { getAllCategoryIdsWithChildren } from "./category-tree.util";

type Row = Pick<Category, "id" | "parentId" | "categoryType">;

const rows: Row[] = [
  { id: "salary", parentId: null, categoryType: "income" },
  { id: "bonus", parentId: "salary", categoryType: "income" },
  { id: "food", parentId: null, categoryType: "expense" },
  { id: "groceries", parentId: "food", categoryType: "expense" },
  { id: "rent", parentId: null, categoryType: "expense" },
];

function repo(data: Row[] = rows): Repository<Category> {
  return {
    find: jest.fn().mockResolvedValue(data),
  } as unknown as Repository<Category>;
}

describe("getAllCategoryIdsWithChildren", () => {
  it("expands a parent id to its descendants", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", ["food"]);
    expect(ids.sort()).toEqual(["food", "groceries"]);
  });

  it("selects every category of a type for the 'income' pseudo-id", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", ["income"]);
    expect(ids.sort()).toEqual(["bonus", "salary"]);
  });

  it("selects every category of a type for the 'expense' pseudo-id", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", ["expense"]);
    expect(ids.sort()).toEqual(["food", "groceries", "rent"]);
  });

  it("unions a type pseudo-id with explicit ids without duplicates", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", [
      "income",
      "salary",
      "rent",
    ]);
    expect(ids.sort()).toEqual(["bonus", "rent", "salary"]);
  });

  it("resolves a type with no categories to nothing", async () => {
    const onlyExpenses = rows.filter((r) => r.categoryType === "expense");
    const ids = await getAllCategoryIdsWithChildren(repo(onlyExpenses), "u1", [
      "income",
    ]);
    expect(ids).toEqual([]);
  });

  it("scopes the lookup to the user", async () => {
    const r = repo();
    await getAllCategoryIdsWithChildren(r, "u1", ["food"]);
    expect(r.find).toHaveBeenCalledWith({
      where: { userId: "u1" },
      select: ["id", "parentId", "categoryType"],
    });
  });

  // A seed that is not one of the person's categories used to come back as
  // itself, so a request could inflate every predicate built from the result.
  it("drops a seed that is not one of the user's categories", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", [
      "food",
      "someone-elses",
      "uncategorized",
    ]);
    expect(ids.sort()).toEqual(["food", "groceries"]);
  });

  it("returns nothing when no seed is the user's", async () => {
    const ids = await getAllCategoryIdsWithChildren(repo(), "u1", [
      "someone-elses",
    ]);
    expect(ids).toEqual([]);
  });

  it("expands a deep chain without recursion", async () => {
    const depth = 20_000;
    const chain: Row[] = Array.from({ length: depth }, (_, i) => ({
      id: `c${i}`,
      parentId: i === 0 ? null : `c${i - 1}`,
      categoryType: "expense",
    }));
    const ids = await getAllCategoryIdsWithChildren(repo(chain), "u1", ["c0"]);
    expect(ids).toHaveLength(depth);
  });

  it("survives a parent cycle in the stored rows", async () => {
    const cyclic: Row[] = [
      { id: "a", parentId: "b", categoryType: "expense" },
      { id: "b", parentId: "a", categoryType: "expense" },
    ];
    const ids = await getAllCategoryIdsWithChildren(repo(cyclic), "u1", ["a"]);
    expect(ids.sort()).toEqual(["a", "b"]);
  });

  // Linear: every seed of a wide request against a large tree is one Set
  // lookup plus its own subtree, never a rescan of every category. The old
  // version took seeds x categories steps here (about 4.4 million).
  it("stays linear in seeds plus categories", async () => {
    const flat: Row[] = Array.from({ length: 10_000 }, (_, i) => ({
      id: `f${i}`,
      parentId: null,
      categoryType: "expense",
    }));
    const seeds = flat.slice(0, 442).map((row) => row.id);
    // Count every category row the helper iterates over.
    let rowsVisited = 0;
    const plainValues = flat.values.bind(flat);
    Object.defineProperty(flat, Symbol.iterator, {
      value: function* () {
        for (const row of plainValues()) {
          rowsVisited += 1;
          yield row;
        }
      },
    });

    const ids = await getAllCategoryIdsWithChildren(repo(flat), "u1", seeds);

    expect(ids).toHaveLength(442);
    expect(rowsVisited).toBeLessThanOrEqual(flat.length);
  });
});

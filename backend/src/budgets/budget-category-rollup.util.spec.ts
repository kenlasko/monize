import {
  budgetCategoryOwners,
  CategoryTreeNode,
} from "./budget-category-rollup.util";

// P > C > G and P > D (docs/specs/budget-subcategory-rollup.md section 2).
const TREE: CategoryTreeNode[] = [
  { id: "P", parentId: null },
  { id: "C", parentId: "P" },
  { id: "G", parentId: "C" },
  { id: "D", parentId: "P" },
  { id: "X", parentId: null },
];

/** The owner of each category's rows, `--` for none (the spec's table). */
function ownersOf(lines: string[], rollup: string[]): Record<string, string> {
  const owners = budgetCategoryOwners(lines, rollup, TREE);
  const lined = new Set(lines);
  const out: Record<string, string> = {};
  for (const id of ["P", "C", "G", "D"]) {
    out[id] = lined.has(id) ? id : (owners.get(id) ?? "--");
  }
  return out;
}

describe("budgetCategoryOwners", () => {
  it.each([
    [["P"], [], { P: "P", C: "--", G: "--", D: "--" }],
    [["P"], ["P"], { P: "P", C: "P", G: "P", D: "P" }],
    [["P", "C"], ["P"], { P: "P", C: "C", G: "P", D: "P" }],
    [["P", "C"], ["P", "C"], { P: "P", C: "C", G: "C", D: "P" }],
    [["P", "C"], ["C"], { P: "P", C: "C", G: "C", D: "--" }],
    [["C"], ["C"], { P: "--", C: "C", G: "C", D: "--" }],
  ])(
    "lines %j rolling up %j give owners %j",
    (lines: string[], rollup: string[], expected: Record<string, string>) => {
      expect(ownersOf(lines, rollup)).toEqual(expected);
    },
  );

  it("returns an empty map when no line rolls up", () => {
    expect(budgetCategoryOwners(["P", "C"], [], TREE).size).toBe(0);
  });

  it("never maps a lined category, nor a category outside every roll-up", () => {
    const owners = budgetCategoryOwners(["P", "C"], ["P"], TREE);
    expect(owners.has("P")).toBe(false);
    expect(owners.has("C")).toBe(false);
    expect(owners.has("X")).toBe(false);
  });

  it("ignores a roll-up flag on a category the budget has no line on", () => {
    expect(budgetCategoryOwners([], ["P"], TREE).size).toBe(0);
  });

  it("walks every depth", () => {
    const deep: CategoryTreeNode[] = [
      { id: "a", parentId: null },
      { id: "b", parentId: "a" },
      { id: "c", parentId: "b" },
      { id: "d", parentId: "c" },
    ];
    expect([...budgetCategoryOwners(["a"], ["a"], deep)]).toEqual([
      ["b", "a"],
      ["c", "a"],
      ["d", "a"],
    ]);
  });

  it("terminates on a cycle in the tree", () => {
    const cyclic: CategoryTreeNode[] = [
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
      { id: "r", parentId: null },
    ];
    expect(budgetCategoryOwners(["r"], ["r"], cyclic).size).toBe(0);
  });

  it("tolerates a lined category the tree does not know", () => {
    expect([
      ...budgetCategoryOwners(["gone", "P"], ["gone", "P"], TREE),
    ]).toEqual([
      ["C", "P"],
      ["G", "P"],
      ["D", "P"],
    ]);
  });
});

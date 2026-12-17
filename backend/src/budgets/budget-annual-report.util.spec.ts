import { FxAggregate } from "../common/fx-aggregate";
import {
  AnnualCategoryNode,
  AnnualFigure,
  AnnualLineInput,
  buildAnnualSection,
  cellOf,
  figureOf,
  netCells,
  sectionMonthlyFigures,
  ytdLastIndex,
} from "./budget-annual-report.util";

const agg = (value: number) => FxAggregate.of(value);

/** Twelve months of `budgeted`/`actual`, with overrides by month index. */
const months = (
  budgeted: number,
  actual: number,
  over: Record<number, AnnualFigure> = {},
): AnnualFigure[] =>
  Array.from(
    { length: 12 },
    (_, i) => over[i] ?? figureOf(budgeted, agg(actual), null),
  );

const tree = new Map<string, AnnualCategoryNode>(
  [
    { id: "food", name: "Food", parentId: null },
    { id: "groceries", name: "Groceries", parentId: "food" },
    { id: "dining", name: "Dining", parentId: "food" },
    { id: "insurance", name: "Insurance", parentId: null },
    { id: "home", name: "Home", parentId: null },
    { id: "home-ins", name: "Home Insurance", parentId: "home" },
  ].map((c) => [c.id, c]),
);

const line = (
  id: string,
  categoryId: string | null,
  figures: AnnualFigure[],
  over: Partial<AnnualLineInput> = {},
): AnnualLineInput => ({
  budgetCategoryId: id,
  categoryId,
  name: (categoryId && tree.get(categoryId)?.name) || categoryId || id,
  isIncome: false,
  isFloat: false,
  isTransfer: false,
  transferAccountId: null,
  includeSubcategories: false,
  months: figures,
  ...over,
});

describe("budget-annual-report.util", () => {
  it("reads a cell's variance as actual less budget, once at the places", () => {
    expect(cellOf(figureOf(500, agg(480), null), 2)).toEqual({
      budgeted: 500,
      actual: 480,
      knownActual: 480,
      variance: -20,
    });
    expect(cellOf(figureOf(500, agg(530.005), null), 2)).toMatchObject({
      actual: 530.01,
      variance: 30.01,
    });
  });

  it("leaves an unknown actual and its variance null, naming the pairs", () => {
    expect(cellOf(figureOf(500, agg(100), ["USD->EUR"]), 2)).toEqual({
      budgeted: 500,
      actual: null,
      knownActual: 100,
      variance: null,
      missingRatePairs: ["USD->EUR"],
    });
  });

  it("keeps a known actual beside an unknown plan, withholding only the variance", () => {
    // An income-linked plan whose income had a row with no rate.
    expect(cellOf(figureOf(1200, agg(480), null, ["USD->EUR"]), 2)).toEqual({
      budgeted: 1200,
      actual: 480,
      knownActual: 480,
      variance: null,
      budgetedComplete: false,
      budgetedMissingRatePairs: ["USD->EUR"],
    });
  });

  it("nests a line under its parent category and subtotals the group", () => {
    const section = buildAnnualSection(
      [
        line("l-groc", "groceries", months(500, 480)),
        line("l-dine", "dining", months(100, 120)),
        line(
          "l-ins",
          "insurance",
          months(0, 0, { 0: figureOf(1200, agg(1200), null) }),
        ),
      ],
      tree,
      2,
      11,
    );
    expect(section.rows.map((r) => r.name)).toEqual(["Food", "Insurance"]);
    const food = section.rows[0];
    expect(food.kind).toBe("group");
    expect(food.budgetCategoryId).toBeNull();
    expect(food.children.map((c) => c.name)).toEqual(["Dining", "Groceries"]);
    expect(food.months[0]).toMatchObject({
      budgeted: 600,
      actual: 600,
      variance: 0,
    });
    expect(food.total).toMatchObject({ budgeted: 7200, actual: 7200 });
    // January: 500 + 100 + 1200 planned, 480 + 120 + 1200 spent.
    expect(section.months[0]).toMatchObject({
      budgeted: 1800,
      actual: 1800,
      variance: 0,
    });
    expect(section.total).toMatchObject({ budgeted: 8400, actual: 8400 });
  });

  it("lists a parent's own line first among its group's children", () => {
    const section = buildAnnualSection(
      [
        line("l-food", "food", months(50, 40)),
        line("l-groc", "groceries", months(500, 480)),
      ],
      tree,
      2,
      11,
    );
    const food = section.rows[0];
    expect(food.kind).toBe("group");
    expect(food.budgetCategoryId).toBe("l-food");
    expect(food.children[0]).toMatchObject({
      key: "l-food",
      ownLineOfGroup: true,
    });
    expect(food.months[0]).toMatchObject({ budgeted: 550, actual: 520 });
  });

  it("keeps a lone subcategory line under its parent's group row", () => {
    const section = buildAnnualSection(
      [line("l-hi", "home-ins", months(100, 100))],
      tree,
      2,
      11,
    );
    // Home has only the one line below it: still a group, so the hierarchy shows.
    expect(section.rows[0]).toMatchObject({ kind: "group", name: "Home" });
    expect(section.rows[0].children[0]).toMatchObject({
      kind: "line",
      name: "Home Insurance",
    });
  });

  it("places transfer lines, then the float, then extra rows at the end", () => {
    const section = buildAnnualSection(
      [
        line("l-float", null, months(100, 90), {
          isFloat: true,
          name: "Float",
        }),
        line("l-hisa", null, months(200, 200), {
          isTransfer: true,
          transferAccountId: "acc-1",
          name: "HISA",
        }),
        line("l-ins", "insurance", months(10, 10)),
      ],
      tree,
      2,
      11,
      [
        {
          key: "outside",
          kind: "outsideTransferIncome",
          name: "",
          months: months(0, 5),
        },
      ],
    );
    expect(section.rows.map((r) => r.key)).toEqual([
      "l-ins",
      "l-hisa",
      "l-float",
      "outside",
    ]);
    expect(section.rows[1]).toMatchObject({
      isTransfer: true,
      transferAccountId: "acc-1",
    });
    expect(section.rows[2].isFloat).toBe(true);
    expect(section.months[0]).toMatchObject({ budgeted: 310, actual: 305 });
  });

  it("makes every figure over an unknown month unknown, and only those", () => {
    const section = buildAnnualSection(
      [
        line(
          "l-groc",
          "groceries",
          months(500, 480, {
            2: figureOf(500, agg(100), ["USD->EUR"]),
          }),
        ),
        line("l-dine", "dining", months(100, 120)),
      ],
      tree,
      2,
      1,
    );
    const food = section.rows[0];
    expect(food.months[2]).toMatchObject({
      actual: null,
      variance: null,
      knownActual: 220,
      missingRatePairs: ["USD->EUR"],
    });
    expect(food.months[1].actual).toBe(600);
    expect(food.total.actual).toBeNull();
    // The year to date through February does not reach March.
    expect(food.ytd).toMatchObject({ budgeted: 1200, actual: 1200 });
    expect(section.total.actual).toBeNull();
  });

  it("works out the net cash flow month by month, the year and the year to date", () => {
    const income = [
      line("l-pen", "pension", months(2000, 2000), { isIncome: true }),
    ];
    const expense = [line("l-groc", "groceries", months(500, 480))];
    const net = netCells(
      sectionMonthlyFigures(income),
      sectionMonthlyFigures(expense),
      2,
      2,
    );
    expect(net.months[0]).toEqual({
      budgeted: 1500,
      actual: 1520,
      knownActual: 1520,
      variance: 20,
    });
    expect(net.total).toMatchObject({ budgeted: 18000, actual: 18240 });
    expect(net.ytd).toMatchObject({ budgeted: 4500, actual: 4560 });
  });

  it("covers the whole of a past year, today's month of this one, none of a future one", () => {
    expect(ytdLastIndex(2026, "2027-04-15")).toBe(11);
    expect(ytdLastIndex(2027, "2027-04-15")).toBe(3);
    expect(ytdLastIndex(2028, "2027-04-15")).toBeNull();
    const section = buildAnnualSection(
      [line("l-ins", "insurance", months(1, 1))],
      tree,
      2,
      null,
    );
    expect(section.ytd).toBeNull();
    expect(section.rows[0].ytd).toBeNull();
  });

  it("skips a category the tree does not hold, keeping the line at the top", () => {
    const section = buildAnnualSection(
      [line("l-x", "gone", months(1, 1), { name: "Gone" })],
      tree,
      2,
      11,
    );
    expect(section.rows).toHaveLength(1);
    expect(section.rows[0]).toMatchObject({ kind: "line", key: "l-x" });
  });
});

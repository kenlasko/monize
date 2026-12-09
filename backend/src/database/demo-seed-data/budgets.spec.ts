import { demoAccounts } from "./accounts";
import { demoBudget } from "./budgets";
import { demoCategories } from "./categories";

describe("demo budget", () => {
  const categories = new Map(
    demoCategories.flatMap((c) => [
      [c.name, c.type] as const,
      ...c.subs.map((s) => [`${c.name} > ${s.name}`, c.type] as const),
    ]),
  );

  it("names only categories and accounts the seed writes", () => {
    for (const line of demoBudget.lines) {
      if (line.categoryPath)
        expect(categories.has(line.categoryPath)).toBe(true);
      if (line.transferAccountKey) {
        expect(demoAccounts.map((a) => a.key)).toContain(
          line.transferAccountKey,
        );
      }
    }
  });

  it("gives each line exactly one target, and the budget one float", () => {
    for (const line of demoBudget.lines) {
      const targets = [
        line.categoryPath,
        line.transferAccountKey,
        line.isFloat ? "float" : undefined,
      ].filter(Boolean);
      expect(targets).toHaveLength(1);
      expect(line.amount).toBeGreaterThan(0);
    }
    expect(demoBudget.lines.filter((l) => l.isFloat)).toHaveLength(1);
  });

  it("puts income lines on Income categories and keeps them out of the 50/30/20 groups", () => {
    for (const line of demoBudget.lines.filter((l) => l.isIncome)) {
      expect(categories.get(line.categoryPath!)).toBe("income");
      expect(line.categoryGroup).toBeUndefined();
      expect(line.rolloverType).toBeUndefined();
    }
    for (const line of demoBudget.lines.filter(
      (l) => l.categoryPath && !l.isIncome,
    )) {
      expect(categories.get(line.categoryPath!)).toBe("expense");
    }
  });

  it("budgets each category and transfer target once", () => {
    const keys = demoBudget.lines.map(
      (l) => l.categoryPath ?? l.transferAccountKey ?? "float",
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("shows every 50/30/20 group, and expected income equal to the income lines", () => {
    const groups = new Set(demoBudget.lines.map((l) => l.categoryGroup));
    for (const g of ["NEED", "WANT", "SAVING"] as const) {
      expect(groups.has(g)).toBe(true);
    }
    const income = demoBudget.lines
      .filter((l) => l.isIncome)
      .reduce((sum, l) => sum + l.amount, 0);
    expect(demoBudget.baseIncome).toBe(income);
  });
});

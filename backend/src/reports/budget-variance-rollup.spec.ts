import { FxAggregate } from "../common/fx-aggregate";
import { foldOwnedCategoryRows } from "./budget-variance-rollup";
import type { ReportRow } from "./report-rows";

const row = (
  id: string,
  value: number | null,
  extra: Partial<ReportRow["point"]> = {},
): ReportRow => {
  const sum = value === null ? null : new FxAggregate();
  if (value !== null) sum?.addConverted(value);
  return {
    point: { id, label: id, value, count: 1, percentage: 10, ...extra },
    sum,
  };
};
const labelOf = (id: string) => ({ label: `Label ${id}` });

describe("foldOwnedCategoryRows (INV-BUDGET-004)", () => {
  it("returns the rows unchanged when nothing is owned", () => {
    const rows = [row("a", 1)];
    expect(foldOwnedCategoryRows(rows, new Map(), 2, labelOf)).toEqual(rows);
  });

  it("folds owned rows into their owner's row, summing actual, count and share", () => {
    const folded = foldOwnedCategoryRows(
      [row("gifts", 10), row("charity", 50), row("groceries", 400)],
      new Map([["charity", "gifts"]]),
      2,
      labelOf,
    );
    expect(folded.map((r) => r.point)).toEqual([
      expect.objectContaining({
        id: "gifts",
        label: "gifts",
        value: 60,
        count: 2,
        percentage: 20,
      }),
      expect.objectContaining({ id: "groceries", value: 400 }),
    ]);
    expect(folded[0].sum?.knownSubtotalAt(2)).toBe(60);
  });

  it("names an owner that had no row of its own", () => {
    const folded = foldOwnedCategoryRows(
      [row("charity", 50)],
      new Map([["charity", "gifts"]]),
      2,
      labelOf,
    );
    expect(folded[0].point).toMatchObject({
      id: "gifts",
      label: "Label gifts",
      value: 50,
    });
  });

  it("leaves the actual unknown when a part is", () => {
    const folded = foldOwnedCategoryRows(
      [row("gifts", 10), row("charity", null, { incomplete: true })],
      new Map([["charity", "gifts"]]),
      2,
      labelOf,
    );
    expect(folded[0]).toMatchObject({
      point: { value: null, incomplete: true },
      sum: null,
    });
  });
});

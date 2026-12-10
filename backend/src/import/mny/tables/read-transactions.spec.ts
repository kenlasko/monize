import { mnyTransaction } from "../__fixtures__/mny-row-builders";
import { fakeMnyDatabase } from "../__fixtures__/fake-mny-database";
import { isUnpostedRow } from "../model/mny-model";
import { markPendingInstances, readTransactionData } from "./read-transactions";

describe("markPendingInstances", () => {
  it("flags each pending instance and the other side of a pending transfer", () => {
    const rows = [
      mnyTransaction({ handle: 1 }),
      mnyTransaction({ handle: 9, flags: 0x9800 }),
      mnyTransaction({ handle: 40 }),
      mnyTransaction({ handle: 41 }),
    ];

    const marked = markPendingInstances(
      rows,
      [{ from: 41, to: 40 }],
      new Set([9, 41]),
    );

    expect(marked.map((row) => isUnpostedRow(row.flags))).toEqual([
      false,
      true,
      true,
      true,
    ]);
    // The flags the row already carried are kept beside the new bit.
    expect(marked[1].flags & 0x9800).toBe(0x9800);
  });

  it("leaves every row alone when no series is pending", () => {
    const rows = [mnyTransaction({ handle: 1 })];

    expect(markPendingInstances(rows, [], new Set())).toEqual(rows);
  });
});

describe("readTransactionData", () => {
  const COLUMNS = ["htrn", "hacct", "dt", "amt", "grftt", "frq", "htrnSrc"];
  const ROWS = [
    { htrn: 8, hacct: 2, amt: "-850", grftt: 34816, frq: 3, htrnSrc: 9 },
    { htrn: 9, hacct: 2, amt: "-850", grftt: 38912, frq: -1, htrnSrc: 8 },
    { htrn: 2, hacct: 2, amt: "-850", grftt: 0, frq: -1, htrnSrc: null },
  ];

  it("flags a Money 2000 file's pending instance as unposted (issue #2975)", () => {
    const { transactions } = readTransactionData(
      fakeMnyDatabase({ TRN: { columns: COLUMNS, rows: ROWS } }),
    );

    expect(
      transactions.map((row) => [row.handle, isUnpostedRow(row.flags)]),
    ).toEqual([
      [8, false],
      [9, true],
      [2, false],
    ]);
  });

  it("leaves a file with a BILL table to its own flags", () => {
    const { transactions } = readTransactionData(
      fakeMnyDatabase({
        TRN: { columns: COLUMNS, rows: ROWS },
        BILL: { columns: ["hbill"] },
      }),
    );

    expect(transactions.some((row) => isUnpostedRow(row.flags))).toBe(false);
  });
});

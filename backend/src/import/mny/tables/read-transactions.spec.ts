import { mnyTransaction } from "../__fixtures__/mny-row-builders";
import { fakeMnyDatabase } from "../__fixtures__/fake-mny-database";
import { isUnpostedRow } from "../model/mny-model";
import {
  actionCodesOf,
  markPendingInstances,
  readTransactionData,
} from "./read-transactions";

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
      [],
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

    expect(markPendingInstances(rows, [], [], new Set())).toEqual(rows);
  });

  it("flags a pending split's children and the far leg of a child's transfer", () => {
    // A scheduled loan payment: instance 9 splits into interest (10) and a
    // principal transfer (11) whose other side (50) sits in the loan account.
    const rows = [
      mnyTransaction({ handle: 9 }),
      mnyTransaction({ handle: 10 }),
      mnyTransaction({ handle: 11 }),
      mnyTransaction({ handle: 50 }),
      mnyTransaction({ handle: 60 }),
      mnyTransaction({ handle: 61 }),
    ];

    const marked = markPendingInstances(
      rows,
      [
        { parent: 9, child: 10, position: 0 },
        { parent: 9, child: 11, position: 1 },
        { parent: 60, child: 61, position: 0 },
      ],
      [{ from: 11, to: 50 }],
      new Set([9]),
    );

    expect(marked.map((row) => [row.handle, isUnpostedRow(row.flags)])).toEqual(
      [
        [9, true],
        [10, true],
        [11, true],
        [50, true],
        [60, false],
        [61, false],
      ],
    );
  });
});

describe("markPendingInstances, more than one step from the instance", () => {
  it("follows a receiving leg that is itself split, and its children's own transfers", () => {
    // Review finding: instance 9 transfers to 40 in a second account; 40
    // is split, and its child 42 transfers on to 70 in a third account. All
    // of it is the same unposted occurrence.
    const rows = [9, 40, 41, 42, 70].map((handle) =>
      mnyTransaction({ handle }),
    );

    const marked = markPendingInstances(
      rows,
      [
        { parent: 40, child: 41, position: 0 },
        { parent: 40, child: 42, position: 1 },
      ],
      [
        { from: 9, to: 40 },
        { from: 42, to: 70 },
      ],
      new Set([9]),
    );

    expect(marked.map((row) => isUnpostedRow(row.flags))).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it("never walks up a split to a parent, which may be a posting", () => {
    // The far leg 61 is a child of 60: the walk stops at 61, so 60 and its
    // other child 62 stay postings.
    const rows = [9, 60, 61, 62].map((handle) => mnyTransaction({ handle }));

    const marked = markPendingInstances(
      rows,
      [
        { parent: 60, child: 61, position: 0 },
        { parent: 60, child: 62, position: 1 },
      ],
      [{ from: 9, to: 61 }],
      new Set([9]),
    );

    expect(marked.map((row) => [row.handle, isUnpostedRow(row.flags)])).toEqual(
      [
        [9, true],
        [60, false],
        [61, true],
        [62, false],
      ],
    );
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

  it("leaves a row the template names alone unless it names the template back", () => {
    // Row 2 is a real posting a template points at; only the instance whose
    // own htrnSrc returns to the template is the pending occurrence.
    const { transactions } = readTransactionData(
      fakeMnyDatabase({
        TRN: {
          columns: COLUMNS,
          rows: [
            {
              htrn: 8,
              hacct: 2,
              amt: "-850",
              grftt: 34816,
              frq: 3,
              htrnSrc: 2,
            },
            {
              htrn: 2,
              hacct: 2,
              amt: "-850",
              grftt: 0,
              frq: -1,
              htrnSrc: null,
            },
          ],
        },
      }),
    );

    expect(transactions.some((row) => isUnpostedRow(row.flags))).toBe(false);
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

describe("actionCodesOf", () => {
  it("reads a Jet 3 file in Money 99's numbering", () => {
    expect(actionCodesOf(fakeMnyDatabase({}, "jet3"))).toBe("money99");
  });

  // Issue #2975: Money 2000 writes MSISAM but numbers its actions as Money 99
  // does, so its sales were read as Money Plus purchases.
  it("reads an MSISAM file without BILL in Money 2000's numbering", () => {
    expect(actionCodesOf(fakeMnyDatabase({ TRN: { columns: ["htrn"] } }))).toBe(
      "money2000",
    );
  });

  it("reads an MSISAM file with BILL in Money Plus's numbering", () => {
    expect(
      actionCodesOf(
        fakeMnyDatabase({
          TRN: { columns: ["htrn"] },
          BILL: { columns: ["hbill"] },
        }),
      ),
    ).toBe("moneyPlus");
  });
});

describe("readTransactionData, other income in Money 2000", () => {
  // INV-13 of the issue #2975 fixture: act 12 on the fund, paired through
  // TRN_XFER with the checking account's row that carries the amount.
  const TABLES = {
    TRN: {
      columns: ["htrn", "hacct", "dt", "amt", "hsec", "act", "hcat", "frq"],
      rows: [
        {
          htrn: 22,
          hacct: 3,
          amt: "0.8",
          hsec: 57,
          act: 12,
          hcat: 130,
          frq: -1,
        },
        {
          htrn: 23,
          hacct: 2,
          amt: "0.8",
          hsec: null,
          act: -1,
          hcat: null,
          frq: -1,
        },
      ],
    },
    TRN_XFER: {
      columns: ["htrnFrom", "htrnLink"],
      rows: [{ htrnFrom: 22, htrnLink: 23 }],
    },
  };

  it("keeps the investment row and its cash row, the pair a MISC_INCOME imports from", () => {
    const data = readTransactionData(fakeMnyDatabase(TABLES));

    expect(data.actionCodes).toBe("money2000");
    expect(
      data.transactions.map((row) => [row.handle, row.category, row.security]),
    ).toEqual([
      [22, 130, 57],
      [23, null, null],
    ]);
    expect(data.transfers).toHaveLength(1);
  });

  it("leaves a Money Plus file's act 12, which is Add Shares there", () => {
    const data = readTransactionData(
      fakeMnyDatabase({ ...TABLES, BILL: { columns: ["hbill"] } }),
    );

    expect(data.actionCodes).toBe("moneyPlus");
    expect(data.transactions.map((row) => row.handle)).toEqual([22, 23]);
    expect(data.transfers).toHaveLength(1);
  });
});

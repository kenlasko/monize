import type { EntityManager } from "typeorm";
import { AccountType } from "../accounts/entities/account.entity";
import { addDaysYMD } from "../common/date-utils";
import type { DuplicateCandidate } from "../import-preview/possible-duplicates";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import {
  fileDuplicateIncoming,
  fileDuplicateRows,
  loanCategoryNames,
  mergeFileRow,
  pairFileRows,
  planFileDuplicates,
} from "./import-duplicates";
import type { HeldBankRow } from "./ofx-external-id";
import type { QifTransaction } from "./qif-parser";

function fileRow(over: Partial<QifTransaction> = {}): QifTransaction {
  return {
    date: "2026-11-10",
    amount: -42.5,
    payee: "Hydro",
    memo: "",
    number: "",
    cleared: false,
    reconciled: false,
    category: "",
    isTransfer: false,
    transferAccount: "",
    splits: [],
    security: "",
    action: "",
    price: 0,
    quantity: 0,
    commission: 0,
    ...over,
  };
}

function existing(over: Partial<DuplicateCandidate> = {}): DuplicateCandidate {
  return {
    id: "tx-1",
    transactionDate: "2026-11-09",
    amount: -42.5,
    payeeName: "Hydro",
    categoryName: null,
    description: null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    isSplit: false,
    transferAccountName: null,
    externalId: null,
    ...over,
  };
}

describe("fileDuplicateIncoming", () => {
  it("names each compared row by its 0-based position in the file", () => {
    expect(
      fileDuplicateIncoming([fileRow(), fileRow({ amount: 7 })], new Map())
        .incoming,
    ).toEqual([
      { ref: 0, date: "2026-11-10", amount: -42.5 },
      { ref: 1, date: "2026-11-10", amount: 7 },
    ]);
  });

  it("leaves out a transfer row and a void row", () => {
    expect(
      fileDuplicateIncoming(
        [fileRow({ isTransfer: true }), fileRow({ void: true }), fileRow()],
        new Map(),
      ).incoming.map((row) => row.ref),
    ).toEqual([2]);
  });

  it("leaves out a row whose bank id the account holds on the same row, not one held on another", () => {
    const held = new Map<string, HeldBankRow>([
      ["ofx:A", { transactionDate: "2026-11-10", amount: -42.5 }],
      ["ofx:B", { transactionDate: "2026-01-01", amount: -42.5 }],
    ]);
    expect(
      fileDuplicateIncoming(
        [fileRow({ fitId: "A" }), fileRow({ fitId: "B" })],
        held,
      ).incoming.map((row) => row.ref),
    ).toEqual([1]);
    expect(
      fileDuplicateIncoming(
        [fileRow({ fitId: "A" }), fileRow({ fitId: "B" })],
        held,
      ).heldKeys,
    ).toEqual(new Set(["ofx:A"]));
  });

  it("leaves out a loan payment, which the transfer check owns, but not a split in that category", () => {
    expect(
      fileDuplicateIncoming(
        [
          fileRow({ category: "Mortgage" }),
          fileRow({
            category: "Mortgage",
            splits: [
              {
                category: "Mortgage",
                memo: "",
                amount: -42.5,
                isTransfer: false,
                transferAccount: "",
              },
            ],
          }),
          fileRow({ category: "Utilities" }),
        ],
        new Map(),
        new Set(["Mortgage"]),
      ).incoming.map((row) => row.ref),
    ).toEqual([1, 2]);
  });
});

describe("loanCategoryNames", () => {
  it("names the categories mapped to a loan", () => {
    expect(
      loanCategoryNames([
        { originalName: "Mortgage", isLoanCategory: true },
        { originalName: "Food" },
      ]),
    ).toEqual(new Set(["Mortgage"]));
  });
});

const CHEQUING = { id: "acc-1", accountType: AccountType.CHEQUING };

describe("pairFileRows", () => {
  /** What the candidate query answers for a register entry on `date`. */
  const recorded = (id: string, date: string) => ({
    id,
    transaction_date: date,
    amount: "-42.50000000",
    status: "CLEARED",
    is_transfer: false,
    is_split: false,
    external_id: null,
  });
  const week = (day: number) => addDaysYMD("2026-11-02", day);

  it.each([
    ["every entry is in the register", [0, 7, 14, 21], 4],
    ["the newest is missing", [0, 7, 14], 3],
  ])(
    "pairs a weekly series one to one by the closest date when %s",
    async (_label, entered, paired) => {
      const query = jest
        .fn()
        .mockResolvedValue(
          entered.map((day) => recorded(`week-${day}`, week(day))),
        );
      const pairs = await pairFileRows(
        { query } as unknown as EntityManager,
        "user-1",
        CHEQUING,
        // The file books each one two days after the register's date.
        [0, 7, 14, 21].map((day) => fileRow({ date: week(day + 2) })),
        new Map(),
      );
      expect([...pairs].sort(([a], [b]) => a - b)).toHaveLength(paired);
      for (const [row, candidate] of pairs) {
        expect(candidate.id).toBe(`week-${row * 7}`);
      }
    },
  );

  it("does not pair another row with the transaction holding a skipped row's bank id", async () => {
    const candidate = {
      id: "tx-holder",
      transaction_date: "2026-11-10",
      amount: "-42.50000000",
      payee_name: null,
      category_name: null,
      description: null,
      reference_number: null,
      status: "CLEARED",
      is_transfer: false,
      is_split: false,
      transfer_account_name: null,
      external_id: "ofx:A",
    };
    const query = jest.fn().mockResolvedValue([candidate]);
    const pairs = await pairFileRows(
      { query } as unknown as EntityManager,
      "user-1",
      CHEQUING,
      [fileRow({ fitId: "A" }), fileRow({ date: "2026-11-11" })],
      new Map([["ofx:A", { transactionDate: "2026-11-10", amount: -42.5 }]]),
    );
    expect(pairs.size).toBe(0);
  });
});

describe("planFileDuplicates with rows a schedule took", () => {
  // One row, and a transaction of its amount dated a week before it.
  const manager = () =>
    ({
      query: jest.fn().mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2026-11-03",
          amount: "-42.50000000",
          status: "CLEARED",
          is_transfer: false,
          is_split: false,
          external_id: null,
        },
      ]),
    }) as unknown as EntityManager;
  const plan = (takenBySchedule: Map<number, number>) =>
    planFileDuplicates(
      manager(),
      "user-1",
      CHEQUING,
      [fileRow()],
      new Map(),
      [],
      new Set(),
      takenBySchedule,
    );

  it("is no pair when the occurrence is dated nearer than the transaction", async () => {
    expect((await plan(new Map([[0, 0]]))).size).toBe(0);
  });

  it.each([
    ["no schedule took it", new Map<number, number>()],
    ["the transaction is as near as the occurrence", new Map([[0, 7]])],
    ["a nearer transaction has appeared since", new Map([[0, 8]])],
  ])("stays a pair when %s", async (_label, taken) => {
    expect((await plan(taken)).get(0)?.existing.id).toBe("tx-1");
  });
});

describe("fileDuplicateRows", () => {
  it("answers the pairs in file order, with the row's text and the allowed actions", () => {
    const rows = [
      fileRow({ payee: "", memo: "Paid", number: "77" }),
      fileRow({ amount: 9 }),
    ];
    const answer = fileDuplicateRows(
      rows,
      new Map([
        [1, existing({ id: "tx-2", amount: 9, isTransfer: true })],
        [0, existing()],
      ]),
      4,
    );
    expect(answer.map((row) => row.row)).toEqual([0, 1]);
    expect(answer[0]).toMatchObject({
      payee: null,
      memo: "Paid",
      referenceNumber: "77",
      existingTransaction: { id: "tx-1", amount: "-42.5000" },
      duplicateActions: ["import", "merge", "keep", "replace"],
    });
    expect(answer[1].duplicateActions).toEqual(["import", "merge", "keep"]);
  });
});

describe("mergeFileRow", () => {
  const managerRecording = () => {
    const query = jest.fn().mockResolvedValue([]);
    return { m: { query } as unknown as EntityManager, query };
  };

  it("stores the row's bank id on an existing row without one, and holds it", async () => {
    const { m, query } = managerRecording();
    const held = new Map<string, HeldBankRow>();
    await mergeFileRow(
      m,
      "user-1",
      existing(),
      fileRow({ fitId: "A", number: "12" }),
      held,
    );
    expect(query.mock.calls[0][1]).toEqual([
      "tx-1",
      "user-1",
      true,
      "2026-11-10",
      "12",
      TransactionStatus.CLEARED,
      "ofx:A",
    ]);
    expect(held.has("ofx:A")).toBe(true);
  });

  it("stores no bank id when the existing row has one, or another row holds it", async () => {
    const { m, query } = managerRecording();
    await mergeFileRow(
      m,
      "user-1",
      existing({ externalId: "ofx:OTHER" }),
      fileRow({ fitId: "A" }),
      new Map(),
    );
    await mergeFileRow(
      m,
      "user-1",
      existing(),
      fileRow({ fitId: "A" }),
      new Map([["ofx:A", { transactionDate: "2026-01-01", amount: 1 }]]),
    );
    expect(query.mock.calls[0][1][6]).toBeNull();
    expect(query.mock.calls[1][1][6]).toBeNull();
  });

  it("does not move a split parent's date", async () => {
    const { m, query } = managerRecording();
    await mergeFileRow(
      m,
      "user-1",
      existing({ isSplit: true }),
      fileRow(),
      new Map(),
    );
    expect(query.mock.calls[0][1][2]).toBe(false);
    expect(query.mock.calls[0][1][4]).toBeNull();
  });

  it("stores no bank id on a transfer leg or a split parent, whose date it does not move", async () => {
    // The next import recognizes a row by its bank id on a row of the file's
    // date and amount, so an id on an unmoved date would recognize nothing.
    const { m, query } = managerRecording();
    const held = new Map<string, HeldBankRow>();
    for (const over of [{ isTransfer: true }, { isSplit: true }]) {
      await mergeFileRow(
        m,
        "user-1",
        existing(over),
        fileRow({ fitId: "A" }),
        held,
      );
    }
    expect(query.mock.calls.map((call) => call[1][6])).toEqual([null, null]);
    expect(held.size).toBe(0);
  });
});

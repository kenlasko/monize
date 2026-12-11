import { SplitKind } from "../../../transactions/entities/split-kind.enum";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import type {
  MappedInvestmentTransaction,
  MappedSplit,
  MappedTransaction,
} from "../../mny/model/mny-import-model";
import {
  KmySyncClassifyInput,
  KmySyncMonizeGroup,
  KmySyncStoredKey,
  classifyKmySync,
  kmySyncDifferingKeys,
} from "./kmy-sync-classify";
import type {
  KmySyncDbGroup,
  KmySyncDbRow,
  KmySyncDbSplit,
} from "./kmy-sync-fingerprint";
import { kmyMappedGroups, planKmySyncUpdate } from "./kmy-sync-shape";

const ACCOUNTS = new Map([
  ["acct-1", "11111111-0000-4000-8000-000000000001"],
  ["acct-2", "11111111-0000-4000-8000-000000000002"],
]);
const CHEQUING = ACCOUNTS.get("acct-1") as string;
const SAVINGS = ACCOUNTS.get("acct-2") as string;

function mappedRow(
  over: Partial<MappedTransaction> & { id: string },
): MappedTransaction {
  return {
    handle: 1,
    accountKey: "acct-1",
    transactionDate: "2026-11-05",
    amount: -120,
    currencyCode: "CAD",
    exchangeRate: 1,
    reconciledDate: null,
    status: TransactionStatus.UNRECONCILED,
    payeeHandle: null,
    categoryHandle: null,
    description: null,
    referenceNumber: null,
    isTransfer: false,
    linkedTransactionId: null,
    splits: [],
    collapsedTradeHandle: null,
    tagHandles: [],
    sourceId: "T2",
    ...over,
  };
}

function mappedSplit(over: Partial<MappedSplit> & { id: string }): MappedSplit {
  return {
    kind: SplitKind.CATEGORY,
    categoryHandle: null,
    transferAccountKey: null,
    linkedTransactionId: null,
    investmentHandle: null,
    amount: -60,
    memo: null,
    tagHandles: [],
    ...over,
  };
}

function dbRow(over: Partial<KmySyncDbRow> & { id: string }): KmySyncDbRow {
  return {
    accountId: CHEQUING,
    transactionDate: "2026-11-05",
    amount: "-120.00000000",
    currencyCode: "CAD",
    exchangeRate: "1.0000000000",
    status: TransactionStatus.UNRECONCILED,
    reconciledDate: null,
    payeeId: null,
    payeeName: null,
    categoryId: null,
    description: null,
    referenceNumber: null,
    isTransfer: false,
    linkedTransactionId: null,
    tagIds: [],
    splits: [],
    ...over,
  };
}

function dbSplit(
  over: Partial<KmySyncDbSplit> & { id: string },
): KmySyncDbSplit {
  return {
    kind: SplitKind.CATEGORY,
    categoryId: null,
    transferAccountId: null,
    linkedTransactionId: null,
    amount: "-60.00000000",
    memo: null,
    tagIds: [],
    ...over,
  };
}

function storedKey(over: Partial<KmySyncStoredKey> = {}): KmySyncStoredKey {
  return {
    id: "key-2",
    kmyTransactionId: "T2",
    hashVersion: 1,
    sourceHash: "old",
    monizeFingerprint: "fp",
    rowCount: 1,
    sourceDeletedAt: null,
    rowsPresent: 1,
    ...over,
  };
}

const GROUP: KmySyncDbGroup = {
  transactions: [dbRow({ id: "db-1" })],
  investments: [],
};

function input(over: {
  fileHashes?: Map<string, string>;
  transactions?: MappedTransaction[];
  investments?: MappedInvestmentTransaction[];
  stored?: KmySyncStoredKey[];
  monize?: Map<string, KmySyncMonizeGroup>;
}): KmySyncClassifyInput {
  return {
    fileHashes: over.fileHashes ?? new Map([["T2", "new"]]),
    hashVersion: 1,
    mappedGroups: kmyMappedGroups(
      over.transactions ?? [mappedRow({ id: "m-1", amount: -125.4 })],
      over.investments ?? [],
    ),
    stored: new Map(
      (over.stored ?? [storedKey()]).map((key) => [key.kmyTransactionId, key]),
    ),
    monize:
      over.monize ?? new Map([["T2", { fingerprint: "fp", group: GROUP }]]),
    accountIdByKey: ACCOUNTS,
  };
}

describe("classifyKmySync: the truth table (spec 5.2)", () => {
  it("row 1: a written transaction without a key is new", () => {
    const result = classifyKmySync(input({ stored: [] }));
    expect(result.outcomes).toEqual([{ kind: "new", key: "T2" }]);
    expect(result.counts.new).toBe(1);
  });

  it("row 12: a transaction the mapper writes no row for is no outcome and not new", () => {
    const result = classifyKmySync(
      input({
        fileHashes: new Map([["T9", "h"]]),
        stored: [],
        transactions: [],
      }),
    );
    expect(result.outcomes).toEqual([]);
    expect(result.counts.new).toBe(0);
  });

  it("row 3: an equal source hash is unchanged, whatever Monize did", () => {
    const result = classifyKmySync(
      input({
        stored: [storedKey({ sourceHash: "new", monizeFingerprint: "other" })],
      }),
    );
    expect(result.outcomes).toMatchObject([
      { kind: "unchanged", key: "T2", clearDeleted: false },
    ]);
    expect(result.counts.unchanged).toBe(1);
  });

  it("row 2: a key marked deleted that comes back clears the mark", () => {
    const when = new Date("2026-11-20T00:00:00Z");
    expect(
      classifyKmySync(
        input({
          stored: [storedKey({ sourceHash: "new", sourceDeletedAt: when })],
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "unchanged", clearDeleted: true }]);
    expect(
      classifyKmySync(input({ stored: [storedKey({ sourceDeletedAt: when })] }))
        .outcomes,
    ).toMatchObject([{ kind: "updated", clearDeleted: true }]);
  });

  it("row 4: a changed transaction with a row deleted in Monize is a conflict", () => {
    expect(
      classifyKmySync(input({ stored: [storedKey({ rowsPresent: 0 })] }))
        .outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "deletedInMonize" }]);
  });

  it("row 5: a changed transaction Monize changed too is a conflict", () => {
    expect(
      classifyKmySync(
        input({
          monize: new Map([["T2", { fingerprint: "edited", group: GROUP }]]),
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "changedInMonize" }]);
  });

  it("row 6: a reconciled row is never rewritten", () => {
    const reconciled: KmySyncDbGroup = {
      transactions: [
        dbRow({ id: "db-1", status: TransactionStatus.RECONCILED }),
      ],
      investments: [],
    };
    expect(
      classifyKmySync(
        input({
          monize: new Map([["T2", { fingerprint: "fp", group: reconciled }]]),
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "reconciledInMonize" }]);
  });

  it("row 7: an investment row on either side is a conflict", () => {
    const withInvestment: KmySyncDbGroup = {
      transactions: GROUP.transactions,
      investments: [
        {
          id: "inv-1",
          accountId: CHEQUING,
          action: "BUY",
          transactionDate: "2026-11-05",
          securityId: null,
          quantity: "1",
          price: "1",
          commission: "0",
          totalAmount: "1",
          description: null,
          transactionId: null,
        },
      ],
    };
    expect(
      classifyKmySync(
        input({
          monize: new Map([
            ["T2", { fingerprint: "fp", group: withInvestment }],
          ]),
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "investmentChanged" }]);
    expect(
      classifyKmySync(
        input({
          investments: [
            { id: "i-1", sourceId: "T2" } as MappedInvestmentTransaction,
          ],
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "investmentChanged" }]);
  });

  it("row 8: a changed shape is a conflict", () => {
    expect(
      classifyKmySync(
        input({
          transactions: [mappedRow({ id: "m-1", accountKey: "acct-2" })],
        }),
      ).outcomes,
    ).toMatchObject([{ kind: "conflict", reason: "shapeChanged" }]);
    // A stored key the mapper now writes no row for, with a changed hash.
    expect(classifyKmySync(input({ transactions: [] })).outcomes).toMatchObject(
      [{ kind: "conflict", reason: "shapeChanged" }],
    );
  });

  it("row 9: an untouched same-shape group is updated, paired row by row", () => {
    const result = classifyKmySync(input({}));
    expect(result.outcomes).toMatchObject([{ kind: "updated", key: "T2" }]);
    const outcome = result.outcomes[0];
    expect(outcome.kind === "updated" && outcome.plan.rows[0].db.id).toBe(
      "db-1",
    );
    expect(
      outcome.kind === "updated" && outcome.plan.rows[0].mapped.amount,
    ).toBe(-125.4);
    expect(result.counts.updated).toBe(1);
  });

  it("a stored version this release does not write is treated as changed", () => {
    expect(
      classifyKmySync(
        input({ stored: [storedKey({ hashVersion: 2, sourceHash: "new" })] }),
      ).outcomes,
    ).toMatchObject([{ kind: "updated" }]);
  });

  it("row 10: a key gone from the file with rows is reported once", () => {
    const result = classifyKmySync(
      input({ fileHashes: new Map(), transactions: [] }),
    );
    expect(result.outcomes).toMatchObject([
      { kind: "deletedInKmy", key: "T2" },
    ]);
    expect(result.counts.deletedInKmy).toBe(1);
  });

  it("row 11: already reported, or nothing left in Monize, is no outcome", () => {
    for (const stored of [
      storedKey({ sourceDeletedAt: new Date() }),
      storedKey({ rowsPresent: 0 }),
    ]) {
      expect(
        classifyKmySync(
          input({ fileHashes: new Map(), transactions: [], stored: [stored] }),
        ).outcomes,
      ).toEqual([]);
    }
  });
});

describe("kmySyncDifferingKeys", () => {
  it("names only keys in the file with a different hash and every row present", () => {
    const keys = new Map([
      ["T1", storedKey({ kmyTransactionId: "T1", sourceHash: "same" })],
      ["T2", storedKey({ kmyTransactionId: "T2" })],
      ["T3", storedKey({ kmyTransactionId: "T3", rowsPresent: 0 })],
      ["T4", storedKey({ kmyTransactionId: "T4" })],
    ]);
    const hashes = new Map([
      ["T1", "same"],
      ["T2", "new"],
      ["T3", "new"],
    ]);
    expect(
      kmySyncDifferingKeys(hashes, 1, keys).map((key) => key.kmyTransactionId),
    ).toEqual(["T2"]);
  });
});

describe("planKmySyncUpdate: same shape (spec 5.3)", () => {
  const splitParent = (amounts: number[]) =>
    mappedRow({
      id: "m-p",
      amount: amounts.reduce((a, b) => a + b, 0),
      splits: amounts.map((amount, index) =>
        mappedSplit({ id: `m-s${index}`, amount }),
      ),
    });
  const dbParent = (count: number): KmySyncDbRow =>
    dbRow({
      id: "db-p",
      splits: Array.from({ length: count }, (_, index) =>
        dbSplit({ id: `db-s${index}` }),
      ),
    });

  it("pairs a split row's splits by position within their kind", () => {
    const plan = planKmySyncUpdate(
      { transactions: [dbParent(2)], investments: [] },
      kmyMappedGroups([splitParent([-10, -20])], []).get("T2"),
      ACCOUNTS,
    );
    expect(
      plan?.rows[0].splits.map((pair) => [pair.db.id, pair.mapped.id]),
    ).toEqual([
      ["db-s0", "m-s0"],
      ["db-s1", "m-s1"],
    ]);
  });

  it("refuses a split added or removed", () => {
    expect(
      planKmySyncUpdate(
        { transactions: [dbParent(2)], investments: [] },
        kmyMappedGroups([splitParent([-10, -20, -5])], []).get("T2"),
        ACCOUNTS,
      ),
    ).toBeNull();
  });

  it("refuses a category row turned into a transfer", () => {
    const transfer = [
      mappedRow({ id: "m-a", isTransfer: true, linkedTransactionId: "m-b" }),
      mappedRow({
        id: "m-b",
        accountKey: "acct-2",
        amount: 120,
        isTransfer: true,
        linkedTransactionId: "m-a",
      }),
    ];
    expect(
      planKmySyncUpdate(
        { transactions: [dbRow({ id: "db-1" })], investments: [] },
        kmyMappedGroups(transfer, []).get("T2"),
        ACCOUNTS,
      ),
    ).toBeNull();
  });

  it("pairs a transfer split's far row through its split", () => {
    const mapped = [
      mappedRow({
        id: "m-p",
        splits: [
          mappedSplit({ id: "m-s0", amount: -60 }),
          mappedSplit({
            id: "m-s1",
            kind: SplitKind.TRANSFER,
            transferAccountKey: "acct-2",
            linkedTransactionId: "m-far",
            amount: -70,
          }),
        ],
        amount: -130,
      }),
      mappedRow({
        id: "m-far",
        accountKey: "acct-2",
        amount: 70,
        isTransfer: true,
        linkedTransactionId: "m-p",
      }),
    ];
    const db: KmySyncDbGroup = {
      transactions: [
        dbRow({
          id: "db-far",
          accountId: SAVINGS,
          isTransfer: true,
          linkedTransactionId: "db-p",
        }),
        dbRow({
          id: "db-p",
          splits: [
            dbSplit({
              id: "db-s1",
              kind: SplitKind.TRANSFER,
              transferAccountId: SAVINGS,
              linkedTransactionId: "db-far",
            }),
            dbSplit({ id: "db-s0" }),
          ],
        }),
      ],
      investments: [],
    };
    const plan = planKmySyncUpdate(
      db,
      kmyMappedGroups(mapped, []).get("T2"),
      ACCOUNTS,
    );
    expect(plan?.rows.map((row) => [row.db.id, row.mapped.id])).toEqual([
      ["db-p", "m-p"],
      ["db-far", "m-far"],
    ]);
    expect(
      plan?.rows[0].splits.map((pair) => [pair.db.id, pair.mapped.id]),
    ).toEqual([
      ["db-s1", "m-s1"],
      ["db-s0", "m-s0"],
    ]);
  });

  it("treats two rows of one shape as a changed shape", () => {
    const mapped = [
      mappedRow({ id: "m-1" }),
      mappedRow({ id: "m-2", amount: -5 }),
    ];
    expect(
      planKmySyncUpdate(
        {
          transactions: [dbRow({ id: "db-1" }), dbRow({ id: "db-2" })],
          investments: [],
        },
        kmyMappedGroups(mapped, []).get("T2"),
        ACCOUNTS,
      ),
    ).toBeNull();
  });
});

import { SplitKind } from "../../../transactions/entities/split-kind.enum";
import { TransactionStatus } from "../../../transactions/entities/transaction.entity";
import type { MappedTransaction } from "../../mny/model/mny-import-model";
import { fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import type { KmySyncDbRow } from "./kmy-sync-fingerprint";
import type { KmySyncUpdatePlan } from "./kmy-sync-shape";
import { applyKmySyncUpdates } from "./kmy-sync-update";

function dbRow(over: Partial<KmySyncDbRow> = {}): KmySyncDbRow {
  return {
    id: "t-1",
    accountId: "acc-1",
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

function mapped(over: Partial<MappedTransaction> = {}): MappedTransaction {
  return {
    id: "m-1",
    handle: 2,
    accountKey: "acct-1",
    transactionDate: "2026-11-05",
    amount: -125.4,
    currencyCode: "CAD",
    exchangeRate: 1.123456789012,
    reconciledDate: null,
    status: TransactionStatus.CLEARED,
    payeeHandle: 5,
    categoryHandle: 7,
    description: "Hydro",
    referenceNumber: "101",
    isTransfer: false,
    linkedTransactionId: null,
    splits: [],
    collapsedTradeHandle: null,
    tagHandles: [3],
    sourceId: "T2",
    ...over,
  };
}

const INPUT = {
  categoryIdByHandle: new Map([
    [7, "cat-7"],
    [8, "cat-8"],
  ]),
  payeeIdByHandle: new Map([[5, "pay-5"]]),
  payeeNameByHandle: new Map([[5, "Hydro One"]]),
  tagIdByHandle: new Map([
    [3, "tag-3"],
    [4, "tag-4"],
  ]),
  moneyPlaces: new Map([["CAD", 4]]),
};

/** The contribution read answers `before`, then `after`, per row in turn. */
function contributions(values: string[]) {
  let call = 0;
  return fakeSyncManager([
    {
      match: "AS contribution",
      rows: () => [{ contribution: values[call++] ?? "0" }],
    },
  ]);
}

describe("applyKmySyncUpdates (spec 6.2)", () => {
  it("writes only the changeable columns and moves the balance by the change in contribution", async () => {
    const fake = contributions(["-120.00000000", "-125.40000000"]);
    const plan: KmySyncUpdatePlan = {
      rows: [{ db: dbRow(), mapped: mapped(), splits: [] }],
    };
    const result = await applyKmySyncUpdates(fake.manager, [plan], INPUT);

    const update = fake.repositories.get("Transaction")?.update;
    expect(update).toHaveBeenCalledWith(
      { id: "t-1" },
      {
        transactionDate: "2026-11-05",
        amount: -125.4,
        exchangeRate: 1.123456789,
        status: TransactionStatus.CLEARED,
        reconciledDate: null,
        payeeId: "pay-5",
        payeeName: "Hydro One",
        categoryId: "cat-7",
        description: "Hydro",
        referenceNumber: "101",
      },
    );
    const delta = fake.callsWith("UPDATE accounts");
    expect(delta).toHaveLength(1);
    expect(delta[0].params).toEqual([-5.4, "acc-1"]);
    // Tags replaced with the file's.
    expect(fake.callsWith("DELETE FROM transaction_tags")[0].params).toEqual([
      ["t-1"],
    ]);
    expect(
      fake.repositories.get("TransactionTag")?.insert,
    ).toHaveBeenCalledWith([{ transactionId: "t-1", tagId: "tag-3" }]);
    // The rules pass sees the Monize row.
    expect(result.rows[0].id).toBe("t-1");
    expect([...result.affectedAccountIds]).toEqual(["acc-1"]);
  });

  it("moves nothing when the contribution does not change (a future or VOID row)", async () => {
    const fake = contributions(["0", "0"]);
    await applyKmySyncUpdates(
      fake.manager,
      [
        {
          rows: [
            {
              db: dbRow(),
              mapped: mapped({ payeeHandle: null, exchangeRate: null }),
              splits: [],
            },
          ],
        },
      ],
      INPUT,
    );
    expect(fake.callsWith("UPDATE accounts")).toHaveLength(0);
    expect(
      fake.repositories.get("Transaction")?.update.mock.calls[0][1],
    ).toMatchObject({ payeeId: null, payeeName: null, exchangeRate: null });
  });

  it("adds the whole amount when a row moves into the past, and removes it the other way", async () => {
    const intoPast = contributions(["0", "-125.40000000"]);
    await applyKmySyncUpdates(
      intoPast.manager,
      [{ rows: [{ db: dbRow(), mapped: mapped(), splits: [] }] }],
      INPUT,
    );
    expect(intoPast.callsWith("UPDATE accounts")[0].params[0]).toBe(-125.4);

    const intoFuture = contributions(["-120.00000000", "0"]);
    await applyKmySyncUpdates(
      intoFuture.manager,
      [{ rows: [{ db: dbRow(), mapped: mapped(), splits: [] }] }],
      INPUT,
    );
    expect(intoFuture.callsWith("UPDATE accounts")[0].params[0]).toBe(120);
  });

  it("updates split lines by position, replaces their tags and reports the transfer account", async () => {
    const fake = contributions(["-130", "-130"]);
    const db = dbRow({
      splits: [
        {
          id: "s-1",
          kind: SplitKind.CATEGORY,
          categoryId: "cat-7",
          transferAccountId: null,
          linkedTransactionId: null,
          amount: "-60",
          memo: null,
          tagIds: [],
        },
        {
          id: "s-2",
          kind: SplitKind.TRANSFER,
          categoryId: null,
          transferAccountId: "acc-2",
          linkedTransactionId: "t-far",
          amount: "-70",
          memo: null,
          tagIds: [],
        },
      ],
    });
    const split = (
      id: string,
      kind: SplitKind,
      amount: number,
      tags: number[],
    ) => ({
      id,
      kind,
      categoryHandle: kind === SplitKind.CATEGORY ? 8 : null,
      transferAccountKey: kind === SplitKind.TRANSFER ? "acct-2" : null,
      linkedTransactionId: null,
      investmentHandle: null,
      amount,
      memo: "memo",
      tagHandles: tags,
    });
    const result = await applyKmySyncUpdates(
      fake.manager,
      [
        {
          rows: [
            {
              db,
              mapped: mapped({ amount: -130 }),
              splits: [
                {
                  db: db.splits[0],
                  mapped: split("m-1", SplitKind.CATEGORY, -55, [4]),
                },
                {
                  db: db.splits[1],
                  mapped: split("m-2", SplitKind.TRANSFER, -75, []),
                },
              ],
            },
          ],
        },
      ],
      INPUT,
    );
    const splitUpdate = fake.repositories.get("TransactionSplit")?.update;
    expect(splitUpdate).toHaveBeenCalledWith(
      { id: "s-1" },
      { categoryId: "cat-8", amount: -55, memo: "memo" },
    );
    expect(splitUpdate).toHaveBeenCalledWith(
      { id: "s-2" },
      expect.objectContaining({ amount: -75 }),
    );
    expect(
      fake.callsWith("DELETE FROM transaction_split_tags")[0].params,
    ).toEqual([["s-1", "s-2"]]);
    expect(
      fake.repositories.get("TransactionSplitTag")?.insert,
    ).toHaveBeenCalledWith([{ transactionSplitId: "s-1", tagId: "tag-4" }]);
    expect([...result.affectedAccountIds].sort()).toEqual(["acc-1", "acc-2"]);
  });

  it("writes nothing for no plan", async () => {
    const fake = fakeSyncManager();
    const result = await applyKmySyncUpdates(fake.manager, [], INPUT);
    expect(result.rows).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it("reads a missing row's contribution as zero", async () => {
    const fake = fakeSyncManager([{ match: "AS contribution", rows: [] }]);
    await applyKmySyncUpdates(
      fake.manager,
      [{ rows: [{ db: dbRow(), mapped: mapped(), splits: [] }] }],
      { ...INPUT, moneyPlaces: undefined },
    );
    expect(fake.callsWith("UPDATE accounts")).toHaveLength(0);
  });
});

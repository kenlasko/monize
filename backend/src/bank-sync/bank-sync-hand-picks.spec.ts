import type { EntityManager } from "typeorm";
import type { PairableTransaction } from "../import-preview/possible-duplicates";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import {
  checkHandPicks,
  handPickActions,
  transactionVersion,
} from "./bank-sync-hand-picks";
import { ACCOUNT_ID, USER_ID } from "./bank-sync-testing";

const shown: PairableTransaction = {
  transaction: {
    id: "tx-1",
    transactionDate: "2026-09-08",
    amount: -20,
    payeeName: "Corner shop",
    categoryName: null,
    description: null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isTransfer: false,
    isSplit: false,
    transferAccountName: null,
    transferAccountId: null,
    externalId: null,
  },
  updatedAtEpoch: "1788000000.123456",
  sharedManaged: false,
};
const changed = (
  over: Partial<PairableTransaction["transaction"]>,
): PairableTransaction => ({
  ...shown,
  transaction: { ...shown.transaction, ...over },
});

describe("transactionVersion", () => {
  it("is the same for the same transaction, as a SHA-256", () => {
    expect(transactionVersion(shown)).toBe(transactionVersion({ ...shown }));
    expect(transactionVersion(shown)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("moves with every write, whatever it changed", () => {
    expect(
      transactionVersion({ ...shown, updatedAtEpoch: "1788000000.123457" }),
    ).not.toBe(transactionVersion(shown));
  });

  it.each([
    ["the date", { transactionDate: "2026-09-09" }],
    ["the amount", { amount: -20.01 }],
    ["the reference", { referenceNumber: "R" }],
    ["the status", { status: TransactionStatus.RECONCILED }],
    ["becoming a transfer", { isTransfer: true }],
    ["becoming a split", { isSplit: true }],
    ["the other account", { transferAccountId: "acc-2" }],
  ])("moves with %s, even when the write time did not", (_label, over) => {
    expect(transactionVersion(changed(over))).not.toBe(
      transactionVersion(shown),
    );
  });
});

describe("handPickActions", () => {
  it("offers merge and keep, and only keep for a reconciled transaction", () => {
    expect(handPickActions(shown)).toEqual(["merge", "keep"]);
    expect(handPickActions(changed({ isTransfer: true }))).toEqual([
      "merge",
      "keep",
    ]);
    expect(
      handPickActions(changed({ status: TransactionStatus.RECONCILED })),
    ).toEqual(["keep"]);
  });

  it("offers only keep for one booked in Shared expenses", () => {
    expect(handPickActions({ ...shown, sharedManaged: true })).toEqual([
      "keep",
    ]);
  });
});

describe("checkHandPicks", () => {
  it("asks the register nothing when nothing was picked", async () => {
    const m = { query: jest.fn() };
    await expect(
      checkHandPicks(m as unknown as EntityManager, USER_ID, ACCOUNT_ID, []),
    ).resolves.toEqual(new Map());
    expect(m.query).not.toHaveBeenCalled();
  });

  it("looks the transactions up by user and account, leaving out what cannot be matched", async () => {
    const m = { query: jest.fn().mockResolvedValue([]) };
    await expect(
      checkHandPicks(m as unknown as EntityManager, USER_ID, ACCOUNT_ID, [
        {
          key: "ref:1",
          bankDate: "2026-09-10",
          transactionId: "tx-1",
          version: "00",
          action: "keep",
        },
      ]),
    ).rejects.toThrow("was changed, deleted or matched");
    const [sql, params] = m.query.mock.calls[0];
    expect(params).toEqual([USER_ID, ACCOUNT_ID, ["tx-1"]]);
    for (const condition of [
      "t.user_id = $1",
      "t.account_id = $2",
      "t.status <> 'VOID'",
      "t.parent_transaction_id IS NULL",
      "FROM investment_transactions",
      "FROM bank_sync_imported_transactions",
    ]) {
      expect(sql).toContain(condition);
    }
  });
});

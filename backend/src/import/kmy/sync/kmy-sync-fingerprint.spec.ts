import { fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import {
  KmySyncDbGroup,
  kmySyncFingerprintOf,
  kmySyncGroupOf,
  readKmySyncRows,
} from "./kmy-sync-fingerprint";

const TX = {
  id: "t-2",
  account_id: "acc-1",
  transaction_date: "2026-11-05",
  amount: "-120.00000000",
  currency_code: "CAD",
  exchange_rate: "1.0000000000",
  status: "UNRECONCILED",
  reconciled_date: null,
  payee_id: "pay-1",
  payee_name: "Hydro",
  category_id: "cat-1",
  description: null,
  reference_number: null,
  is_transfer: false,
  linked_transaction_id: null,
};

function rowsManager() {
  return fakeSyncManager([
    {
      match: "FROM transaction_splits",
      rows: [
        {
          id: "s-b",
          transaction_id: "t-2",
          kind: "category",
          category_id: "cat-2",
          transfer_account_id: null,
          linked_transaction_id: null,
          amount: "-20.00000000",
          memo: null,
        },
        {
          id: "s-a",
          transaction_id: "t-2",
          kind: "category",
          category_id: "cat-1",
          transfer_account_id: null,
          linked_transaction_id: null,
          amount: "-100.00000000",
          memo: "m",
        },
      ],
    },
    {
      match: "FROM transaction_tags",
      rows: [
        { row_id: "t-2", tag_id: "tag-b" },
        { row_id: "t-2", tag_id: "tag-a" },
      ],
    },
    {
      match: "FROM transaction_split_tags",
      rows: [{ row_id: "s-a", tag_id: "tag-c" }],
    },
    {
      match: "FROM transactions",
      rows: [TX, { ...TX, id: "t-1", is_transfer: null }],
    },
    {
      match: "FROM investment_transactions",
      rows: [
        {
          id: "i-1",
          account_id: "acc-9",
          action: "BUY",
          transaction_date: "2026-11-05",
          security_id: "sec-1",
          quantity: "10.00000000",
          price: "12.0000000000",
          commission: "1.00000000",
          total_amount: "121.00000000",
          description: null,
          transaction_id: "t-1",
        },
      ],
    },
  ]);
}

describe("readKmySyncRows", () => {
  it("reads rows as text, splits in id order and tags sorted", async () => {
    const rows = await readKmySyncRows(rowsManager().manager, {
      transactionIds: ["t-2", "t-1", "t-2"],
      investmentIds: ["i-1"],
    });
    const row = rows.transactions.get("t-2");
    expect(row?.amount).toBe("-120.00000000");
    expect(row?.tagIds).toEqual(["tag-a", "tag-b"]);
    expect(row?.splits.map((split) => split.id)).toEqual(["s-a", "s-b"]);
    expect(row?.splits[0].tagIds).toEqual(["tag-c"]);
    expect(rows.transactions.get("t-1")?.isTransfer).toBe(false);
    expect(rows.investments.get("i-1")?.totalAmount).toBe("121.00000000");
  });

  it("reads no split tags when there are no splits, and nothing for no ids", async () => {
    const fake = fakeSyncManager([{ match: "FROM transactions", rows: [TX] }]);
    await readKmySyncRows(fake.manager, {
      transactionIds: ["t-2"],
      investmentIds: [],
    });
    expect(fake.callsWith("transaction_split_tags")).toHaveLength(0);
    const empty = fakeSyncManager();
    await readKmySyncRows(empty.manager, {
      transactionIds: [],
      investmentIds: [],
    });
    expect(empty.calls).toHaveLength(0);
  });
});

describe("kmySyncFingerprintOf (spec 4.5)", () => {
  let group: KmySyncDbGroup;
  beforeAll(async () => {
    const ids = { transactionIds: ["t-2", "t-1"], investmentIds: ["i-1"] };
    group = kmySyncGroupOf(
      await readKmySyncRows(rowsManager().manager, ids),
      ids,
    );
  });

  it("orders the group by id and leaves out a row that is gone", () => {
    expect(group.transactions.map((row) => row.id)).toEqual(["t-1", "t-2"]);
    const partial = kmySyncGroupOf(
      {
        transactions: new Map([["t-1", group.transactions[0]]]),
        investments: new Map(),
      },
      { transactionIds: ["t-1", "t-gone"], investmentIds: ["i-gone"] },
    );
    expect(partial.transactions).toHaveLength(1);
    expect(partial.investments).toHaveLength(0);
  });

  it("is a stable hex SHA-256", () => {
    expect(kmySyncFingerprintOf(group)).toMatch(/^[0-9a-f]{64}$/);
    expect(kmySyncFingerprintOf(group)).toBe(kmySyncFingerprintOf(group));
  });

  it("does not change with payee_name, which a payee rename rewrites", () => {
    const renamed: KmySyncDbGroup = {
      ...group,
      transactions: group.transactions.map((row) => ({
        ...row,
        payeeName: "Hydro One",
      })),
    };
    expect(kmySyncFingerprintOf(renamed)).toBe(kmySyncFingerprintOf(group));
  });

  it.each([
    ["amount", { amount: "-121.00000000" }],
    ["date", { transactionDate: "2026-11-06" }],
    ["status", { status: "CLEARED" }],
    ["payee", { payeeId: "pay-2" }],
    ["category", { categoryId: "cat-9" }],
    ["description", { description: "x" }],
    ["tags", { tagIds: ["tag-a"] }],
    ["link", { linkedTransactionId: "t-9" }],
  ])("changes when a row's %s changes", (_field, change) => {
    const edited: KmySyncDbGroup = {
      ...group,
      transactions: group.transactions.map((row) =>
        row.id === "t-2" ? { ...row, ...change } : row,
      ),
    };
    expect(kmySyncFingerprintOf(edited)).not.toBe(kmySyncFingerprintOf(group));
  });

  it("changes when a split's kind or link changes, or an investment row does", () => {
    const split = (change: object): KmySyncDbGroup => ({
      ...group,
      transactions: group.transactions.map((row) =>
        row.id === "t-2"
          ? {
              ...row,
              splits: row.splits.map((s, i) =>
                i === 0 ? { ...s, ...change } : s,
              ),
            }
          : row,
      ),
    });
    expect(kmySyncFingerprintOf(split({ kind: "transfer" }))).not.toBe(
      kmySyncFingerprintOf(group),
    );
    expect(
      kmySyncFingerprintOf(split({ linkedTransactionId: "t-9" })),
    ).not.toBe(kmySyncFingerprintOf(group));
    expect(
      kmySyncFingerprintOf({
        ...group,
        investments: group.investments.map((row) => ({
          ...row,
          quantity: "11.00000000",
        })),
      }),
    ).not.toBe(kmySyncFingerprintOf(group));
  });
});

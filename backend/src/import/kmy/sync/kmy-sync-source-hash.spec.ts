import { SplitInit, rawTransaction } from "../__fixtures__/kmy-raw-builders";
import type { KmyTransaction } from "../model/kmy-raw";
import { KMY_SYNC_HASH_VERSION, kmySourceHash } from "./kmy-sync-source-hash";

const splits: SplitInit[] = [
  {
    account: "A000001",
    value: "-4500/100",
    payee: "P000001",
    memo: "weekly shop",
    number: "101",
    reconcileFlag: 1,
    reconcileDate: "2026-11-03",
    tags: ["G000002", "G000001"],
  },
  { account: "A000010", value: "4500/100" },
];

function base(overrides: Partial<KmyTransaction> = {}): KmyTransaction {
  return {
    ...rawTransaction({
      id: "T000000000000000001",
      postDate: "2026-11-02",
      memo: "Groceries",
      splits,
    }),
    ...overrides,
  };
}

function withSplit(
  index: number,
  change: Partial<KmyTransaction["splits"][number]>,
): KmyTransaction {
  const transaction = base();
  return {
    ...transaction,
    splits: transaction.splits.map((split, at) =>
      at === index ? { ...split, ...change } : split,
    ),
  };
}

describe("kmySourceHash", () => {
  it("is a hex SHA-256 at the current version", () => {
    expect(KMY_SYNC_HASH_VERSION).toBe(1);
    expect(kmySourceHash(base())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is null for a version this release cannot compute", () => {
    expect(kmySourceHash(base(), 2)).toBeNull();
  });

  it("does not change with what is not hashed", () => {
    const hash = kmySourceHash(base());
    // Re-saved: a new ordinal (a transaction added before it), split ids
    // renumbered, KVPs (entrydate lives there), bank ids and cost centers.
    const resaved: KmyTransaction = {
      ...base(),
      ordinal: 42,
      kvp: new Map([["entrydate", "2026-12-01"]]),
      splits: base().splits.map((split, index) => ({
        ...split,
        ordinal: index + 7,
        bankId: "bank-123",
        costCenter: "C000001",
      })),
    };
    expect(kmySourceHash(resaved)).toBe(hash);
  });

  it("sorts tag ids, so their order is not an edit", () => {
    expect(kmySourceHash(withSplit(0, { tags: ["G000001", "G000002"] }))).toBe(
      kmySourceHash(base()),
    );
  });

  it("reads a rational by value, not by how it was written", () => {
    // The reader reduces every rational, so -4500/100 and -45/1 are one value.
    expect(kmySourceHash(withSplit(0, { value: { num: -45n, den: 1n } }))).toBe(
      kmySourceHash(base()),
    );
  });

  it.each<[string, KmyTransaction]>([
    ["postDate", base({ postDate: "2026-11-03" })],
    ["memo", base({ memo: "Groceries!" })],
    ["commodity", base({ commodity: "CAD" })],
    ["split account", withSplit(0, { account: "A000002" })],
    ["split payee", withSplit(0, { payee: "P000002" })],
    ["split value", withSplit(0, { value: { num: -4540n, den: 100n } })],
    ["split shares", withSplit(0, { shares: { num: -1n, den: 1n } })],
    ["split price", withSplit(0, { price: { num: 2n, den: 1n } })],
    ["split action", withSplit(0, { action: "Buy" })],
    ["split reconcile flag", withSplit(0, { reconcileFlag: 2 })],
    ["split reconcile date", withSplit(0, { reconcileDate: "2026-11-04" })],
    ["split memo", withSplit(0, { memo: "monthly shop" })],
    ["split number", withSplit(0, { number: "102" })],
    ["split tags", withSplit(0, { tags: ["G000001"] })],
    ["split order", { ...base(), splits: [...base().splits].reverse() }],
    [
      "a split added",
      { ...base(), splits: [...base().splits, base().splits[1]] },
    ],
  ])("changes when the %s changes", (_field, changed) => {
    expect(kmySourceHash(changed)).not.toBe(kmySourceHash(base()));
  });

  it("tells an absent value from an empty one", () => {
    expect(kmySourceHash(base({ postDate: null }))).not.toBe(
      kmySourceHash(base({ postDate: "" })),
    );
    expect(kmySourceHash(withSplit(0, { payee: null }))).not.toBe(
      kmySourceHash(withSplit(0, { payee: "" })),
    );
  });
});

import {
  rawTransaction,
  syntheticKmyFile,
} from "../__fixtures__/kmy-raw-builders";
import { mapKmyFile } from "../map/kmy-map-file";
import { kmySourceHash } from "./kmy-sync-source-hash";
import {
  KMY_SYNC_ID_MAX_LENGTH,
  kmySyncKeys,
  kmySyncSource,
  kmySyncStoredId,
  withSourceIds,
} from "./kmy-sync-keys";

const INPUT = {
  userDefaultCurrency: "CAD",
  phoneRegion: null,
  coinDecimals: new Map<string, number>(),
  asOf: "2026-06-01",
};

describe("kmySyncKeys", () => {
  it("keys a transaction by its id", () => {
    const transactions = [
      { ...rawTransaction({ id: "T1", splits: [] }), ordinal: 1 },
      { ...rawTransaction({ id: "T2", splits: [] }), ordinal: 2 },
    ];
    expect([...kmySyncKeys(transactions)]).toEqual([
      [1, "T1"],
      [2, "T2"],
    ]);
  });

  it("keeps the bare id for the first copy and suffixes a later one with its post date", () => {
    const transactions = [
      {
        ...rawTransaction({ id: "T1", postDate: "2026-01-01", splits: [] }),
        ordinal: 1,
      },
      {
        ...rawTransaction({ id: "T1", postDate: "2026-01-02", splits: [] }),
        ordinal: 2,
      },
    ];
    expect([...kmySyncKeys(transactions).values()]).toEqual([
      "T1",
      "T1@2026-01-02",
    ]);
    // Without the later copy, the first keeps its key.
    expect([...kmySyncKeys([transactions[0]]).values()]).toEqual(["T1"]);
  });
});

describe("kmySyncStoredId", () => {
  it("keeps an id that fits the column and hashes a longer one, stably", () => {
    expect(kmySyncStoredId("T000000000000000001")).toBe("T000000000000000001");
    const long = `T${"9".repeat(KMY_SYNC_ID_MAX_LENGTH)}`;
    const stored = kmySyncStoredId(long);
    expect(stored).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(stored.length).toBeLessThanOrEqual(KMY_SYNC_ID_MAX_LENGTH);
    expect(kmySyncStoredId(long)).toBe(stored);
    expect(kmySyncStoredId(`${long}#cash`)).not.toBe(stored);
  });

  it("stores a long repeated transaction id under its hashed key", () => {
    const id = `T${"1".repeat(95)}`;
    const keys = kmySyncKeys([
      {
        ...rawTransaction({ id, postDate: "2026-01-01", splits: [] }),
        ordinal: 1,
      },
      {
        ...rawTransaction({ id, postDate: "2026-01-02", splits: [] }),
        ordinal: 2,
      },
    ]);
    for (const key of keys.values()) {
      expect(key.length).toBeLessThanOrEqual(KMY_SYNC_ID_MAX_LENGTH);
    }
    expect(new Set(keys.values()).size).toBe(2);
  });
});

describe("withSourceIds", () => {
  it("sets the key by handle and leaves an unkeyed row alone", () => {
    const keys = new Map([[3, "T3"]]);
    expect(
      withSourceIds([{ handle: 3 }, { handle: 4 }, { handle: null }], keys),
    ).toEqual([{ handle: 3, sourceId: "T3" }, { handle: 4 }, { handle: null }]);
  });
});

describe("kmySyncSource", () => {
  it("hashes every transaction under its key", () => {
    const transaction = {
      ...rawTransaction({ id: "T1", splits: [{ account: "A1", value: "1" }] }),
      ordinal: 1,
    };
    const source = kmySyncSource("f", [transaction], new Map([[1, "T1"]]));
    expect(source.fileId).toBe("f");
    expect(source.hashVersion).toBe(1);
    expect(source.sourceHashes.get("T1")).toBe(kmySourceHash(transaction));
  });
});

describe("mapKmyFile: sourceId on the mapped model (sync spec 4.3)", () => {
  const raw = syntheticKmyFile();
  const parsed = mapKmyFile(raw, INPUT);
  const rawIds = (items: readonly { id: string }[]) =>
    new Set(items.map((item) => item.id));

  it("carries the KMyMoney id of every account, a synthesized cash side as <id>#cash", () => {
    const ids = rawIds(raw.accounts);
    for (const account of parsed.accounts.accounts) {
      const id = account.sourceId as string;
      expect(ids.has(id.replace(/#cash$/, ""))).toBe(true);
    }
    expect(
      new Set(parsed.accounts.accounts.map((account) => account.sourceId)).size,
    ).toBe(parsed.accounts.accounts.length);
  });

  it("carries the KMyMoney account id of every category", () => {
    const byOrdinal = new Map(raw.accounts.map((a) => [a.ordinal, a.id]));
    expect(parsed.categories.categories.length).toBeGreaterThan(0);
    for (const category of parsed.categories.categories) {
      expect(category.sourceId).toBe(byOrdinal.get(category.handle));
    }
  });

  it("carries the KMyMoney id of every payee, tag, security and bill", () => {
    const pairs: [
      readonly { handle: number; sourceId?: string }[],
      readonly { ordinal: number; id: string }[],
    ][] = [
      [parsed.payees.payees, raw.payees],
      [parsed.tags.tags, raw.tags],
      [parsed.securities.securities, raw.securities],
      [parsed.bills.bills, raw.schedules],
    ];
    for (const [mapped, source] of pairs) {
      const byOrdinal = new Map(source.map((item) => [item.ordinal, item.id]));
      expect(mapped.length).toBeGreaterThan(0);
      for (const item of mapped) {
        expect(item.sourceId).toBe(byOrdinal.get(item.handle));
      }
    }
  });

  it("carries the KMyMoney transaction id of every banking and investment row", () => {
    const byOrdinal = new Map(raw.transactions.map((t) => [t.ordinal, t.id]));
    const rows = [
      ...parsed.transactions.transactions,
      ...parsed.investments.transactions,
    ];
    expect(parsed.investments.transactions.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.sourceId).toBe(byOrdinal.get(row.handle as number));
    }
  });

  it("hashes every transaction of the file", () => {
    expect(parsed.kmySync?.sourceHashes.size).toBe(raw.transactions.length);
    expect(parsed.kmySync?.fileId).toBeNull();
    expect(
      mapKmyFile({ ...raw, fileInfo: { ...raw.fileInfo, fileId: "x" } }, INPUT)
        .kmySync?.fileId,
    ).toBe("x");
  });
});

import { fakeSyncManager } from "../__fixtures__/kmy-sync-manager";
import { KMY_SYNC_ID_MAX_LENGTH, kmySyncStoredId } from "./kmy-sync-keys";
import {
  insertKmyKeylessMarker,
  insertKmySyncKeys,
  lockKmySyncGroups,
  markKmySyncKeysDeleted,
  readKmySyncEntities,
  readKmySyncKeyRows,
  readKmySyncKeys,
  recordKmySyncEntities,
  refreshKmySyncKeys,
  upsertKmySyncFile,
} from "./kmy-sync-store";

describe("kmy-sync-store", () => {
  it("reads the entity map by kind and KMyMoney id", async () => {
    const fake = fakeSyncManager([
      {
        match: "FROM kmy_sync_entities",
        rows: [
          { kind: "account", kmy_id: "A1", target_id: "acc-1" },
          { kind: "account", kmy_id: "A1#cash", target_id: "acc-2" },
          { kind: "payee", kmy_id: "P1", target_id: "pay-1" },
        ],
      },
    ]);
    const map = await readKmySyncEntities(fake.manager, "sf-1");
    expect(map.get("account")?.get("A1#cash")).toBe("acc-2");
    expect(map.get("payee")?.get("P1")).toBe("pay-1");
    expect(fake.calls[0].params).toEqual(["sf-1"]);
  });

  it("records each new mapping once, in its kind's column, under its stored id", async () => {
    const fake = fakeSyncManager();
    const long = `A${"9".repeat(KMY_SYNC_ID_MAX_LENGTH)}`;
    await recordKmySyncEntities(fake.manager, "user-1", "sf-1", [
      { kind: "account", kmyId: "A1", targetId: "acc-1" },
      { kind: "account", kmyId: "A1", targetId: "acc-1" },
      { kind: "account", kmyId: long, targetId: "acc-9" },
      { kind: "schedule", kmyId: "SCH1", targetId: "st-1" },
    ]);
    const accounts = fake.callsWith("account_id)");
    expect(accounts).toHaveLength(1);
    expect(accounts[0].sql).toContain(
      "ON CONFLICT (sync_file_id, kind, kmy_id) DO NOTHING",
    );
    expect(accounts[0].params).toEqual([
      "user-1",
      "sf-1",
      "account",
      "A1",
      "acc-1",
      kmySyncStoredId(long),
      "acc-9",
    ]);
    expect(fake.callsWith("scheduled_transaction_id)")[0].params).toEqual([
      "user-1",
      "sf-1",
      "schedule",
      "SCH1",
      "st-1",
    ]);
    expect(fake.calls).toHaveLength(2);
  });

  it("upserts the sync file and inserts the keyless marker without a conflict", async () => {
    const fake = fakeSyncManager([
      { match: "RETURNING id", rows: [{ id: "sf-1" }] },
    ]);
    await expect(upsertKmySyncFile(fake.manager, "user-1", "f")).resolves.toBe(
      "sf-1",
    );
    expect(fake.calls[0].sql).toContain("DO UPDATE SET last_synced_at");
    await insertKmyKeylessMarker(fake.manager, "user-1");
    expect(fake.calls[1].sql).toContain("NULL, CURRENT_TIMESTAMP");
    expect(fake.calls[1].sql).toContain("ON CONFLICT DO NOTHING");
  });

  it("reads every key with its linked-row count as numbers", async () => {
    const deleted = new Date("2026-11-01T00:00:00Z");
    const fake = fakeSyncManager([
      {
        match: "FROM kmy_sync_transactions",
        rows: [
          {
            id: "k-1",
            kmy_transaction_id: "T1",
            hash_version: "1",
            source_hash: "h",
            monize_fingerprint: "f",
            row_count: "2",
            source_deleted_at: deleted,
            rows_present: "1",
          },
        ],
      },
    ]);
    const keys = await readKmySyncKeys(fake.manager, "sf-1");
    expect(keys.get("T1")).toEqual({
      id: "k-1",
      kmyTransactionId: "T1",
      hashVersion: 1,
      sourceHash: "h",
      monizeFingerprint: "f",
      rowCount: 2,
      sourceDeletedAt: deleted,
      rowsPresent: 1,
    });
  });

  it("groups the linked rows of each key named", async () => {
    const fake = fakeSyncManager([
      {
        match: "FROM kmy_sync_transaction_rows",
        rows: [
          {
            sync_transaction_id: "k-1",
            transaction_id: "t-1",
            investment_transaction_id: null,
          },
          {
            sync_transaction_id: "k-1",
            transaction_id: null,
            investment_transaction_id: "i-1",
          },
          {
            sync_transaction_id: "k-9",
            transaction_id: "t-9",
            investment_transaction_id: null,
          },
        ],
      },
    ]);
    const rows = await readKmySyncKeyRows(fake.manager, ["k-1", "k-2"]);
    expect(rows.get("k-1")).toEqual({
      transactionIds: ["t-1"],
      investmentIds: ["i-1"],
    });
    expect(rows.get("k-2")).toEqual({ transactionIds: [], investmentIds: [] });
    expect(rows.has("k-9")).toBe(false);
    expect(await readKmySyncKeyRows(fakeSyncManager().manager, [])).toEqual(
      new Map(),
    );
  });

  it("locks accounts ascending, then rows, then splits (6.2)", async () => {
    const fake = fakeSyncManager([
      {
        match: "SELECT account_id AS id FROM transactions",
        rows: [{ id: "acc-b" }, { id: "acc-c" }],
      },
    ]);
    await lockKmySyncGroups(
      fake.manager,
      "user-1",
      [{ transactionIds: ["t-2", "t-1"], investmentIds: [] }],
      ["acc-a"],
    );
    const sqls = fake.calls.map((call) => call.sql);
    const accounts = sqls.findIndex((sql) => sql.includes("FROM accounts"));
    const rows = sqls.findIndex((sql) =>
      sql.includes(
        "FROM transactions\n      WHERE id = ANY($1) AND user_id = $2",
      ),
    );
    const splits = sqls.findIndex((sql) =>
      sql.includes("FROM transaction_splits\n      WHERE transaction_id"),
    );
    expect(accounts).toBeGreaterThan(-1);
    expect(fake.calls[accounts].params).toEqual([
      ["acc-a", "acc-b", "acc-c"],
      "user-1",
    ]);
    expect(rows).toBeGreaterThan(accounts);
    expect(splits).toBeGreaterThan(rows);
    expect(fake.calls[rows].params[0]).toEqual(["t-1", "t-2"]);
  });

  it("locks only the other accounts when no group differs", async () => {
    const fake = fakeSyncManager();
    await lockKmySyncGroups(fake.manager, "user-1", [], ["acc-a"]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].sql).toContain("FOR UPDATE");
    await lockKmySyncGroups(fake.manager, "user-1", []);
    expect(fake.calls).toHaveLength(1);
  });

  it("inserts keys with a plain INSERT and links their rows", async () => {
    const fake = fakeSyncManager([
      {
        match: "INSERT INTO kmy_sync_transactions",
        rows: [
          { id: "k-1", kmy_transaction_id: "T1" },
          { id: "k-2", kmy_transaction_id: "T2" },
        ],
      },
    ]);
    await insertKmySyncKeys(fake.manager, "user-1", "sf-1", [
      {
        kmyTransactionId: "T1",
        hashVersion: 1,
        sourceHash: "h1",
        fingerprint: "f1",
        rows: { transactionIds: ["t-1", "t-2"], investmentIds: ["i-1"] },
      },
      {
        kmyTransactionId: "T2",
        hashVersion: 1,
        sourceHash: "h2",
        fingerprint: "f2",
        rows: { transactionIds: [], investmentIds: [] },
      },
    ]);
    const keys = fake.callsWith("INSERT INTO kmy_sync_transactions")[0];
    expect(keys.sql).not.toContain("ON CONFLICT");
    expect(keys.params).toEqual([
      "user-1",
      "sf-1",
      "T1",
      1,
      "h1",
      "f1",
      3,
      "T2",
      1,
      "h2",
      "f2",
      0,
    ]);
    expect(
      fake.callsWith("INSERT INTO kmy_sync_transaction_rows")[0].params,
    ).toEqual([
      "user-1",
      "k-1",
      "t-1",
      null,
      "k-1",
      "t-2",
      null,
      "k-1",
      null,
      "i-1",
    ]);
  });

  it("refreshes a key and clears its deletion mark", async () => {
    const fake = fakeSyncManager();
    await refreshKmySyncKeys(fake.manager, [
      {
        keyId: "k-1",
        hashVersion: 1,
        sourceHash: "h",
        fingerprint: "f",
        rowCount: 2,
      },
    ]);
    expect(fake.calls[0].sql).toContain("source_deleted_at = NULL");
    expect(fake.calls[0].params).toEqual(["k-1", 1, "h", "f", 2]);
  });

  it("sets a deletion mark once and clears it", async () => {
    const fake = fakeSyncManager();
    await markKmySyncKeysDeleted(fake.manager, ["k-1"], true);
    await markKmySyncKeysDeleted(fake.manager, ["k-2"], false);
    await markKmySyncKeysDeleted(fake.manager, [], true);
    expect(fake.calls[0].sql).toContain("source_deleted_at IS NULL");
    expect(fake.calls[1].sql).toContain("SET source_deleted_at = NULL");
    expect(fake.calls).toHaveLength(2);
  });
});

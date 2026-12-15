import type { EntityManager } from "typeorm";
import type { BackupData } from "./backup-format";
import { BackupRestoreDatabaseService } from "./backup-restore-database.service";
import { PARAMETERS_NOT_LOGGED } from "../common/db/query-error-logger";
import {
  batchRestoreRows,
  MAX_BIND_PARAMETERS,
  MAX_ROWS_PER_INSERT,
  MAX_ROWS_PER_REPAIR,
  multiRowPlaceholders,
  PreparedRestoreRow,
  repairChunks,
} from "./restore-insert-batches";

/**
 * A restore sent one statement per row, so a large history spent most of its
 * half hour on round trips (issue #3057). These pin the grouping that replaced
 * it: fewer statements, the same rows, the same order, every bound held.
 */

/** Every batch the lazy batcher yields, drained into an array. */
function batchAll(...args: Parameters<typeof batchRestoreRows>) {
  return [...batchRestoreRows(...args)];
}

function row(values: Record<string, unknown>): PreparedRestoreRow {
  return { columns: Object.keys(values), values: Object.values(values) };
}

function schemaRows(columns: Record<string, string>) {
  return Object.entries(columns).map(([column_name, data_type]) => ({
    column_name,
    data_type,
    column_default: null,
  }));
}

describe("batchRestoreRows", () => {
  it("puts consecutive rows with one column list in one statement, in order", () => {
    const batches = batchAll([
      row({ id: "a", name: "A" }),
      row({ id: "b", name: "B" }),
      row({ id: "c", name: "C" }),
    ]);
    expect(batches).toEqual([
      {
        columns: ["id", "name"],
        rows: [
          ["a", "A"],
          ["b", "B"],
          ["c", "C"],
        ],
      },
    ]);
  });

  it("starts a new statement where the column list changes, so an omitted column keeps its default", () => {
    const batches = batchAll([
      row({ id: "a", name: "A" }),
      row({ id: "b" }),
      row({ id: "c", name: "C" }),
    ]);
    expect(batches.map((b) => b.columns)).toEqual([
      ["id", "name"],
      ["id"],
      ["id", "name"],
    ]);
    expect(batches.flatMap((b) => b.rows.map((r) => r[0]))).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("never sends a row with no columns", () => {
    expect(batchAll([{ columns: [], values: [] }])).toEqual([]);
  });

  it("yields a full batch while reading at most one row past it", () => {
    // The restore shapes rows lazily so it never holds a whole table twice;
    // that only holds while the batcher does not drain its source first.
    let pulled = 0;
    function* source() {
      for (let i = 0; i < 10; i++) {
        pulled++;
        yield row({ id: String(i) });
      }
    }
    const batches = batchRestoreRows(source(), {
      maxParameters: 1000,
      maxRows: 2,
      maxBytes: 1000,
    });
    const first = batches.next();
    expect(first.value?.rows).toEqual([["0"], ["1"]]);
    expect(pulled).toBe(3);
  });

  it("caps the rows per statement", () => {
    const rows = Array.from({ length: MAX_ROWS_PER_INSERT + 1 }, (_, i) =>
      row({ id: String(i) }),
    );
    const sizes = batchAll(rows).map((b) => b.rows.length);
    expect(sizes).toEqual([MAX_ROWS_PER_INSERT, 1]);
  });

  it("keeps every statement under PostgreSQL's bind-parameter limit", () => {
    const wide = Object.fromEntries(
      Array.from({ length: 100 }, (_, i) => [`c${i}`, i]),
    );
    const rows = Array.from({ length: MAX_ROWS_PER_INSERT }, () => row(wide));
    const batches = batchAll(rows);
    for (const batch of batches) {
      expect(batch.rows.length * batch.columns.length).toBeLessThanOrEqual(
        MAX_BIND_PARAMETERS,
      );
    }
    expect(batches.reduce((n, b) => n + b.rows.length, 0)).toBe(
      MAX_ROWS_PER_INSERT,
    );
  });

  it("splits on the byte budget and still sends a row larger than the budget alone", () => {
    const limits = { maxParameters: 1000, maxRows: 1000, maxBytes: 10 };
    const batches = batchAll(
      [
        row({ v: "aaaa" }),
        row({ v: "bbbb" }),
        row({ v: "cccc" }),
        row({ v: "x".repeat(50) }),
        row({ v: "dd" }),
      ],
      limits,
    );
    expect(batches.map((b) => b.rows.map((r) => r[0]))).toEqual([
      ["aaaa", "bbbb"],
      ["cccc"],
      ["x".repeat(50)],
      ["dd"],
    ]);
  });
});

describe("multiRowPlaceholders", () => {
  it("numbers every row's parameters in order and decodes bytea columns", () => {
    expect(
      multiRowPlaceholders(["id", "logo_data"], 2, new Set(["logo_data"])),
    ).toBe("($1, decode($2, 'base64')), ($3, decode($4, 'base64'))");
  });
});

describe("repairChunks", () => {
  it("pairs each row id with its reference and skips rows without one", () => {
    expect(
      repairChunks(
        [
          { id: "a", parent_id: "p" },
          { id: "b", parent_id: null },
          { id: "c" },
          { id: null, parent_id: "q" },
        ],
        "parent_id",
      ),
    ).toEqual([{ ids: ["a"], refs: ["p"] }]);
  });

  it("keeps every pair in file order, an id named twice included, for the UPDATE to resolve", () => {
    expect(
      repairChunks(
        [
          { id: "a", parent_id: "p1" },
          { id: "b", parent_id: "q" },
          { id: "a", parent_id: "p2" },
        ],
        "parent_id",
      ),
    ).toEqual([{ ids: ["a", "b", "a"], refs: ["p1", "q", "p2"] }]);
  });

  it("chunks a long list", () => {
    const rows = Array.from({ length: MAX_ROWS_PER_REPAIR + 2 }, (_, i) => ({
      id: `id-${i}`,
      ref: `ref-${i}`,
    }));
    expect(repairChunks(rows, "ref").map((c) => c.ids.length)).toEqual([
      MAX_ROWS_PER_REPAIR,
      2,
    ]);
  });
});

describe("BackupRestoreDatabaseService batching", () => {
  it("inserts a table's rows in one multi-row statement and counts each row", async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce(
        schemaRows({ id: "uuid", user_id: "uuid", name: "text" }),
      )
      .mockResolvedValue([]);
    const count = await new BackupRestoreDatabaseService().insertRows(
      { query } as unknown as EntityManager,
      "tags",
      [
        { id: "t1", user_id: "someone-else", name: "One" },
        { id: "t2", user_id: "someone-else", name: "Two" },
        { id: "t3", user_id: "someone-else", name: "Three" },
      ],
      "restoring-user",
    );

    expect(count).toBe(3);
    // The schema read, then exactly one INSERT.
    expect(query).toHaveBeenCalledTimes(2);
    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toBe(
      'INSERT INTO "tags" ("id", "user_id", "name") VALUES ' +
        "($1, $2, $3), ($4, $5, $6), ($7, $8, $9) ON CONFLICT DO NOTHING " +
        PARAMETERS_NOT_LOGGED,
    );
    expect(params).toEqual([
      "t1",
      "restoring-user",
      "One",
      "t2",
      "restoring-user",
      "Two",
      "t3",
      "restoring-user",
      "Three",
    ]);
  });

  it("repairs a deferred reference for many rows in one UPDATE, still confined to the user", async () => {
    const query = jest.fn().mockResolvedValue([]);
    await new BackupRestoreDatabaseService().restoreDeferredFkColumns(
      { query } as unknown as EntityManager,
      {
        version: 1,
        exportedAt: "2026-01-01T00:00:00Z",
        transactions: [
          { id: "t1", linked_transaction_id: "t2" },
          { id: "t2", linked_transaction_id: "t1" },
          { id: "t3", linked_transaction_id: null },
        ],
      } as Partial<BackupData> as BackupData,
      "restoring-user",
    );

    const updates = query.mock.calls.filter(([sql]) =>
      String(sql).includes('"linked_transaction_id"'),
    );
    expect(updates).toHaveLength(1);
    const [sql, params] = updates[0] as [string, unknown[]];
    expect(sql).toContain(
      "FROM unnest($1::uuid[], $2::uuid[]) WITH ORDINALITY AS u(ref, id, ord)",
    );
    // Per row id, the last pair in file order wins.
    expect(sql).toContain("SELECT DISTINCT ON (u.id) u.id, u.ref");
    expect(sql).toContain("ORDER BY u.id, u.ord DESC");
    expect(sql).toContain('"transactions".id = v.id');
    expect(sql).toContain("user_id = $3");
    expect(params).toEqual([["t2", "t1"], ["t1", "t2"], "restoring-user"]);
  });
});

/**
 * How a restore groups the rows of one table into multi-row statements.
 *
 * A restore used to send one `INSERT` per row and one Phase-3 `UPDATE` per
 * deferred reference. Each statement is a full round trip -- parse, plan, RLS
 * policy, triggers, then the reply -- and a large history is hundreds of
 * thousands of rows, so a restore spent most of half an hour waiting on round
 * trips (issue #3057). Grouping them changes the number of statements and
 * nothing about what is written: the rows are the same, in the same order, in
 * the same transaction, through the same triggers.
 *
 * - A multi-row `VALUES` keeps every per-row semantic the single-row form had.
 *   Row-level BEFORE triggers still fire once per row and see the rows inserted
 *   before it in the same statement; `ON CONFLICT DO NOTHING` still skips a row
 *   that conflicts, including one that conflicts with an earlier row of the same
 *   statement; a row with no `ON CONFLICT` that collides still aborts the
 *   restore.
 * - Only consecutive rows with the same column list share a statement, so the
 *   order is the file's and a column a row omits still takes its default rather
 *   than a NULL.
 * - Each statement is bounded by PostgreSQL's bind-parameter limit, a row cap
 *   and an approximate size budget (string length, not encoded bytes). A single
 *   row over the budget is sent alone, so a statement is never larger than the
 *   budget or its largest row, whichever is greater.
 * - Rows are batched as they are prepared (`batchRestoreRows` takes an
 *   iterable), so a restore holds at most one statement's worth of prepared
 *   rows beside the parsed document, as the per-row loop held one row.
 */

/** The protocol's parameter count is a 16-bit field. */
export const MAX_BIND_PARAMETERS = 65_535;

/** Rows per `INSERT`, before the parameter or size bound bites. */
export const MAX_ROWS_PER_INSERT = 1_000;

/**
 * Approximate parameter size per `INSERT`, in string length. The values are
 * already in memory as the parsed document; this bounds the extra copy the
 * driver serialises. A failing batch is logged without its parameters
 * (`PARAMETERS_NOT_LOGGED`, `common/db/query-error-logger.ts`).
 */
export const MAX_BYTES_PER_INSERT = 1024 * 1024;

/** Pairs per Phase-3 `UPDATE ... FROM unnest(...)`; two array parameters. */
export const MAX_ROWS_PER_REPAIR = 5_000;

/** One row ready to insert: its columns and the values in the same order. */
export interface PreparedRestoreRow {
  readonly columns: readonly string[];
  readonly values: readonly unknown[];
}

export interface RestoreBatchLimits {
  readonly maxParameters: number;
  readonly maxRows: number;
  readonly maxBytes: number;
}

export const DEFAULT_RESTORE_BATCH_LIMITS: RestoreBatchLimits = {
  maxParameters: MAX_BIND_PARAMETERS,
  maxRows: MAX_ROWS_PER_INSERT,
  maxBytes: MAX_BYTES_PER_INSERT,
};

/** One statement's worth of rows, all with `columns`. */
export interface RestoreInsertBatch {
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<readonly unknown[]>;
}

/** A rough size of a value as it travels; only ever compared to a budget. */
function approximateBytes(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (Buffer.isBuffer(value)) return value.length;
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + approximateBytes(item), 8);
  }
  return 8;
}

/**
 * Consecutive rows with the same column list, yielded wherever the next row
 * would take the statement past a limit. A row that alone exceeds the size
 * budget is a statement of its own; nothing is dropped. Lazy on both sides: a
 * full batch is yielded as soon as the row after it is read (that row is what
 * shows the batch is full), so the source runs at most one row ahead.
 */
export function* batchRestoreRows(
  rows: Iterable<PreparedRestoreRow>,
  limits: RestoreBatchLimits = DEFAULT_RESTORE_BATCH_LIMITS,
): Generator<RestoreInsertBatch> {
  let columns: readonly string[] = [];
  let key = "";
  let pending: Array<readonly unknown[]> = [];
  let pendingBytes = 0;

  for (const row of rows) {
    if (row.columns.length === 0) continue;
    const rowKey = row.columns.join("\u0000");
    const rowBytes = row.values.reduce<number>(
      (sum, value) => sum + approximateBytes(value),
      0,
    );
    const rowsByParameters = Math.max(
      1,
      Math.floor(limits.maxParameters / row.columns.length),
    );
    if (
      rowKey !== key ||
      pending.length >= Math.min(limits.maxRows, rowsByParameters) ||
      (pending.length > 0 && pendingBytes + rowBytes > limits.maxBytes)
    ) {
      if (pending.length > 0) yield { columns, rows: pending };
      pending = [];
      pendingBytes = 0;
      columns = row.columns;
      key = rowKey;
    }
    pending.push(row.values);
    pendingBytes += rowBytes;
  }
  if (pending.length > 0) yield { columns, rows: pending };
}

/**
 * The `VALUES` list for `rowCount` rows of `columns`, numbered from `$1` in row
 * order. A bytea column's placeholder is wrapped in `decode(..., 'base64')`,
 * the inverse of the export's `encode`.
 */
export function multiRowPlaceholders(
  columns: readonly string[],
  rowCount: number,
  byteaColumns: ReadonlySet<string>,
): string {
  const tuples: string[] = [];
  for (let row = 0; row < rowCount; row++) {
    const offset = row * columns.length;
    const placeholders = columns.map((column, i) =>
      byteaColumns.has(column)
        ? `decode($${offset + i + 1}, 'base64')`
        : `$${offset + i + 1}`,
    );
    tuples.push(`(${placeholders.join(", ")})`);
  }
  return tuples.join(", ");
}

/**
 * The Phase-3 pairs of one deferred column as two parallel arrays, in file
 * order, in chunks of at most `maxRows`. Nothing is merged here: an id the file
 * names twice keeps both pairs, and the `UPDATE` resolves them the way the
 * one-statement-per-row loop did (the last pair that passes its checks wins).
 */
export function repairChunks(
  rows: ReadonlyArray<Record<string, unknown>>,
  column: string,
  maxRows: number = MAX_ROWS_PER_REPAIR,
): Array<{ ids: unknown[]; refs: unknown[] }> {
  const chunks: Array<{ ids: unknown[]; refs: unknown[] }> = [];
  let current: { ids: unknown[]; refs: unknown[] } = { ids: [], refs: [] };
  for (const row of rows) {
    if (row[column] == null || row.id == null) continue;
    if (current.ids.length >= maxRows) {
      chunks.push(current);
      current = { ids: [], refs: [] };
    }
    current.ids.push(row.id);
    current.refs.push(row[column]);
  }
  if (current.ids.length > 0) chunks.push(current);
  return chunks;
}

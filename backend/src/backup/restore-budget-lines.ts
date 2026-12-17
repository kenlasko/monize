/**
 * One budget line per category in a restored budget (issue #2710, M-10).
 *
 * `uq_budget_categories_budget_category` refuses a second line for one
 * category, and a backup taken before that index existed can hold one. The
 * restore keeps what the migration kept: of each budget's lines for one
 * category, the oldest (`created_at`, then `id`; a line with no `created_at`
 * last). The rows that hang off a dropped line go with it, as the foreign
 * keys' ON DELETE CASCADE took them from the live table: its period rows and
 * its month amounts. A notification about it is re-pointed at the kept line
 * of the same category (the migration's cascade deleted it; a restore keeps
 * what the person was told), so it stays a category alert; one that repeats
 * the kept line's own alert is the same alert, which the notifications'
 * fingerprint index keeps once. Runs after the reference pass, so every id
 * is canonical.
 */

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Oldest first: `created_at` ascending with a missing one last, then `id`. */
function olderFirst(a: Row, b: Row): number {
  const at = a.created_at == null ? null : String(a.created_at);
  const bt = b.created_at == null ? null : String(b.created_at);
  if (at !== bt) {
    if (at === null) return 1;
    if (bt === null) return -1;
    const diff = Date.parse(at) - Date.parse(bt);
    if (diff !== 0 && !Number.isNaN(diff)) return diff;
    if (at !== bt) return at < bt ? -1 : 1;
  }
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/**
 * Drops every duplicate line from `result` in place and returns how many it
 * dropped (0 for a file with none, which is left as it was).
 */
export function dropDuplicateBudgetLines(
  result: Record<string, unknown>,
): number {
  const lines = result.budget_categories;
  if (!Array.isArray(lines)) return 0;

  const byKey = new Map<string, Row[]>();
  for (const line of lines) {
    if (!isRow(line) || line.category_id == null) continue;
    const key = `${String(line.budget_id)}|${String(line.category_id)}`;
    byKey.set(key, [...(byKey.get(key) ?? []), line]);
  }
  // Each dropped line's id, to the id of the line kept for its category.
  const keptFor = new Map<unknown, unknown>();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const [kept, ...rest] = [...group].sort(olderFirst);
    for (const line of rest) keptFor.set(line.id, kept.id);
  }
  const dropped: ReadonlySet<unknown> = new Set(keptFor.keys());
  if (dropped.size === 0) return 0;

  result.budget_categories = lines.filter(
    (line) => !isRow(line) || !dropped.has(line.id),
  );
  for (const table of ["budget_category_months", "budget_period_categories"]) {
    const rows = result[table];
    if (!Array.isArray(rows)) continue;
    result[table] = rows.filter(
      (row) => !isRow(row) || !dropped.has(row.budget_category_id),
    );
  }
  const notifications = result.notifications;
  if (Array.isArray(notifications)) {
    result.notifications = notifications.map((row) =>
      isRow(row) && dropped.has(row.budget_category_id)
        ? { ...row, budget_category_id: keptFor.get(row.budget_category_id) }
        : row,
    );
  }
  return dropped.size;
}

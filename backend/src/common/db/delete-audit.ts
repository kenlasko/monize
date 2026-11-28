import { EntityManager } from "typeorm";

/**
 * Switch off the deleted-transactions audit capture for the rest of the
 * caller's transaction (`SET LOCAL` semantics: `set_config(..., true)`).
 *
 * Only for a delete the user asked for as a wipe, where a copy of the rows would
 * contradict the request or the rows come back from elsewhere: the backup
 * restore teardown, the "delete my data" reset and account erasure. Every other
 * delete of a transaction row is recorded by the capture trigger on
 * `transactions` and must stay so (`docs/specs/deleted-transactions-audit.md`).
 */
export async function skipDeleteAudit(manager: EntityManager): Promise<void> {
  await manager.query("SELECT set_config('app.skip_delete_audit', 'on', true)");
}

/**
 * Run `fn` with the capture off, for an internal replace: a delete that only
 * clears rows the same operation recreates (a split update, a conversion), which
 * the user did not delete. The flag is restored to what it was afterwards, also
 * when `fn` throws, so the rest of the transaction is audited as before and a
 * wipe that set the flag itself stays skipped. Wrap only the replacing deletes.
 */
export async function withoutDeleteAudit<T>(
  manager: EntityManager,
  fn: () => Promise<T>,
): Promise<T> {
  const rows: { prev: string | null }[] = await manager.query(
    "SELECT current_setting('app.skip_delete_audit', true) AS prev",
  );
  const previous = rows?.[0]?.prev || "off";
  await manager.query("SELECT set_config('app.skip_delete_audit', 'on', true)");
  try {
    return await fn();
  } finally {
    await manager.query(
      "SELECT set_config('app.skip_delete_audit', $1, true)",
      [previous],
    );
  }
}

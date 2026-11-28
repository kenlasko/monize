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

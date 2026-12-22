import { DataSource } from "typeorm";

/** A shared entry the user paid in, and one of their transactions linked to it. */
export interface SeededSharedLink {
  linkId: string;
  groupId: string;
  entryId: string;
}

/**
 * Seeds a group the user owns, a repayment they made in it (the one entry type
 * that stores no allocations), and the link to `transactionId`. Run it on the
 * table owner's connection: the row-level policies are not the subject here.
 */
export async function seedSharedLink(
  db: DataSource,
  userId: string,
  transactionId: string,
  currencyCode = "USD",
): Promise<SeededSharedLink> {
  const one = async (sql: string, params: unknown[]): Promise<string> =>
    (await db.query(`${sql} RETURNING id`, params))[0].id;
  await db.query(
    `INSERT INTO currencies (code, name, symbol, decimal_places)
     VALUES ($1, $1, $1, 2) ON CONFLICT DO NOTHING`,
    [currencyCode],
  );
  const groupId = await one(
    `INSERT INTO shared_groups (owner_user_id, name, currency_code)
     VALUES ($1, 'Trip', $2)`,
    [userId, currencyCode],
  );
  const seat = (name: string) =>
    one(`INSERT INTO shared_participants (group_id, name) VALUES ($1, $2)`, [
      groupId,
      name,
    ]);
  const me = await seat("Me");
  const friend = await seat("Friend");
  await db.query(
    `INSERT INTO shared_memberships (group_id, participant_id, user_id, role)
     VALUES ($1, $2, $3, 'OWNER')`,
    [groupId, me, userId],
  );
  const entryId = await one(
    `INSERT INTO shared_entries
       (group_id, created_by_user_id, type, title, entry_date, original_amount,
        original_currency_code, group_amount, fx_rate, rounding_seed,
        from_participant_id, to_participant_id)
     VALUES ($1, $2, 'REPAYMENT', 'Hydro share', '2026-01-13', 80, $3, 80, 1,
             'seed', $4, $5)`,
    [groupId, userId, currencyCode, me, friend],
  );
  const linkId = await one(
    `INSERT INTO shared_transaction_links
       (user_id, group_id, entry_id, transaction_id)
     VALUES ($1, $2, $3, $4)`,
    [userId, groupId, entryId, transactionId],
  );
  return { linkId, groupId, entryId };
}

/** Every link row, to the microsecond, in a stable order. */
export function sharedLinkRows(db: DataSource): Promise<
  {
    id: string;
    user_id: string;
    group_id: string;
    entry_id: string;
    transaction_id: string;
    created_at: string;
  }[]
> {
  return db.query(
    `SELECT id, user_id, group_id, entry_id, transaction_id,
            created_at::text AS created_at
       FROM shared_transaction_links ORDER BY id`,
  );
}

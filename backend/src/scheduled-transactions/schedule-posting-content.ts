import type { EntityManager } from "typeorm";

/**
 * Whose write an automatic posting is (INV-RULE-001) follows who last changed
 * WHAT it posts, not who last touched the row: pausing a schedule, moving its
 * next date or renaming it leaves the posted row as it was, so it must not
 * hand the schedule to that editor. Forms resend every field, so "a field was
 * sent" says nothing; the content is compared before and after the write,
 * inside the write's transaction.
 *
 * These are the columns of `scheduled_transactions` that say when and whether
 * a schedule posts, or are bookkeeping. Every other column, the split lines
 * with their tags and the investment charges, is content. A column added later
 * is content until it is listed here, the side that never hides a change.
 * `schedule-posting-content.spec.ts` holds the list to `database/schema.sql`.
 */
export const SCHEDULE_TIMING_COLUMNS = [
  "id",
  "user_id",
  "name",
  "payment_website",
  "frequency",
  "next_due_date",
  "start_date",
  "end_date",
  "occurrences_remaining",
  "total_occurrences",
  "is_active",
  "auto_post",
  "reminder_days_before",
  "last_posted_date",
  "custom_recurrence",
  "created_at",
  "updated_at",
  "written_by_delegate",
] as const;

/** The same for `scheduled_transaction_overrides`: its slot, date and auto-post choice. */
export const OVERRIDE_TIMING_COLUMNS = [
  "id",
  "scheduled_transaction_id",
  "original_date",
  "override_date",
  "auto_post",
  "created_at",
  "updated_at",
  "written_by_delegate",
] as const;

/** A split line's identity and bookkeeping; a rewrite gives each line a new id. */
const SPLIT_IDENTITY_COLUMNS = [
  "id",
  "scheduled_transaction_id",
  "created_at",
  "updated_at",
];

const CHARGE_IDENTITY_COLUMNS = [
  "id",
  "user_id",
  "scheduled_transaction_id",
  "scheduled_transaction_split_id",
  "created_at",
  "updated_at",
];

/**
 * What a schedule's posting is made from, as canonical JSON text (jsonb's
 * output orders keys; lines are ordered by their own text). `null` when the
 * row is not there.
 */
export async function readSchedulePostingContent(
  m: EntityManager,
  scheduledTransactionId: string,
): Promise<string | null> {
  const rows: { content: string }[] = await m.query(
    `SELECT ((to_jsonb(st) - $2::text[]) || jsonb_build_object(
              'splits', COALESCE((
                SELECT jsonb_agg(x.line ORDER BY x.line::text)
                  FROM (SELECT (to_jsonb(s) - $3::text[]) || jsonb_build_object(
                                 'tags', COALESCE((
                                   SELECT jsonb_agg(t.tag_id ORDER BY t.tag_id)
                                     FROM scheduled_transaction_split_tags t
                                    WHERE t.scheduled_transaction_split_id = s.id
                                 ), '[]'::jsonb)) AS line
                          FROM scheduled_transaction_splits s
                         WHERE s.scheduled_transaction_id = st.id) x
              ), '[]'::jsonb),
              'charges', COALESCE((
                SELECT jsonb_agg(y.charge ORDER BY y.charge::text)
                  FROM (SELECT to_jsonb(c) - $4::text[] AS charge
                          FROM scheduled_investment_charges c
                         WHERE c.scheduled_transaction_id = st.id) y
              ), '[]'::jsonb)
            ))::text AS content
       FROM scheduled_transactions st
      WHERE st.id = $1`,
    [
      scheduledTransactionId,
      [...SCHEDULE_TIMING_COLUMNS],
      SPLIT_IDENTITY_COLUMNS,
      CHARGE_IDENTITY_COLUMNS,
    ],
  );
  return rows[0]?.content ?? null;
}

/**
 * What an override's posting is made from, and its marker as stored now.
 * `null` when the row is not there.
 */
export async function readOverridePostingContent(
  m: EntityManager,
  overrideId: string,
): Promise<{ content: string; writtenByDelegate: boolean } | null> {
  const rows: { content: string; written_by_delegate: boolean }[] =
    await m.query(
      `SELECT (to_jsonb(o) - $2::text[])::text AS content,
              o.written_by_delegate
         FROM scheduled_transaction_overrides o
        WHERE o.id = $1`,
      [overrideId, [...OVERRIDE_TIMING_COLUMNS]],
    );
  const row = rows[0];
  return row
    ? { content: row.content, writtenByDelegate: row.written_by_delegate }
    : null;
}

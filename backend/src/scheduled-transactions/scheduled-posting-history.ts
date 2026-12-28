import { ConflictException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { tr } from "../i18n/translate";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { todayYMD } from "../common/date-utils";
import { ensureYMD } from "../common/recurrence";
import {
  ScheduleCursorAdvance,
  ScheduleCursorChange,
  ScheduleCursorState,
  prunedScheduleOverride,
  scheduleCursorState,
} from "./schedule-cursor";

/**
 * The history entry of one posted occurrence (issue #2165). `post()` writes
 * the money through the transaction, transfer or investment service with their
 * own history switched off and records this one entry after its commit, so the
 * undo puts back what the posting did to the ledger and the schedule: the
 * money, the occurrence claim and the schedule's cursor (or, for a one-time
 * bill, the schedule itself). What a caller's `beforeWrite` or
 * `afterInvestmentWrite` hook recorded (an AI review request marked applied,
 * a trade email's row) is the caller's and stays, as for the undo of any
 * create those hooks ride on.
 */
export const SCHEDULED_POSTING_ENTITY_TYPE = "scheduled_posting";
export const SCHEDULED_POSTING_ACTION = "post";

/** The rows a posting wrote, by kind. */
export type ScheduledPostingMoney =
  | { readonly kind: "transaction"; readonly transactionId: string }
  | {
      readonly kind: "transfer";
      readonly fromTransactionId: string;
      readonly toTransactionId: string;
      readonly fromAccountId: string;
      readonly toAccountId: string;
    }
  | {
      readonly kind: "investment";
      readonly investmentTransactionId: string;
      readonly securityId: string | null;
    };

/**
 * A schedule that was deleted (a one-time one by its posting, any by a person),
 * as its rows stood (`to_jsonb` of each, every column), with what its delete
 * took with it: by `ON DELETE CASCADE` its split lines, their tags, its
 * overrides and its payroll deduction rules with their periods, and by
 * `ON DELETE SET NULL` the loan accounts naming it as their payment schedule.
 */
export interface RemovedScheduleSnapshot {
  readonly schedule: Record<string, unknown>;
  readonly splits: readonly Record<string, unknown>[];
  readonly splitTags: readonly Record<string, unknown>[];
  readonly overrides: readonly Record<string, unknown>[];
  readonly payrollRules: readonly Record<string, unknown>[];
  readonly payrollRulePeriods: readonly Record<string, unknown>[];
  readonly linkedAccountIds: readonly string[];
  /**
   * A scheduled trade's template charge lines (docs/specs/investment-charges.md
   * 2.4). Absent from a snapshot taken before they existed.
   */
  readonly investmentCharges?: readonly Record<string, unknown>[];
  /**
   * The occurrences already paid (`scheduled_transaction_postings`), kept only
   * for a person's delete (`snapshotDeletedSchedule`): their payments stand, so
   * without them an occurrence a rule settled ahead of the cursor would be
   * offered, or auto-posted, again. A posting's snapshot has none: its undo
   * releases the one claim a one-time bill has.
   */
  readonly claims?: readonly Record<string, unknown>[];
}

/** `afterData` of a `scheduled_posting` entry. */
export interface ScheduledPostingSnapshot {
  readonly scheduledTransactionId: string;
  readonly claimId: string;
  /** The occurrence's own slot, the claim's `original_due_date`. */
  readonly dueDate: string;
  readonly money: ScheduledPostingMoney;
  /** A recurring schedule's cursor advance. */
  readonly cursor?: ScheduleCursorChange;
  /**
   * The slots after `dueDate` already claimed when the posting ran (a rule's
   * settlement ahead of the cursor, which the advance stepped over): not an
   * occurrence posted after this one.
   */
  readonly laterClaimedSlots?: readonly string[];
  /**
   * An estimated schedule's stored `amount` before the posting: the snapshot
   * `post()` rewrites after its commit to the next occurrence's estimate,
   * which the payment it posted is part of (issue #2096).
   */
  readonly estimatedAmount?: number;
  /**
   * An estimated foreign-currency bill's biller-currency snapshot before the
   * posting (issue #2458): the refresh after the commit rewrites it with
   * `amount`, so an undo puts the three columns back together.
   */
  readonly estimatedEntry?: {
    readonly originalAmount: number;
    readonly originalCurrencyCode: string;
    readonly exchangeRate: number;
  };
  /** A one-time schedule, deleted by the posting. */
  readonly removedSchedule?: RemovedScheduleSnapshot;
}

/**
 * What a cursor advance is measured against: the locked row's cursor columns
 * and the override rows it holds, read before the posting removes the
 * occurrence's override and before the advance prunes the rest.
 */
export interface CursorBaseline {
  readonly before: ScheduleCursorState;
  readonly held: readonly ScheduledTransactionOverride[];
}

export async function cursorBaseline(
  m: EntityManager,
  schedule: ScheduledTransaction,
): Promise<CursorBaseline> {
  return {
    before: scheduleCursorState(schedule),
    held: await m.getRepository(ScheduledTransactionOverride).find({
      where: { scheduledTransactionId: schedule.id },
    }),
  };
}

/**
 * The advance a posting made, from what `advanceScheduleCursor` wrote: the
 * cursor columns as it left them and the overrides the posting removed (the
 * occurrence's own and those the advance pruned, every one dated before the
 * new `next_due_date`), in the shape `rewindScheduleCursor` re-inserts.
 */
export function cursorChangeOf(
  baseline: CursorBaseline,
  advance: ScheduleCursorAdvance,
): ScheduleCursorChange {
  return {
    before: baseline.before,
    after: {
      nextDueDate: advance.nextDueDate,
      occurrencesRemaining: advance.occurrencesRemaining,
      isActive: advance.deactivated ? false : baseline.before.isActive,
      // `advanceScheduleCursor` stamps the posting day.
      lastPostedDate: todayYMD(),
    },
    prunedOverrides: baseline.held
      .filter(
        (override) => ensureYMD(override.originalDate) < advance.nextDueDate,
      )
      .map(prunedScheduleOverride),
  };
}

/**
 * Every row of a schedule that its deletion takes with it and that a restore
 * needs, read inside the deleting transaction, under the schedule's row lock,
 * before the delete and before anything is unlinked from it.
 */
export async function snapshotRemovedSchedule(
  m: EntityManager,
  scheduleId: string,
): Promise<RemovedScheduleSnapshot> {
  // One statement: it runs under the schedule row lock the caller holds.
  const [row] = returnedRows<RemovedScheduleSnapshot>(
    await m.query(
      `SELECT to_jsonb(s) AS schedule,
              COALESCE((SELECT jsonb_agg(to_jsonb(sp))
                          FROM scheduled_transaction_splits sp
                         WHERE sp.scheduled_transaction_id = s.id), '[]')
                AS splits,
              COALESCE((SELECT jsonb_agg(to_jsonb(st))
                          FROM scheduled_transaction_split_tags st
                          JOIN scheduled_transaction_splits sp
                            ON sp.id = st.scheduled_transaction_split_id
                         WHERE sp.scheduled_transaction_id = s.id), '[]')
                AS "splitTags",
              COALESCE((SELECT jsonb_agg(to_jsonb(o))
                          FROM scheduled_transaction_overrides o
                         WHERE o.scheduled_transaction_id = s.id), '[]')
                AS overrides,
              COALESCE((SELECT jsonb_agg(to_jsonb(pr))
                          FROM payroll_deduction_rules pr
                         WHERE pr.scheduled_transaction_id = s.id), '[]')
                AS "payrollRules",
              COALESCE((SELECT jsonb_agg(to_jsonb(pp))
                          FROM payroll_deduction_rule_periods pp
                          JOIN payroll_deduction_rules pr ON pr.id = pp.rule_id
                         WHERE pr.scheduled_transaction_id = s.id), '[]')
                AS "payrollRulePeriods",
              COALESCE((SELECT jsonb_agg(a.id)
                          FROM accounts a
                         WHERE a.scheduled_transaction_id = s.id), '[]')
                AS "linkedAccountIds",
              COALESCE((SELECT jsonb_agg(to_jsonb(ic) ORDER BY ic.sort_order)
                          FROM scheduled_investment_charges ic
                         WHERE ic.scheduled_transaction_id = s.id), '[]')
                AS "investmentCharges"
         FROM scheduled_transactions s
        WHERE s.id = $1`,
      [scheduleId],
    ),
  );
  return row;
}

/**
 * The newest claims a deleted schedule's snapshot keeps. Bounded because an
 * entry over `MAX_JSONB_SIZE_BYTES` is not recorded, which would lose the undo
 * altogether; newest first, so one ahead of the cursor is always among them.
 */
const MAX_SNAPSHOT_CLAIMS = 500;

/**
 * `snapshotRemovedSchedule` for a person's delete: the same rows and the
 * occurrences already paid. The caller's `FOR UPDATE` on the schedule holds a
 * concurrent claim out (its foreign key needs `FOR KEY SHARE`), so the two
 * statements read one state.
 */
export async function snapshotDeletedSchedule(
  m: EntityManager,
  scheduleId: string,
): Promise<RemovedScheduleSnapshot> {
  const removed = await snapshotRemovedSchedule(m, scheduleId);
  const claims = returnedRows<{ claim: Record<string, unknown> }>(
    await m.query(
      `SELECT to_jsonb(stp) AS claim
         FROM scheduled_transaction_postings stp
        WHERE stp.scheduled_transaction_id = $1
        ORDER BY stp.original_due_date DESC
        LIMIT ${MAX_SNAPSHOT_CLAIMS}`,
      [scheduleId],
    ),
  );
  return { ...removed, claims: claims.map((row) => row.claim) };
}

/**
 * Put back a schedule `snapshotRemovedSchedule` read, in the undo's
 * transaction. Every row is rebuilt by the database (`jsonb_populate_record`)
 * over the columns the table still has (`insertHead`), so no column is lost
 * on the way and one added since takes its default. The schedule is
 * written under `userId` whatever the snapshot says, the children only under
 * that schedule and that user, and a split tag only for a tag the user still
 * holds.
 *
 * A row it names that has been deleted since is treated as the delete would
 * have treated a live schedule: a category, or the schedule's own transfer
 * account, is cleared (`ON DELETE SET NULL`), as is a payee (the schedule
 * keeps `payee_name`), and a payroll rule whose category is gone, or a claim
 * whose payment is, is not restored (`ON DELETE CASCADE`). Anything else gone (the account, a split
 * line's transfer account, a security, a currency) refuses the undo with the
 * caller's own refusal (`referenceGone`, which names what was undone and what
 * to do instead) and the transaction rolls back.
 *
 * Returns false, writing nothing, when a schedule with the id already exists.
 */
export async function restoreRemovedSchedule(
  m: EntityManager,
  userId: string,
  snapshot: RemovedScheduleSnapshot,
  referenceGone: () => ConflictException = postingReferenceGone,
): Promise<boolean> {
  try {
    return await restoreRows(m, userId, snapshot);
  } catch (error) {
    if (
      (error as { driverError?: { code?: string } })?.driverError?.code !==
      "23503"
    ) {
      throw error;
    }
    throw referenceGone();
  }
}

function postingReferenceGone(): ConflictException {
  return new ConflictException({
    message: tr(
      "errors.actionHistory.scheduledPostingUndoReferenceGone",
      "Something this scheduled transaction used (an account, a security or a currency) has been deleted since, so the posting cannot be undone. Delete the posted transaction instead",
    ),
    errorCode: "SCHEDULED_POSTING_UNDO_REFERENCE_GONE",
  });
}

/** The tables a restore writes, whose current columns `insertHead` reads. */
const RESTORED_TABLES = [
  "scheduled_transactions",
  "scheduled_transaction_splits",
  "scheduled_transaction_split_tags",
  "scheduled_transaction_overrides",
  "payroll_deduction_rules",
  "payroll_deduction_rule_periods",
  "scheduled_investment_charges",
  "scheduled_transaction_postings",
] as const;
type RestoredTable = (typeof RESTORED_TABLES)[number];

/** Each restored table's columns now, in order, in one catalogue read. */
async function currentColumns(
  m: EntityManager,
): Promise<Map<string, string[]>> {
  const byTable = new Map<string, string[]>();
  for (const row of returnedRows<{ table_name: string; column_name: string }>(
    await m.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = ANY($1::text[])
        ORDER BY table_name, ordinal_position`,
      [[...RESTORED_TABLES]],
    ),
  )) {
    byTable.set(row.table_name, [
      ...(byTable.get(row.table_name) ?? []),
      row.column_name,
    ]);
  }
  return byTable;
}

/**
 * `INSERT INTO table (columns) SELECT r.columns`, over the columns the table
 * has now that the snapshot rows carry: a column added since the posting takes
 * its default rather than NULL, and one dropped since is left out. The names
 * are the catalogue's own, never the snapshot's.
 */
function insertHead(
  catalogue: ReadonlyMap<string, string[]>,
  table: RestoredTable,
  rows: readonly Record<string, unknown>[],
): string {
  const carried = new Set(rows.flatMap((row) => Object.keys(row)));
  const columns = (catalogue.get(table) ?? [])
    .filter((c) => carried.has(c))
    .map((c) => `"${c.replace(/"/g, '""')}"`);
  return `INSERT INTO ${table} (${columns.join(", ")})
     SELECT ${columns.map((c) => `r.${c}`).join(", ")}`;
}

async function restoreRows(
  m: EntityManager,
  userId: string,
  snapshot: RemovedScheduleSnapshot,
): Promise<boolean> {
  const catalogue = await currentColumns(m);
  const restored = returnedRows<{ id: string }>(
    await m.query(
      `${insertHead(catalogue, "scheduled_transactions", [snapshot.schedule])}
         FROM jsonb_populate_record(
           NULL::scheduled_transactions,
           $1::jsonb || jsonb_build_object(
             'user_id', $2::text,
             'category_id', (SELECT c.id FROM categories c
                              WHERE c.id = ($1::jsonb ->> 'category_id')::uuid),
             'payee_id', (SELECT p.id FROM payees p
                           WHERE p.id = ($1::jsonb ->> 'payee_id')::uuid),
             'transfer_account_id', (SELECT a.id FROM accounts a
                                      WHERE a.id = ($1::jsonb ->> 'transfer_account_id')::uuid),
             -- Cleared, as a category delete would, when it is gone or no
             -- longer an Income category (INV-CHARGE-004).
             'investment_income_category_id', (SELECT c.id FROM categories c
                                                WHERE c.id = ($1::jsonb ->> 'investment_income_category_id')::uuid
                                                  AND c.category_type = 'income')
           )
         ) r
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [JSON.stringify(snapshot.schedule), userId],
    ),
  );
  if (restored.length === 0) return false;
  const scheduleId = restored[0].id;
  const insert = async (
    table: RestoredTable,
    rows: readonly Record<string, unknown>[] | undefined,
    tail: string,
    params: readonly unknown[],
  ): Promise<void> => {
    if (!rows || rows.length === 0) return;
    await m.query(`${insertHead(catalogue, table, rows)}\n${tail}`, [
      JSON.stringify(rows),
      ...params,
    ]);
  };
  // A line's category, gone since, is cleared as the delete would have.
  await insert(
    "scheduled_transaction_splits",
    snapshot.splits,
    `FROM jsonb_array_elements($1::jsonb) e,
       LATERAL jsonb_populate_record(
         NULL::scheduled_transaction_splits,
         e.value || jsonb_build_object(
           'category_id', (SELECT c.id FROM categories c
                            WHERE c.id = (e.value ->> 'category_id')::uuid),
           'investment_income_category_id', (SELECT c.id FROM categories c
                                              WHERE c.id = (e.value ->> 'investment_income_category_id')::uuid
                                                AND c.category_type = 'income')
         )
       ) r
      WHERE r.scheduled_transaction_id = $2
     ON CONFLICT (id) DO NOTHING`,
    [scheduleId],
  );
  await insert(
    "scheduled_transaction_split_tags",
    snapshot.splitTags,
    `FROM jsonb_populate_recordset(
       NULL::scheduled_transaction_split_tags, $1::jsonb
     ) r
       JOIN scheduled_transaction_splits sp
         ON sp.id = r.scheduled_transaction_split_id
        AND sp.scheduled_transaction_id = $2
       JOIN tags g ON g.id = r.tag_id AND g.user_id = $3
     ON CONFLICT DO NOTHING`,
    [scheduleId, userId],
  );
  await insert(
    "scheduled_transaction_overrides",
    snapshot.overrides,
    `FROM jsonb_array_elements($1::jsonb) e,
       LATERAL jsonb_populate_record(
         NULL::scheduled_transaction_overrides,
         e.value || jsonb_build_object(
           'category_id', (SELECT c.id FROM categories c
                            WHERE c.id = (e.value ->> 'category_id')::uuid)
         )
       ) r
      WHERE r.scheduled_transaction_id = $2
     ON CONFLICT DO NOTHING`,
    [scheduleId],
  );
  await insert(
    "payroll_deduction_rules",
    snapshot.payrollRules,
    `FROM jsonb_populate_recordset(
       NULL::payroll_deduction_rules, $1::jsonb
     ) r
       JOIN categories c ON c.id = r.category_id
      WHERE r.scheduled_transaction_id = $2 AND r.user_id = $3
     ON CONFLICT DO NOTHING`,
    [scheduleId, userId],
  );
  await insert(
    "payroll_deduction_rule_periods",
    snapshot.payrollRulePeriods,
    `FROM jsonb_populate_recordset(
       NULL::payroll_deduction_rule_periods, $1::jsonb
     ) r
       JOIN payroll_deduction_rules pr
         ON pr.id = r.rule_id AND pr.scheduled_transaction_id = $2
      WHERE r.user_id = $3
     ON CONFLICT DO NOTHING`,
    [scheduleId, userId],
  );
  // The trade's template charge lines, after the split lines an investment
  // line's template may name. A line's category gone since, or no longer an
  // Expense category, is cleared as a delete would have cleared it.
  await insert(
    "scheduled_investment_charges",
    snapshot.investmentCharges,
    `FROM jsonb_array_elements($1::jsonb) e,
       LATERAL jsonb_populate_record(
         NULL::scheduled_investment_charges,
         e.value || jsonb_build_object(
           'category_id', (SELECT c.id FROM categories c
                            WHERE c.id = (e.value ->> 'category_id')::uuid
                              AND c.category_type = 'expense')
         )
       ) r
      WHERE r.scheduled_transaction_id = $2 AND r.user_id = $3
        AND (r.scheduled_transaction_split_id IS NULL
             OR EXISTS (SELECT 1 FROM scheduled_transaction_splits sp
                         WHERE sp.id = r.scheduled_transaction_split_id
                           AND sp.scheduled_transaction_id = $2))
     ON CONFLICT (id) DO NOTHING`,
    [scheduleId, userId],
  );
  await insert(
    "scheduled_transaction_postings",
    snapshot.claims,
    `FROM jsonb_array_elements($1::jsonb) e,
       LATERAL jsonb_populate_record(
         NULL::scheduled_transaction_postings,
         e.value || jsonb_build_object(
           'rule_id', (SELECT tr.id FROM transaction_rules tr
                        WHERE tr.id = (e.value ->> 'rule_id')::uuid)
         )
       ) r
      WHERE r.scheduled_transaction_id = $2
        AND (r.transaction_id IS NULL
             OR EXISTS (SELECT 1 FROM transactions t
                         WHERE t.id = r.transaction_id))
     ON CONFLICT DO NOTHING`,
    [scheduleId],
  );
  if (snapshot.linkedAccountIds && snapshot.linkedAccountIds.length > 0) {
    // Only a link nothing has taken since.
    await m.query(
      `UPDATE accounts SET scheduled_transaction_id = $1
        WHERE id = ANY($2::uuid[]) AND user_id = $3
          AND scheduled_transaction_id IS NULL`,
      [scheduleId, snapshot.linkedAccountIds, userId],
    );
  }
  return true;
}

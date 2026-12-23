import { NotFoundException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { ensureYMD } from "../common/recurrence";
import { tr } from "../i18n/translate";
import {
  linkedBrokerageOf,
  resolveLineBrokerages,
  storedLineBrokerageId,
} from "../transactions/split-line-brokerage";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";

/**
 * Lock, and so prove, every account an override's split lines transfer into
 * or trade in.
 * Those ids live in the `splits` JSONB, which no foreign key guards, so nothing
 * else stops a line naming another user's account or one being deleted. The
 * share lock conflicts with the delete's `lockAccountsForBalanceWrite`: an
 * account delete either sees this override in its count or this write waits
 * and then finds the account gone (INV-ACCOUNTDELETE-001).
 */
export async function lockOverrideLineAccounts(
  m: EntityManager,
  scheduledTransactionId: string,
  splits:
    | ReadonlyArray<{
        transferAccountId?: string | null;
        investment?: { brokerageAccountId?: string | null } | null;
      }>
    | null
    | undefined,
): Promise<void> {
  const wanted = [
    ...new Set(
      (splits ?? [])
        .flatMap((s) => [s.transferAccountId, s.investment?.brokerageAccountId])
        .map((id) => id?.toLowerCase())
        .filter((id): id is string => !!id),
    ),
  ];
  if (wanted.length === 0) return;
  const found: Array<{ id: string }> = await m.query(
    `SELECT a.id
     FROM accounts a
     JOIN scheduled_transactions st
       ON st.id = $2 AND st.user_id = a.user_id
     WHERE a.id = ANY($1::uuid[])
     ORDER BY a.id
     FOR SHARE OF a`,
    [wanted, scheduledTransactionId],
  );
  if (found.length < wanted.length) {
    throw new NotFoundException(
      tr("errors.accounts.notFound", "Account not found"),
    );
  }
}

/**
 * Keep every pending override's Brokerage lines postable when the schedule
 * moves to another account, or refuse the move. An override stores its lines
 * apart from the schedule's, so the schedule's own check does not reach them.
 *
 * A line that names no brokerage trades in the one linked to the schedule's
 * account: it follows the new account's linked one, as the schedule's own
 * lines do, and where the new account has none it keeps the brokerage it meant
 * by naming it. Runs inside the schedule's update, after its row lock and
 * before the account is written.
 *
 * Pending means what it means to an account's delete
 * (`countSchedulesReferencingAccounts`): a slot before the next due date is
 * spent, and an occurrence that is not a split never posts its lines.
 */
export async function moveOverrideLineBrokerages(
  m: EntityManager,
  userId: string,
  scheduledTransactionId: string,
  move: {
    readonly fromAccountId: string;
    readonly toAccountId: string;
    /** The schedule's next due date once the update is written. */
    readonly nextDueDate: string;
  },
): Promise<void> {
  const repo = m.getRepository(ScheduledTransactionOverride);
  const overrides = (
    await repo.find({ where: { scheduledTransactionId } })
  ).filter(
    (override) =>
      override.isSplit !== false &&
      ensureYMD(override.originalDate) >= move.nextDueDate &&
      override.splits?.some((split) => split.investment),
  );
  if (overrides.length === 0) return;

  const accounts = await m.getRepository(Account).find({
    where: { id: In([move.fromAccountId, move.toAccountId]), userId },
  });
  const from = accounts.find((account) => account.id === move.fromAccountId);
  const to = accounts.find((account) => account.id === move.toAccountId);
  if (!to) {
    throw new NotFoundException(
      tr("errors.accounts.notFound", "Account not found"),
    );
  }
  const meant = linkedBrokerageOf(to)
    ? null
    : from
      ? linkedBrokerageOf(from)
      : null;

  for (const override of overrides) {
    const splits = override.splits!.map((split) =>
      split.investment
        ? {
            ...split,
            investment: {
              ...split.investment,
              brokerageAccountId:
                storedLineBrokerageId(
                  to,
                  split.investment.brokerageAccountId ?? meant,
                ) ?? undefined,
            },
          }
        : split,
    );
    const stated = splits.flatMap((split) =>
      split.investment ? [split.investment.brokerageAccountId] : [],
    );
    await resolveLineBrokerages(m, userId, to, stated, {
      // The move is not what closed a brokerage a line already named.
      historyAccountIds: new Set(
        stated.flatMap((accountId) => (accountId ? [accountId] : [])),
      ),
    });
    await lockOverrideLineAccounts(m, scheduledTransactionId, splits);
    await m.update(ScheduledTransactionOverride, override.id, { splits });
  }
}

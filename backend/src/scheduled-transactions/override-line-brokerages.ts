import { NotFoundException } from "@nestjs/common";
import { EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { tr } from "../i18n/translate";
import {
  linkedBrokerageOf,
  resolveLineBrokerages,
  storedLineBrokerageId,
} from "../transactions/split-line-brokerage";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";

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
 */
export async function moveOverrideLineBrokerages(
  m: EntityManager,
  userId: string,
  scheduledTransactionId: string,
  move: { readonly fromAccountId: string; readonly toAccountId: string },
): Promise<void> {
  const repo = m.getRepository(ScheduledTransactionOverride);
  const overrides = (await repo.find({ where: { scheduledTransactionId } }))
    // A cleared list, or a plain occurrence, holds no line to move.
    .filter((override) => override.splits?.some((split) => split.investment));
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
    await m.update(ScheduledTransactionOverride, override.id, { splits });
  }
}

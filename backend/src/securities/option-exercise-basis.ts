import { EntityManager, In, Raw } from "typeorm";
import { roundToDecimals } from "../common/round.util";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { OptionRight, Security } from "./entities/security.entity";
import {
  EXERCISE_ASSIGNMENT_ACTIONS,
  INVESTMENT_REPLAY_ORDER,
} from "./investment-replay.util";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import { exerciseAdjustmentFor } from "./option-exercise.util";
import { replayPositionBasis } from "./position-basis-replay";

/**
 * SO-6 (`docs/specs/stock-options.md` sections 5 and 6.3): a stock leg's
 * `basis_adjustment` always equals what its option leg relieved.
 *
 * The adjustment is stored on the stock leg (section 14, choice 2) rather than
 * read across two securities by every fold, so any write to an option's rows
 * that changes what an EXERCISE or ASSIGNMENT relieved must re-derive it in
 * the same transaction, before the holdings of the stock are rebuilt. Every
 * holdings rebuild (`HoldingsService.rebuildScopesFromTransactions`,
 * `rebuildAccountsFromTransactions`, `rebuildFromTransactions`) calls this
 * first, so the form, bulk, the assistant, MCP, imports, deletes, status
 * changes and undo all re-derive it by the one door they already share.
 */

/** One (account, security) position. */
interface PositionScope {
  accountId: string;
  securityId: string;
}

/** Which option positions to re-derive: these pairs, these accounts, or every one of the user's. */
export interface ExerciseSyncFilter {
  pairs?: readonly PositionScope[];
  accountIds?: readonly string[];
}

/** The `basis_adjustment` column's decimals, `NUMERIC(24, 8)`. */
const ADJUSTMENT_DECIMALS = 8;

function sameAdjustment(
  stored: number | string | null | undefined,
  derived: number | null,
): boolean {
  const a =
    stored === null || stored === undefined || stored === ""
      ? null
      : Number(stored);
  if (a === null || derived === null) return a === derived;
  return Math.abs(a - derived) < 1e-9;
}

function rightOf(security: Security | null | undefined): OptionRight | null {
  const right = security?.optionRight;
  return right === "CALL" || right === "PUT" ? right : null;
}

/**
 * The option basis (long) or credit (written) each non-VOID EXERCISE or
 * ASSIGNMENT of one option relieved, keyed by the row's id, as the cost-basis
 * replay reads the position just before the row (`INVESTMENT_REPLAY_ORDER`),
 * in the option's own currency: the exercises in `scope.accountId` only when
 * it is given, else in every account. `null` where the replay does not know
 * it (an unpriced purchase, units the position did not hold). Reads only.
 */
export async function optionExerciseRelief(
  manager: EntityManager,
  userId: string,
  scope: { accountId?: string | null; securityId: string },
  security: Pick<Security, "currencyCode">,
): Promise<Map<string, number | null>> {
  // Every account's rows of the option, as the main replay reads them: a
  // position moved between accounts is two linked TRANSFER legs in two
  // accounts, and the replay pairs them (a written option moved in carries
  // its credit across) only when it reads both.
  const ledger = await manager.getRepository(InvestmentTransaction).find({
    where: {
      userId,
      securityId: scope.securityId,
      // Rows as effects: a VOID transaction moved no units and no basis.
      status: NON_VOID_INVESTMENT_STATUS,
    },
    order: INVESTMENT_REPLAY_ORDER,
  });
  const rows = (ledger ?? []).map(
    (row) =>
      ({
        ...row,
        security: { ...(row.security ?? {}), ...security } as Security,
      }) as InvestmentTransaction,
  );
  const { steps } = replayPositionBasis(rows, {
    settlement: { own: new Map(), brokerage: new Map() },
    // A transferred-in option carries its basis in its own price.
    orphanTransferIn: "own_row",
    inSecurityCurrency: true,
  });
  const relief = new Map<string, number | null>();
  for (const [row, step] of steps) {
    if (scope.accountId && row.accountId !== scope.accountId) continue;
    if (!EXERCISE_ASSIGNMENT_ACTIONS.has(row.action)) continue;
    relief.set(row.id, step.exerciseRelieved ?? null);
  }
  return relief;
}

/**
 * Re-derive the `basis_adjustment` of the stock leg of every EXERCISE and
 * ASSIGNMENT of the options `filter` names, writing only a value that
 * changed. Returns the stock legs' positions whose adjustment changed, for the
 * caller to rebuild. Runs in the caller's transaction, after its holdings lock.
 *
 * An option is picked by its security, never by the account of the position
 * named: the relief is replayed across every account (a position moved
 * between accounts carries its basis or credit with it), so a write to the
 * option's rows in one account changes what an exercise in another relieved.
 * `pairs` names the options by their securities; `accountIds` names every
 * option with a row, of any status, in those accounts.
 */
export async function syncExerciseBasisAdjustments(
  manager: EntityManager,
  userId: string,
  filter: ExerciseSyncFilter,
): Promise<PositionScope[]> {
  const pairs = filter.pairs?.filter((p) => p.accountId && p.securityId);
  if (pairs && pairs.length === 0) return [];
  const accountIds = pairs
    ? undefined
    : filter.accountIds
      ? [...filter.accountIds]
      : undefined;
  if (accountIds && accountIds.length === 0) return [];

  // includes VOID: a VOID exercise is skipped below, its leg left as it is.
  const found = await manager.find(InvestmentTransaction, {
    where: {
      userId,
      action: In([InvestmentAction.EXERCISE, InvestmentAction.ASSIGNMENT]),
      ...(pairs
        ? { securityId: In([...new Set(pairs.map((p) => p.securityId))]) }
        : {}),
      ...(accountIds
        ? {
            // includes VOID: every option with a row in these accounts,
            // whatever its status, as the account rebuild names its positions.
            securityId: Raw(
              (column) =>
                `${column} IN (SELECT inner_it.security_id
                                 FROM investment_transactions inner_it
                                WHERE inner_it.user_id = :syncUserId
                                  AND inner_it.account_id IN (:...syncAccountIds))`,
              { syncUserId: userId, syncAccountIds: accountIds },
            ),
          }
        : {}),
    },
    select: ["id", "action", "accountId", "securityId", "linkedTransactionId"],
  });
  const exercises = (found ?? []).filter(
    (row) =>
      EXERCISE_ASSIGNMENT_ACTIONS.has(row.action) &&
      !!row.securityId &&
      !!row.linkedTransactionId,
  );
  if (exercises.length === 0) return [];

  const bySecurity = new Map<string, InvestmentTransaction[]>();
  for (const row of exercises) {
    const key = row.securityId as string;
    bySecurity.set(key, [...(bySecurity.get(key) ?? []), row]);
  }

  const changed = new Map<string, PositionScope>();
  for (const [securityId, rows] of bySecurity) {
    const security = await manager.getRepository(Security).findOne({
      where: { id: securityId, userId },
      select: ["id", "currencyCode", "optionRight", "securityType"],
    });
    const right = rightOf(security);
    const relief =
      security && right
        ? await optionExerciseRelief(manager, userId, { securityId }, security)
        : new Map<string, number | null>();

    for (const exercise of rows) {
      // A VOID exercise is not in the replay: its leg keeps what it has.
      if (security && right && !relief.has(exercise.id)) continue;
      // includes VOID: the leg is read by id as a record.
      const leg = await manager.findOne(InvestmentTransaction, {
        where: { id: exercise.linkedTransactionId as string, userId },
        relations: ["security"],
      });
      if (!leg || !leg.securityId) continue;
      const relieved = relief.get(exercise.id) ?? null;
      // An adjustment is stored in the leg's currency; an option struck in
      // another currency than its stock hands over no known figure.
      const sameCurrency =
        !!security &&
        !!leg.security &&
        leg.security.currencyCode === security.currencyCode;
      const adjustment =
        right && sameCurrency ? exerciseAdjustmentFor(relieved, right) : null;
      const derived =
        adjustment === null
          ? null
          : roundToDecimals(adjustment, ADJUSTMENT_DECIMALS);
      if (sameAdjustment(leg.basisAdjustment, derived)) continue;
      await manager.update(
        InvestmentTransaction,
        { id: leg.id, userId },
        { basisAdjustment: derived },
      );
      changed.set(`${leg.accountId}:${leg.securityId}`, {
        accountId: leg.accountId,
        securityId: leg.securityId,
      });
    }
  }
  return [...changed.values()];
}

/**
 * The accounts holding the stock legs of the exercises and assignments of
 * these positions' options, in any account: the accounts
 * `syncExerciseBasisAdjustments` may add to a rebuild, which picks an option
 * by its security. A write that can change an option position takes their
 * holdings lock with its opening `lockHoldingScope`, before any row lock, so
 * the rebuild at its end never takes a new advisory lock behind a row lock
 * (`docs/concurrency-and-idempotency.md` section 5). Reads only.
 */
export async function exerciseLegAccountIds(
  manager: EntityManager,
  userId: string,
  positions: ReadonlyArray<{
    accountId?: string | null;
    securityId?: string | null;
  }>,
): Promise<string[]> {
  const securityIds = [
    ...new Set(
      positions.map((p) => p.securityId).filter((id): id is string => !!id),
    ),
  ];
  if (securityIds.length === 0) return [];
  // includes VOID: the sync re-derives a VOID exercise's leg too.
  const rows: Array<{ account_id: string }> = await manager.query(
    `SELECT DISTINCT leg.account_id
       FROM investment_transactions ex
       JOIN investment_transactions leg
         ON leg.id = ex.linked_transaction_id AND leg.user_id = ex.user_id
      WHERE ex.user_id = $1
        AND ex.action IN ('EXERCISE', 'ASSIGNMENT')
        AND ex.security_id = ANY($2::uuid[])`,
    [userId, securityIds],
  );
  return rows.map((row) => row.account_id);
}

import { Inject, Injectable, forwardRef } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { addDaysYMD, todayYMD } from "../common/date-utils";
import { withScopedDb } from "../common/db/scoped-db";
import { roundMoney, sumMoney } from "../common/round.util";
import { tr } from "../i18n/translate";
import { daysApart } from "../import-preview/possible-duplicates";
import { PayeeAlias } from "../payees/entities/payee-alias.entity";
import {
  NO_IMPORT_OCCURRENCES,
  ScheduledImportOccurrencesService,
} from "../scheduled-transactions/scheduled-import-occurrences.service";
import type {
  ImportOccurrence,
  ImportOccurrenceLine,
  ImportOccurrences,
} from "../scheduled-transactions/scheduled-import-occurrences.service";
import {
  ScheduledTransactionsService,
  TRADE_SCHEDULE_WINDOW_DAYS,
} from "../scheduled-transactions/scheduled-transactions.service";
import type { PostAfterCommit } from "../scheduled-transactions/scheduled-transactions.service";
import { SETTLE_LOAN_INSTALLMENT } from "../transaction-rules/rule-action.types";
import { TransactionRulesApplierService } from "../transaction-rules/transaction-rules-applier.service";
import type { PreparedTransfer } from "../transactions/transaction-transfer.service";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import type {
  ImportScheduledBlockedDto,
  ImportScheduledMatchDto,
  ImportScheduledPostDto,
} from "./dto/import.dto";
import { nextRowCreatedAt, type ImportContext } from "./import-context";
import {
  ImportDuplicateDecisionRefusedException,
  ImportDuplicatesChangedException,
} from "./import-duplicates";
import { countLinkedTransfer } from "./import-transfer-dedupe";
import {
  matchScheduledOccurrences,
  paidAccountIds,
  type ScheduledMatches,
} from "./match-scheduled-occurrences";
import { holdKey, ofxExternalId } from "./ofx-external-id";
import type { QifTransaction } from "./qif-parser";
import type { ScheduledMatchCandidate } from "./scheduled-match-rows";

/**
 * How far ahead of today an occurrence is still matched. A mistyped year in one
 * row must not expand every schedule by decades.
 */
export const SCHEDULED_MATCH_HORIZON_DAYS = 366;

/** The account a file is imported into. */
export interface ScheduledMatchAccount extends Pick<
  Account,
  "id" | "currencyCode"
> {
  moneyDecimals: number;
}

/** One confirmed match, ready to post inside the import's transaction. */
export interface ScheduledPostPlan {
  occurrence: ImportOccurrence;
  lineAmounts: ReadonlyMap<string, number> | null;
  preparedTransfer: PreparedTransfer | null;
}

/** The confirmed matches of one import, by file row, and what they were read from. */
export interface ScheduledPostPlans {
  byRow: ReadonlyMap<number, ScheduledPostPlan>;
  fingerprints: ReadonlyMap<string, string>;
  /**
   * The possible duplicates that match an occurrence dated nearer than their
   * transaction, confirmed or not: by row, the days to that occurrence.
   */
  takenFromDuplicates: ReadonlyMap<number, number>;
}

export const NO_SCHEDULED_POSTS: ScheduledPostPlans = {
  byRow: new Map(),
  fingerprints: new Map(),
  takenFromDuplicates: new Map(),
};

export function newPostAfterCommit(): PostAfterCommit {
  return {
    accountIds: new Set(),
    securityIds: new Set(),
    settledScheduleIds: new Set(),
    steps: new Map(),
  };
}

/**
 * The line a difference goes on unless the person picks another (spec section
 * 5): the largest category line, else the largest line, that it does not turn
 * from money out into money in or the other way round.
 */
export function defaultDifferenceLineId(
  lines: readonly ImportOccurrenceLine[],
  difference: number,
): string | null {
  const keepsDirection = lines.filter(
    ({ amount }) => amount !== 0 && (amount + difference) * amount >= 0,
  );
  const categoryLines = (of: readonly ImportOccurrenceLine[]) =>
    of.filter((line) => !line.transferAccountId);
  const from =
    [
      categoryLines(keepsDirection),
      keepsDirection,
      categoryLines(lines),
      lines,
    ].find((choice) => choice.length > 0) ?? [];
  return (
    from.reduce<ImportOccurrenceLine | null>(
      (largest, line) =>
        largest === null || Math.abs(line.amount) > Math.abs(largest.amount)
          ? line
          : largest,
      null,
    )?.id ?? null
  );
}

/**
 * The rows of a file import and the scheduled occurrences they pay
 * (docs/specs/import-scheduled-match.md, INV-IMPORT-010): the matches the
 * review shows, the confirmed ones held to the same matches before the import
 * writes anything, and the posting of each in the row's place.
 */
@Injectable()
export class ImportScheduledMatchService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly rulesApplier: TransactionRulesApplierService,
    @Inject(forwardRef(() => ScheduledImportOccurrencesService))
    private readonly occurrences: ScheduledImportOccurrencesService,
    @Inject(forwardRef(() => ScheduledTransactionsService))
    private readonly scheduled: ScheduledTransactionsService,
  ) {}

  /**
   * What the review shows. `comparable` are the rows that may pay an
   * occurrence (`scheduledMatchCandidates`); a possible duplicate among them
   * that is listed as a match is no longer one.
   */
  async review(
    userId: string,
    account: ScheduledMatchAccount,
    rows: readonly QifTransaction[],
    comparable: readonly ScheduledMatchCandidate[],
  ): Promise<{
    scheduledMatches: ImportScheduledMatchDto[];
    scheduledBlocked: ImportScheduledBlockedDto[];
  }> {
    const { found } = await this.match(userId, account, rows, comparable);
    return {
      scheduledMatches: found.matches.map(({ row, occurrence, exact }) => ({
        ...rowView(rows[row], row),
        exact,
        scheduled: {
          scheduledTransactionId: occurrence.scheduledTransactionId,
          name: occurrence.name,
          occurrenceDate: occurrence.occurrenceDate,
          overrideId: occurrence.overrideId,
          dueDate: occurrence.dueDate,
          amount: occurrence.amount as number,
          estimated: occurrence.estimated,
          payeeName: occurrence.payeeName,
          categoryName: occurrence.categoryName,
          transferAccountName: occurrence.transferAccountName,
          transferAccountIds: paidAccountIds(occurrence),
          lines: (occurrence.lines ?? []).map((line) => ({
            id: line.id,
            categoryName: line.categoryName,
            transferAccountName: line.transferAccountName,
            memo: line.memo,
            amount: line.amount,
          })),
          differenceLineId: defaultDifferenceLineId(
            occurrence.lines ?? [],
            sumMoney(
              [
                rows[row].amount,
                ...(occurrence.lines ?? []).map((line) => -line.amount),
              ],
              account.moneyDecimals,
            ),
          ),
        },
      })),
      scheduledBlocked: found.blocked.map(({ row, occurrence, blockedBy }) => ({
        ...rowView(rows[row], row),
        scheduledTransactionId: occurrence.scheduledTransactionId,
        name: occurrence.name,
        dueDate: occurrence.dueDate,
        blockedByDueDate: blockedBy.dueDate,
      })),
    };
  }

  /**
   * Hold the confirmed matches to the ones found now, and prepare what has to
   * be decided before the import's transaction opens. Writes nothing: a
   * refusal here refuses the whole import.
   */
  async plan(
    userId: string,
    account: ScheduledMatchAccount,
    rows: readonly QifTransaction[],
    comparable: readonly ScheduledMatchCandidate[],
    posts: readonly ImportScheduledPostDto[],
  ): Promise<ScheduledPostPlans> {
    const paired = possibleDuplicateRows(comparable);
    // With nothing confirmed, only which possible duplicates a schedule takes
    // is left to answer.
    if (posts.length === 0 && paired.size === 0) return NO_SCHEDULED_POSTS;
    const { found, listed } = await this.match(
      userId,
      account,
      rows,
      comparable,
    );
    const matchByRow = new Map(found.matches.map((m) => [m.row, m]));
    const byRow = new Map<number, ScheduledPostPlan>();
    for (const post of posts) {
      if (byRow.has(post.row)) {
        throw refused(
          tr(
            "errors.import.scheduledPostRepeated",
            "A row of the file can pay only one scheduled transaction.",
          ),
        );
      }
      const occurrence = matchByRow.get(post.row)?.occurrence;
      if (
        !occurrence ||
        occurrence.scheduledTransactionId !== post.scheduledTransactionId ||
        occurrence.occurrenceDate !== post.occurrenceDate ||
        occurrence.overrideId !== (post.overrideId ?? null)
      ) {
        throw scheduledMatchesChanged();
      }
      byRow.set(post.row, {
        occurrence,
        lineAmounts: reviewedLines(
          occurrence,
          post,
          rows[post.row].amount,
          account.moneyDecimals,
        ),
        preparedTransfer: null,
      });
    }
    assertNoGap(listed.occurrences, byRow);

    const prepared = new Map<number, ScheduledPostPlan>();
    for (const [row, plan] of byRow) {
      const { transferAccountId, lines } = plan.occurrence;
      await this.scheduled.prewarmBankRowSplit(
        userId,
        account.id,
        lines ?? [],
        rows[row].date,
      );
      prepared.set(row, {
        ...plan,
        preparedTransfer:
          transferAccountId === null
            ? null
            : await this.scheduled.prepareBankRowTransfer(userId, {
                fromAccountId: account.id,
                toAccountId: transferAccountId,
                amount: Math.abs(rows[row].amount),
                transactionDate: rows[row].date,
              }),
      });
    }
    const scheduleIds = new Set(
      [...byRow.values()].map((p) => p.occurrence.scheduledTransactionId),
    );
    return {
      byRow: prepared,
      fingerprints: new Map(
        [...listed.fingerprints].filter(([id]) => scheduleIds.has(id)),
      ),
      takenFromDuplicates: new Map(
        found.matches
          .filter(({ row }) => paired.has(row))
          .map(({ row, occurrence }) => [
            row,
            daysApart(rows[row].date, occurrence.dueDate),
          ]),
      ),
    };
  }

  /**
   * The first locks of the import's transaction after the advisory ones:
   * the schedules, ahead of the account rows, as `post` takes them. Refuses
   * when one is no longer what `plan` read.
   */
  async lockAndVerify(
    m: EntityManager,
    userId: string,
    plans: ScheduledPostPlans,
  ): Promise<void> {
    if (!(await this.occurrences.stillAsRead(m, userId, plans.fingerprints))) {
      throw scheduledMatchesChanged();
    }
  }

  /**
   * Post the occurrence in the row's place, in the row's savepoint. Answers
   * what is left for after the import's commit; a row that throws leaves
   * nothing.
   */
  async post(
    ctx: ImportContext,
    plan: ScheduledPostPlan,
    row: QifTransaction,
  ): Promise<PostAfterCommit> {
    const { occurrence } = plan;
    const afterCommit = newPostAfterCommit();
    const key = ofxExternalId(row.fitId);
    const externalId =
      key !== null && !ctx.heldExternalIds.has(key) ? key : null;
    const createdAt = nextRowCreatedAt(ctx, row.date);
    await this.scheduled.post(
      ctx.userId,
      occurrence.scheduledTransactionId,
      {
        transactionDate: row.date,
        amount: row.amount,
        ...(row.number ? { referenceNumber: row.number } : {}),
      },
      {
        expectedDueDate: occurrence.occurrenceDate,
        occurrencePin: {
          occurrenceDate: occurrence.dueDate,
          overrideId: occurrence.overrideId,
        },
        bankRow: {
          lineAmounts: plan.lineAmounts,
          preparedTransfer: plan.preparedTransfer,
          afterCommit,
          // The bank confirms this row, on its own account's leg only. Both
          // legs take their place among the file's rows of the same day.
          onWritten: async (m, transactionId) => {
            await m.query(
              `UPDATE transactions
                  SET status = $3,
                      external_id = COALESCE(external_id, $4),
                      created_at = $5,
                      updated_at = CURRENT_TIMESTAMP
                WHERE id = $1 AND user_id = $2`,
              [
                transactionId,
                ctx.userId,
                TransactionStatus.CLEARED,
                externalId,
                createdAt,
              ],
            );
            await m.query(
              `UPDATE transactions
                  SET created_at = $3
                WHERE linked_transaction_id = $1 AND user_id = $2`,
              [transactionId, ctx.userId, createdAt],
            );
          },
        },
      },
    );
    if (externalId !== null) holdKey(ctx.heldExternalIds, externalId, row);
    // The transfer is recorded now, whatever the row said it was: a later
    // line of the file like it is another transfer, not this one again.
    if (occurrence.transferAccountId !== null) {
      countLinkedTransfer(ctx, row, occurrence.transferAccountId);
    }
    return afterCommit;
  }

  private async match(
    userId: string,
    account: ScheduledMatchAccount,
    rows: readonly QifTransaction[],
    comparable: readonly ScheduledMatchCandidate[],
  ): Promise<{ found: ScheduledMatches; listed: ImportOccurrences }> {
    const candidates = comparable.map(({ row, paysInto, closerThanDays }) => ({
      row,
      date: rows[row].date,
      amount: rows[row].amount,
      payee: rows[row].payee || null,
      paysInto,
      closerThanDays,
    }));
    if (candidates.length === 0) {
      return {
        found: { matches: [], blocked: [] },
        listed: NO_IMPORT_OCCURRENCES,
      };
    }
    const last = candidates.reduce(
      (latest, row) => (row.date > latest ? row.date : latest),
      "",
    );
    const horizon = addDaysYMD(todayYMD(), SCHEDULED_MATCH_HORIZON_DAYS);
    const listed = await this.occurrences.list(
      userId,
      account,
      last > horizon ? horizon : addDaysYMD(last, TRADE_SCHEDULE_WINDOW_DAYS),
      await this.loansSettledByImportRules(userId),
    );
    const aliases = await this.aliasesOf(userId, listed.occurrences);
    const found = matchScheduledOccurrences(
      candidates,
      listed.occurrences,
      aliases,
    );
    // In posting order: what an earlier posting takes of a deduction's yearly
    // maximum is not there for a later one.
    const matches: ScheduledMatches["matches"] = [];
    for (const match of [...found.matches].sort((a, b) =>
      a.occurrence.occurrenceDate.localeCompare(b.occurrence.occurrenceDate),
    )) {
      const occurrence = await listed.paidOn(
        match.occurrence,
        rows[match.row].date,
        matches
          .filter(
            (earlier) =>
              earlier.occurrence.scheduledTransactionId ===
              match.occurrence.scheduledTransactionId,
          )
          .map((earlier) => ({
            occurrence: earlier.occurrence,
            date: rows[earlier.row].date,
          })),
      );
      matches.push({
        ...match,
        occurrence,
        exact: match.exact && occurrence.amount === match.occurrence.amount,
      });
    }
    matches.sort((a, b) => a.row - b.row);
    // A possible duplicate whose occurrence cannot post yet stays one: it is
    // asked about there rather than imported as usual.
    const paired = possibleDuplicateRows(comparable);
    const blocked = found.blocked.filter(({ row }) => !paired.has(row));
    return { found: { matches, blocked }, listed };
  }

  private async loansSettledByImportRules(
    userId: string,
  ): Promise<ReadonlySet<string>> {
    const rules = await withScopedDb(this.dataSource, (m) =>
      this.rulesApplier.loadRulesFor(m, userId, "import"),
    );
    return new Set(
      rules.flatMap((rule) =>
        rule.actions.flatMap((action) =>
          action.type === SETTLE_LOAN_INSTALLMENT ? [action.loanAccountId] : [],
        ),
      ),
    );
  }

  private async aliasesOf(
    userId: string,
    occurrences: readonly ImportOccurrence[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const payeeIds = [
      ...new Set(occurrences.flatMap((o) => (o.payeeId ? [o.payeeId] : []))),
    ];
    const byPayee = new Map<string, string[]>();
    if (payeeIds.length === 0) return byPayee;
    const aliases = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(PayeeAlias)
        .find({ where: { userId, payeeId: In(payeeIds) } }),
    );
    for (const { payeeId, alias } of aliases) {
      byPayee.set(payeeId, [...(byPayee.get(payeeId) ?? []), alias]);
    }
    return byPayee;
  }
}

/** The rows offered to the schedules although they are possible duplicates. */
function possibleDuplicateRows(
  comparable: readonly ScheduledMatchCandidate[],
): ReadonlySet<number> {
  return new Set(
    comparable
      .filter(({ closerThanDays }) => closerThanDays !== undefined)
      .map(({ row }) => row),
  );
}

function rowView(row: QifTransaction, position: number) {
  return {
    row: position,
    transactionDate: row.date,
    amount: row.amount,
    payee: row.payee || null,
    memo: row.memo || null,
    referenceNumber: row.number || null,
  };
}

/**
 * The reviewed amount of each line, naming exactly the occurrence's lines and
 * adding up to what the bank moved; null for an occurrence without lines.
 */
function reviewedLines(
  occurrence: ImportOccurrence,
  post: ImportScheduledPostDto,
  rowAmount: number,
  moneyDecimals: number,
): ReadonlyMap<string, number> | null {
  const given = post.lines ?? [];
  if (occurrence.lines === null) {
    if (given.length > 0) throw linesRefused();
    return null;
  }
  const amounts = new Map(given.map((line) => [line.id, line.amount]));
  if (
    amounts.size !== given.length ||
    amounts.size !== occurrence.lines.length ||
    !occurrence.lines.every((line) => amounts.has(line.id)) ||
    sumMoney([...amounts.values()], moneyDecimals) !==
      roundMoney(rowAmount, moneyDecimals)
  ) {
    throw linesRefused();
  }
  return amounts;
}

/** Section 4: each schedule's confirmed occurrences run from its next due one. */
function assertNoGap(
  listed: readonly ImportOccurrence[],
  byRow: ReadonlyMap<number, ScheduledPostPlan>,
): void {
  const slotOf = (o: ImportOccurrence) =>
    `${o.scheduledTransactionId}|${o.occurrenceDate}`;
  const confirmed = new Set(
    [...byRow.values()].map((p) => slotOf(p.occurrence)),
  );
  const skipped = new Set<string>();
  for (const occurrence of listed) {
    if (!confirmed.has(slotOf(occurrence))) {
      skipped.add(occurrence.scheduledTransactionId);
    } else if (skipped.has(occurrence.scheduledTransactionId)) {
      throw refused(
        tr(
          "errors.import.scheduledPostOutOfOrder",
          "A scheduled transaction posts its occurrences in order. Post the earlier one too, or leave both.",
        ),
      );
    }
  }
}

function refused(message: string): ImportDuplicateDecisionRefusedException {
  return new ImportDuplicateDecisionRefusedException(message);
}

function linesRefused(): ImportDuplicateDecisionRefusedException {
  return refused(
    tr(
      "errors.import.scheduledPostLines",
      "The split lines do not match the scheduled transaction, or do not add up to the bank's amount. Nothing was imported.",
    ),
  );
}

/**
 * Refuse a row whose schedule still has the earlier occurrence of a failed row
 * to post: occurrences post in order, so this one cannot.
 */
export function assertEarlierPosted(
  heldUpSchedules: ReadonlySet<string>,
  { occurrence }: ScheduledPostPlan,
): void {
  if (!heldUpSchedules.has(occurrence.scheduledTransactionId)) return;
  throw new Error(
    tr(
      "errors.import.scheduledEarlierNotPosted",
      "An earlier occurrence of this scheduled transaction could not be posted, so this one was not posted either.",
    ),
  );
}

/** What was reviewed is not what is there now; nothing was written. */
export function scheduledMatchesChanged(): ImportDuplicatesChangedException {
  return new ImportDuplicatesChangedException(
    tr(
      "errors.import.scheduledMatchesChanged",
      "The scheduled transactions changed since they were checked. Nothing was imported; check again.",
    ),
  );
}

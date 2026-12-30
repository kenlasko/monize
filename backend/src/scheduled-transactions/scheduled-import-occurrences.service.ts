import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { Category } from "../categories/entities/category.entity";
import { acquireAdvisoryLocks, LockScope } from "../common/db/locks";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";

import { ensureYMD } from "../common/recurrence";
import { sumMoney } from "../common/round.util";
import { expandOccurrenceSlots } from "../common/scheduled-occurrences";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import {
  applyPayrollDeductionCaps,
  loadPooledPeerRules,
} from "../payroll-deductions/payroll-deduction-cap";
import { deductionPeriod } from "../payroll-deductions/payroll-deduction-period";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import {
  OverrideSplit,
  ScheduledTransactionOverride,
} from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "./entities/scheduled-transaction-split.entity";
import {
  ResolvedScheduledOccurrence,
  ScheduledOccurrenceService,
} from "./scheduled-occurrence.service";
import { ScheduledTransactionLoanService } from "./scheduled-transaction-loan.service";
import {
  occurrenceLineId,
  tradeScheduleWindowDays,
} from "./scheduled-transactions.service";

/** One line of a split occurrence, at what posting it would book. */
export interface ImportOccurrenceLine {
  /** `occurrenceLineId`: how the review and the posting name the line. */
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  transferAccountId: string | null;
  transferAccountName: string | null;
  memo: string | null;
  amount: number;
}

/**
 * One occurrence a bank row of the account may pay
 * (docs/specs/import-scheduled-match.md section 2).
 */
export interface ImportOccurrence {
  scheduledTransactionId: string;
  name: string;
  payeeId: string | null;
  payeeName: string | null;
  /** The recurrence slot: the occurrence's identity. */
  occurrenceDate: string;
  /** The date it falls on, which an override may have moved. */
  dueDate: string;
  overrideId: string | null;
  /** Signed, in the account's currency; null when unknown, which matches nothing. */
  amount: number | null;
  /** The amount is the schedule's estimate, not a figure anyone entered. */
  estimated: boolean;
  /** How many days a row may be from `dueDate`. */
  windowDays: number;
  /** The category a non-split occurrence posts under. */
  categoryId: string | null;
  categoryName: string | null;
  transferAccountId: string | null;
  transferAccountName: string | null;
  /** The lines of a split; null for an occurrence that posts as one row. */
  lines: ImportOccurrenceLine[] | null;
}

/** An occurrence and the date a bank row pays it on. */
export interface PaidOccurrence {
  occurrence: ImportOccurrence;
  date: string;
}

export interface ImportOccurrences {
  /** Each schedule's occurrences from its next due one, in posting order. */
  occurrences: ImportOccurrence[];
  /** What each schedule was read as (`stillAsRead`). */
  fingerprints: ReadonlyMap<string, string>;
  /**
   * The occurrence as a row dated `date` posts it: a payroll deduction is held
   * to the maximum of the year the bank paid in, not the one it was due in,
   * less what the schedule's `earlier` occurrences take of it first.
   */
  paidOn: (
    occurrence: ImportOccurrence,
    date: string,
    earlier: readonly PaidOccurrence[],
  ) => Promise<ImportOccurrence>;
}

/** Nothing due: what an account without schedules lists. */
export const NO_IMPORT_OCCURRENCES: ImportOccurrences = {
  occurrences: [],
  fingerprints: new Map(),
  paidOn: async (occurrence) => occurrence,
};

/** The lines an occurrence posts, before the account's names are joined. */
type RawLine = Omit<
  ImportOccurrenceLine,
  "categoryName" | "transferAccountName"
>;

/** One schedule's lines for an occurrence paid on `date`. */
type LinePricer = (
  slot: ResolvedScheduledOccurrence,
  override: ScheduledTransactionOverride | undefined,
  date: string,
  earlier: readonly PaidOccurrence[],
) => Promise<RawLine[] | null>;

/** A schedule as it was read, with everything that says what it posts next. */
interface ReadSchedules {
  schedules: ScheduledTransaction[];
  overrides: Map<string, ScheduledTransactionOverride[]>;
  /** The slots a posting or a settlement rule already took (`claimsOf`). */
  claims: Map<string, Set<string>>;
}

const SCHEDULE_RELATIONS = ["account", "payee", "transferAccount", "splits"];

/**
 * The due occurrences a bank row of one account may pay, with the lines each
 * would post, and the check that they are still what was read.
 *
 * Occurrence identity and amount are `ScheduledOccurrenceService`'s
 * (INV-OCCURRENCE-003). It prices through the exchange rates, which can fetch
 * and store one, so `list` runs outside any transaction of the caller;
 * `stillAsRead` is what the caller's transaction asks before it writes.
 */
@Injectable()
export class ScheduledImportOccurrencesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly occurrences: ScheduledOccurrenceService,
    private readonly loanService: ScheduledTransactionLoanService,
  ) {}

  /**
   * Every candidate schedule's occurrences from its next due one through
   * `through`. `settledLoanIds` are the loans an import rule settles: their
   * payment schedules are the rule's.
   */
  async list(
    userId: string,
    account: Pick<Account, "id" | "currencyCode"> & { moneyDecimals: number },
    through: string,
    settledLoanIds: ReadonlySet<string>,
  ): Promise<ImportOccurrences> {
    const read = await withScopedDb(this.dataSource, async (m) => {
      const settled = await this.settledSchedules(m, userId, settledLoanIds);
      const rows = await m.getRepository(ScheduledTransaction).find({
        where: {
          userId,
          accountId: account.id,
          currencyCode: account.currencyCode,
          isActive: true,
          isInvestment: false,
        },
        relations: SCHEDULE_RELATIONS,
      });
      const schedules = rows.filter(
        (row) => !settled.has(row.id) && isPostableForBankRow(row, userId),
      );
      const ids = schedules.map((row) => row.id);
      return {
        schedules,
        overrides: await this.overridesOf(m, ids),
        claims: await this.claimsOf(m, ids),
      };
    });
    if (read.schedules.length === 0) return NO_IMPORT_OCCURRENCES;

    const all: ImportOccurrence[] = [];
    const raw = new Map<ImportOccurrence, RawLine[]>();
    const linesOn = new Map<
      string,
      (
        date: string,
        earlier: readonly PaidOccurrence[],
      ) => Promise<{ amount: number | null; lines: RawLine[] }>
    >();
    const expanded = await this.expandInOrder(userId, read, through);
    for (const [schedule, slots] of expanded) {
      const claimed = read.claims.get(schedule.id);
      const linesOf: LinePricer = slots.some((slot) => slot.isSplit)
        ? await this.linePricer(userId, schedule, slots.length)
        : async () => null;
      for (const slot of slots) {
        // Taken already: the cursor passes over it, and so does the order.
        if (claimed?.has(slot.originalDate)) continue;
        const override = read.overrides
          .get(schedule.id)
          ?.find((o) => o.id === slot.overrideId);
        const lines = slot.isSplit
          ? await linesOf(slot, override, slot.dueDate, [])
          : null;
        const amountOf = (priced: RawLine[] | null) =>
          occurrenceAmount(
            schedule,
            slot,
            priced,
            override,
            account.moneyDecimals,
          );
        const occurrence = toImportOccurrence(schedule, slot, amountOf(lines));
        all.push(occurrence);
        if (lines) {
          raw.set(occurrence, lines);
          linesOn.set(slotKey(occurrence), async (date, earlier) => {
            const priced =
              (await linesOf(slot, override, date, earlier)) ?? lines;
            return { amount: amountOf(priced), lines: priced };
          });
        }
      }
    }
    return {
      occurrences: await this.withNames(userId, all, raw),
      fingerprints: new Map(
        read.schedules.map((row) => [
          row.id,
          scheduleFingerprint(
            row,
            read.overrides.get(row.id) ?? [],
            read.claims.get(row.id),
          ),
        ]),
      ),
      paidOn: async (occurrence, date, earlier) => {
        const priced = linesOn.get(slotKey(occurrence));
        if (!priced || occurrence.lines === null) return occurrence;
        if (date === occurrence.dueDate && earlier.length === 0) {
          return occurrence;
        }
        const { amount, lines } = await priced(date, earlier);
        return {
          ...occurrence,
          amount,
          lines: occurrence.lines.map((line, index) => ({
            ...line,
            amount: lines[index].amount,
          })),
        };
      },
    };
  }

  /**
   * Row-lock the schedules in id order, then their payroll deduction
   * categories, in the caller's transaction and before its first account lock
   * (the order `post` takes them in), and say whether each schedule still is
   * what `list` read: an occurrence posted, moved or
   * edited since is a different one than the person reviewed.
   */
  async stillAsRead(
    m: EntityManager,
    userId: string,
    fingerprints: ReadonlyMap<string, string>,
  ): Promise<boolean> {
    const ids = [...fingerprints.keys()].sort();
    if (ids.length === 0) return true;
    await m.query(
      `SELECT id FROM scheduled_transactions
        WHERE id = ANY($1::uuid[]) AND user_id = $2
        ORDER BY id
          FOR UPDATE`,
      [ids, userId],
    );
    // Posting a bill with a payroll deduction queues on its category before the
    // accounts; the import locks accounts row by row, so it queues here.
    const deductions = await m.getRepository(PayrollDeductionRule).find({
      select: { id: true, categoryId: true },
      where: { scheduledTransactionId: In(ids), userId },
    });
    await acquireAdvisoryLocks(m, LockScope.PayrollCategory, [
      ...new Set(deductions.map((rule) => `${userId}:${rule.categoryId}`)),
    ]);
    const rows = await m.getRepository(ScheduledTransaction).find({
      where: { id: In(ids), userId },
      relations: ["splits"],
    });
    const overrides = await this.overridesOf(m, ids);
    const claims = await this.claimsOf(m, ids);
    const now = new Map(
      rows.map((row) => [
        row.id,
        scheduleFingerprint(
          row,
          overrides.get(row.id) ?? [],
          claims.get(row.id),
        ),
      ]),
    );
    return ids.every((id) => now.get(id) === fingerprints.get(id));
  }

  /** The payment schedules of the loans in `loanIds`. */
  private async settledSchedules(
    m: EntityManager,
    userId: string,
    loanIds: ReadonlySet<string>,
  ): Promise<Set<string>> {
    if (loanIds.size === 0) return new Set();
    const loans = await m.getRepository(Account).find({
      select: { id: true, scheduledTransactionId: true },
      where: { id: In([...loanIds]), userId },
    });
    return new Set(
      loans.flatMap((loan) =>
        loan.scheduledTransactionId ? [loan.scheduledTransactionId] : [],
      ),
    );
  }

  private async overridesOf(
    m: EntityManager,
    ids: readonly string[],
  ): Promise<Map<string, ScheduledTransactionOverride[]>> {
    const bySchedule = new Map<string, ScheduledTransactionOverride[]>();
    if (ids.length === 0) return bySchedule;
    const rows = await m.getRepository(ScheduledTransactionOverride).find({
      where: { scheduledTransactionId: In([...ids]) },
    });
    for (const row of rows) {
      const list = bySchedule.get(row.scheduledTransactionId) ?? [];
      list.push(row);
      bySchedule.set(row.scheduledTransactionId, list);
    }
    return bySchedule;
  }

  /**
   * The slots of each schedule at or after its cursor that are taken: a
   * settlement rule claims ahead of it (`claimedSlotsFrom`).
   */
  private async claimsOf(
    m: EntityManager,
    ids: readonly string[],
  ): Promise<Map<string, Set<string>>> {
    const bySchedule = new Map<string, Set<string>>();
    if (ids.length === 0) return bySchedule;
    const rows = returnedRows<{ id: string; d: string }>(
      await m.query(
        `SELECT p.scheduled_transaction_id AS id,
                TO_CHAR(p.original_due_date, 'YYYY-MM-DD') AS d
           FROM scheduled_transaction_postings p
           JOIN scheduled_transactions s ON s.id = p.scheduled_transaction_id
          WHERE s.id = ANY($1::uuid[])
            AND p.original_due_date >= s.next_due_date`,
        [[...ids]],
      ),
    );
    for (const { id, d } of rows) {
      bySchedule.set(id, (bySchedule.get(id) ?? new Set()).add(d));
    }
    return bySchedule;
  }

  /**
   * Each schedule's occurrences in the order it posts them, without a gap up to
   * the last one listed (`expansionReach`).
   */
  private async expandInOrder(
    userId: string,
    read: ReadSchedules,
    through: string,
  ): Promise<[ScheduledTransaction, ResolvedScheduledOccurrence[]][]> {
    const result: [ScheduledTransaction, ResolvedScheduledOccurrence[]][] = [];
    const byReach = new Map<string, ScheduledTransaction[]>();
    for (const schedule of read.schedules) {
      const overrides = read.overrides.get(schedule.id) ?? [];
      const reach = expansionReach(overrides, through);
      // Nothing due in the window: not worth pricing.
      if (
        expandOccurrenceSlots(schedule, overrides, { through: reach })
          .length === 0
      ) {
        continue;
      }
      byReach.set(reach, [...(byReach.get(reach) ?? []), schedule]);
    }
    for (const [reach, schedules] of byReach) {
      const slots = await this.occurrences.expand(userId, schedules, {
        through: reach,
      });
      for (const schedule of schedules) {
        result.push([
          schedule,
          slots
            .filter((slot) => slot.scheduledTransactionId === schedule.id)
            .sort((a, b) => a.originalDate.localeCompare(b.originalDate)),
        ]);
      }
    }
    return result;
  }

  /**
   * What each split occurrence of one schedule puts on its lines: the
   * override's own lines, a loan bill's projected ones, else the template in
   * the currency's smallest unit; a payroll deduction under its maximum. Null
   * when a line's amount is unknown.
   */
  private async linePricer(
    userId: string,
    schedule: ScheduledTransaction,
    count: number,
  ): Promise<LinePricer> {
    const splits = schedule.splits ?? [];
    const pays = splits.some((split) => split.transferAccountId);
    const projected = pays
      ? await this.loanService.projectOccurrenceLineAmounts(
          userId,
          schedule.id,
          count,
        )
      : null;
    const template =
      projected === null && splits.length > 0
        ? (await this.loanService.bookTemplateAtMinorUnit(schedule, splits))
            .amountsBySplitId
        : null;
    const cap = await this.deductionCap(userId, schedule);

    return async (slot, override, date, earlier) => {
      const own = override?.isSplit === true ? override.splits : null;
      if (own?.length) {
        if (own.some((line) => line.investment)) return null;
        return cap(date, own.map(overrideLine), earlier);
      }
      const amounts = projected ? projected.get(slot.originalDate) : template;
      if (!amounts) return null;
      return cap(
        date,
        splits.map((split, index) =>
          templateLine(split, index, amounts.get(split.id)),
        ),
        earlier,
      );
    };
  }

  /** The yearly maximum of a payroll deduction, as the posting applies it. */
  private async deductionCap(
    userId: string,
    schedule: ScheduledTransaction,
  ): Promise<
    (
      date: string,
      lines: RawLine[],
      earlier: readonly PaidOccurrence[],
    ) => Promise<RawLine[]>
  > {
    const { rules, peers } = await withScopedDb(this.dataSource, async (m) => {
      const own = await m.getRepository(PayrollDeductionRule).find({
        where: { scheduledTransactionId: schedule.id, userId },
        relations: ["periods"],
      });
      return {
        rules: own,
        peers: await loadPooledPeerRules(
          m,
          userId,
          schedule.id,
          [...new Set(own.map((rule) => rule.categoryId))],
          schedule.currencyCode,
        ),
      };
    });
    if (rules.length === 0) return async (_date, lines) => lines;
    // Lines of one category share its room in order, so the earlier
    // occurrences' lines of the same period go first.
    const inPeriod = (line: RawLine, paid: string, date: string): boolean => {
      const rule = rules.find((r) => r.categoryId === line.categoryId);
      return (
        rule !== undefined &&
        deductionPeriod(rule.resetDate, paid).periodStart ===
          deductionPeriod(rule.resetDate, date).periodStart
      );
    };
    return (date, lines, earlier) =>
      withScopedDb(this.dataSource, async (m) => {
        const before = earlier.flatMap(({ occurrence, date: paid }) =>
          (occurrence.lines ?? []).filter((line) => inPeriod(line, paid, date)),
        );
        const capped = await applyPayrollDeductionCaps(
          m,
          userId,
          rules,
          schedule.currencyCode,
          date,
          [...before, ...lines].map((line) => ({
            ...line,
            splitKind: line.transferAccountId ? "transfer" : "category",
          })),
          peers,
        );
        return capped.splits
          .slice(before.length)
          .map(({ splitKind: _kind, ...line }) => line);
      });
  }

  /**
   * The names the review shows for each category and each line's account, and
   * no amount for an occurrence with a line that cannot be paid.
   */
  private async withNames(
    userId: string,
    occurrences: ImportOccurrence[],
    raw: ReadonlyMap<ImportOccurrence, RawLine[]>,
  ): Promise<ImportOccurrence[]> {
    const lines = [...raw.values()].flat();
    const categoryIds = unique([
      ...occurrences.map((occurrence) => occurrence.categoryId),
      ...lines.map((line) => line.categoryId),
    ]);
    const accountIds = unique(lines.map((line) => line.transferAccountId));
    if (categoryIds.length + accountIds.length === 0 && lines.length === 0) {
      return occurrences;
    }
    const { names, open } = await withScopedDb(this.dataSource, async (m) => {
      const categories = await m.getRepository(Category).find({
        select: { id: true, name: true },
        where: { id: In(categoryIds), userId },
      });
      const accounts = await m.getRepository(Account).find({
        select: { id: true, name: true, isClosed: true },
        where: { id: In(accountIds), userId },
      });
      return {
        names: new Map(
          [...categories, ...accounts].map((row) => [row.id, row.name]),
        ),
        open: new Set(accounts.filter((a) => !a.isClosed).map((a) => a.id)),
      };
    });
    const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
    // A line that pays an account that is closed, or another person's, cannot
    // be posted here: the occurrence matches nothing and keeps its place.
    const unpayable = (line: RawLine) =>
      line.transferAccountId !== null && !open.has(line.transferAccountId);
    return occurrences.map((occurrence) => {
      if (raw.get(occurrence)?.some(unpayable)) {
        return { ...occurrence, amount: null };
      }
      return {
        ...occurrence,
        categoryName: nameOf(occurrence.categoryId),
        lines:
          raw.get(occurrence)?.map((line) => ({
            ...line,
            categoryName: nameOf(line.categoryId),
            transferAccountName: nameOf(line.transferAccountId),
          })) ?? null,
      };
    });
  }
}

const slotKey = (
  o: Pick<ImportOccurrence, "scheduledTransactionId" | "occurrenceDate">,
) => `${o.scheduledTransactionId}|${o.occurrenceDate}`;

function unique(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

/**
 * How far to expand so that no occurrence ahead of a listed one is missing. An
 * override can move a slot past `through`, and it still posts before the slots
 * behind it; or move a later slot into the window, and the slots ahead of that
 * one, due after `through`, still post first.
 */
function expansionReach(
  overrides: readonly ScheduledTransactionOverride[],
  through: string,
): string {
  let reach = through;
  for (;;) {
    const next = overrides.reduce((last, override) => {
      const slot = ensureYMD(override.originalDate);
      const due = ensureYMD(override.overrideDate);
      if (slot > last && due > last) return last;
      return [slot, due].reduce((a, b) => (b > a ? b : a), last);
    }, reach);
    if (next === reach) return reach;
    reach = next;
  }
}

/** Section 2: what a bank row's amount can state in full. */
function isPostableForBankRow(
  schedule: ScheduledTransaction,
  userId: string,
): boolean {
  if (
    schedule.splits?.some(
      (split) => split.kind === SplitKind.INVESTMENT || split.investmentAction,
    )
  ) {
    return false;
  }
  if (
    schedule.originalCurrencyCode &&
    (schedule.isSplit || schedule.amountIsEstimated)
  ) {
    return false;
  }
  // The other leg of a transfer into another owner's account cannot be
  // written inside the import's transaction (`writeTransferLegs`), and a
  // closed account takes no money at all.
  return (
    !schedule.isTransfer ||
    (schedule.transferAccount?.userId === userId &&
      !schedule.transferAccount.isClosed)
  );
}

function overrideLine(line: OverrideSplit, index: number): RawLine {
  return {
    id: occurrenceLineId(line, index),
    categoryId: line.categoryId ?? null,
    transferAccountId: line.transferAccountId ?? null,
    memo: line.memo ?? null,
    amount: Number(line.amount),
  };
}

function templateLine(
  split: ScheduledTransactionSplit,
  index: number,
  amount: number | undefined,
): RawLine {
  return {
    id: occurrenceLineId(split, index),
    categoryId: split.categoryId ?? null,
    transferAccountId: split.transferAccountId ?? null,
    memo: split.memo ?? null,
    amount: amount ?? Number(split.amount),
  };
}

function toImportOccurrence(
  schedule: ScheduledTransaction,
  slot: ResolvedScheduledOccurrence,
  amount: number | null,
): ImportOccurrence {
  return {
    scheduledTransactionId: schedule.id,
    name: schedule.name,
    payeeId: schedule.payeeId ?? null,
    payeeName: schedule.payee?.name ?? schedule.payeeName ?? null,
    occurrenceDate: slot.originalDate,
    dueDate: slot.dueDate,
    overrideId: slot.overrideId,
    amount,
    estimated: slot.estimated,
    windowDays: tradeScheduleWindowDays(
      schedule.frequency,
      schedule.customRecurrence,
    ),
    categoryId: slot.isSplit ? null : slot.categoryId,
    categoryName: null,
    transferAccountId: schedule.isTransfer ? schedule.transferAccountId : null,
    transferAccountName: schedule.isTransfer
      ? (schedule.transferAccount?.name ?? null)
      : null,
    lines: null,
  };
}

/**
 * What the bank is expected to move. A split's own lines say it, unless an
 * override states an amount and no lines; a transfer always leaves the account.
 */
function occurrenceAmount(
  schedule: ScheduledTransaction,
  slot: ResolvedScheduledOccurrence,
  lines: RawLine[] | null,
  override: ScheduledTransactionOverride | undefined,
  moneyDecimals: number,
): number | null {
  if (slot.amount === null) return null;
  if (schedule.isTransfer) return -Math.abs(slot.amount);
  if (!slot.isSplit) return slot.amount;
  if (lines === null) return null;
  const statesAmountOnly =
    override?.amount !== null &&
    override?.amount !== undefined &&
    !override.splits?.length;
  return statesAmountOnly
    ? slot.amount
    : sumMoney(
        lines.map((line) => line.amount),
        moneyDecimals,
      );
}

/**
 * Everything about a schedule that decides what an occurrence is and what it
 * posts. `updatedAt` covers the columns not named here.
 */
function scheduleFingerprint(
  schedule: ScheduledTransaction,
  overrides: readonly ScheduledTransactionOverride[],
  claims: ReadonlySet<string> = new Set(),
): string {
  return JSON.stringify([
    ensureYMD(schedule.nextDueDate),
    schedule.isActive,
    schedule.updatedAt?.getTime() ?? null,
    (schedule.splits ?? [])
      .map((split) => [
        split.id,
        split.categoryId ?? null,
        split.transferAccountId ?? null,
        Number(split.amount),
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    overrides
      .map((o) => [
        o.id,
        ensureYMD(o.originalDate),
        ensureYMD(o.overrideDate),
        o.updatedAt?.getTime() ?? null,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [...claims].sort(),
  ]);
}

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  forwardRef,
} from "@nestjs/common";
import { DataSource, EntityManager, In, MoreThanOrEqual } from "typeorm";
import { AccountsService } from "../accounts/accounts.service";
import { Account } from "../accounts/entities/account.entity";
import { LOAN_LIKE_ACCOUNT_TYPES } from "../common/currency-minor-unit.util";
import { addDaysYMD } from "../common/date-utils";
import { lockCategoryOwnerShared } from "../common/db/locks";
import { withScopedDb } from "../common/db/scoped-db";
import { ensureYMD } from "../common/recurrence";
import { expandOccurrenceSlots } from "../common/scheduled-occurrences";
import { tr } from "../i18n/translate";
import { orphanedOverrides } from "./custom-recurrence-write";
import {
  ApplyWhatIfDto,
  WHAT_IF_MAX_SLOTS,
  WhatIfApplied,
  WhatIfNewScheduleDto,
  WhatIfOccurrenceChangeDto,
  WhatIfScheduleChangeDto,
  WhatIfSeenScheduleDto,
} from "./dto/apply-what-if.dto";
import { UpdateScheduledTransactionDto } from "./dto/update-scheduled-transaction.dto";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransactionSplit } from "./entities/scheduled-transaction-split.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  ScheduledTransactionsService,
  UpdatedSchedule,
} from "./scheduled-transactions.service";

/** A schedule held under its row lock, with its pending edited payments. */
interface LockedSchedule {
  readonly schedule: ScheduledTransaction;
  /** By recurrence slot, `YYYY-MM-DD`. */
  readonly overrides: ReadonlyMap<string, ScheduledTransactionOverride>;
}

const changedConcurrently = () =>
  new ConflictException(
    tr(
      "errors.scheduled.changedConcurrently",
      "The scheduled transaction changed during the operation. Reload it and retry.",
    ),
  );

const notPending = (date: string) =>
  new BadRequestException(
    tr(
      "errors.scheduled.whatIfSlotNotPending",
      `The payment of ${date} is not one this schedule still has to come`,
      { date },
    ),
  );

const needsEditor = (name: string) =>
  new BadRequestException(
    tr(
      "errors.scheduled.whatIfNeedsEditor",
      `The new amount of "${name}" has to be entered in its own editor`,
      { name },
    ),
  );

const notYet = (name: string) =>
  new BadRequestException(
    tr(
      "errors.scheduled.whatIfNotYet",
      `This change of "${name}" can only be stored once its payment is the next one`,
      { name },
    ),
  );

/** An optional field's value; absent, null and the "" a form may send say nothing. */
const stated = <T>(value: T | null | undefined): T | null =>
  value === undefined || (value as unknown) === "" ? null : value;

/** Same instant, whichever way the client spelled it. */
const sameInstant = (a: Date | string, b: Date | string): boolean =>
  new Date(a).getTime() === new Date(b).getTime();

/**
 * Stores a What If plan on the real schedules
 * (docs/specs/bills-what-if.md section 8, INV-WHATIF-003): one transaction,
 * judged against the schedules as the person reviewed them, through the same
 * writes the bill form, the payment editor and the Skip button use.
 */
@Injectable()
export class ScheduledWhatIfService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly scheduled: ScheduledTransactionsService,
    @Inject(forwardRef(() => AccountsService))
    private readonly accounts: AccountsService,
  ) {}

  async apply(userId: string, dto: ApplyWhatIfDto): Promise<WhatIfApplied> {
    this.assertRequestShape(dto);
    const { updated, created } = await withScopedDb(
      this.dataSource,
      async (m) => {
        // Schedules and overrides written below may name a category, whose
        // owner lock comes before any row lock (`common/db/locks.ts`).
        await lockCategoryOwnerShared(m, userId);
        await this.lockAsSeen(m, userId, dto.seen);

        const updated: UpdatedSchedule[] = [];
        for (const change of dto.scheduleChanges) {
          updated.push(await this.applyScheduleChange(m, userId, change));
        }
        for (const change of dto.occurrenceChanges) {
          await this.applyOccurrenceChange(m, userId, change);
        }
        // A skip moves the bill on after its change was read: what redo writes
        // is the bill as the whole plan left it.
        for (const change of updated) {
          if (
            dto.occurrenceChanges.some(
              (c) => c.skip && c.scheduledTransactionId === change.after.id,
            )
          ) {
            change.after = await this.scheduled.findOne(
              userId,
              change.after.id,
            );
          }
        }
        const created: ScheduledTransaction[] = [];
        for (const item of dto.newSchedules) {
          created.push(await this.createSchedule(m, userId, item));
        }
        return { updated, created };
      },
    );

    // After the commit, one entry each (`recordCreated`).
    for (const schedule of updated) {
      this.scheduled.recordUpdated(userId, schedule);
    }
    for (const schedule of created) {
      this.scheduled.recordCreated(userId, schedule);
    }
    return {
      changed: [
        ...new Set([
          ...updated.map(({ after }) => after.id),
          ...dto.occurrenceChanges.map((c) => c.scheduledTransactionId),
        ]),
      ],
      created: created.map(({ id }) => id),
    };
  }

  /**
   * Refuse a request that contradicts itself: a changed schedule it does not
   * say how it saw, one with two permanent changes, a payment changed twice.
   */
  private assertRequestShape(dto: ApplyWhatIfDto): void {
    const seen = new Set(dto.seen.map(({ id }) => id));
    const permanent = dto.scheduleChanges.map((c) => c.scheduledTransactionId);
    const slots = dto.occurrenceChanges.flatMap((change) =>
      change.slots.map((slot) => `${change.scheduledTransactionId}|${slot}`),
    );
    const named = [
      ...permanent,
      ...dto.occurrenceChanges.map((c) => c.scheduledTransactionId),
    ];
    const newIds = dto.newSchedules.map(({ id }) => id);
    const repeats = (values: readonly string[]) =>
      new Set(values).size !== values.length;
    if (
      seen.size !== dto.seen.length ||
      named.some((id) => !seen.has(id)) ||
      repeats(permanent) ||
      repeats(slots) ||
      repeats(newIds)
    ) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.whatIfContradiction",
          "The plan changes the same payment twice or names a schedule it did not review",
        ),
      );
    }
  }

  /**
   * Lock every named schedule in id order, then its pending overrides, and
   * refuse the whole request unless each is exactly what the person saw. Runs
   * before the first write.
   */
  private async lockAsSeen(
    m: EntityManager,
    userId: string,
    seen: readonly WhatIfSeenScheduleDto[],
  ): Promise<void> {
    const ordered = [...seen].sort((a, b) => a.id.localeCompare(b.id));
    for (const reviewed of ordered) {
      const held = await this.lockSchedule(m, userId, reviewed.id);
      const { schedule } = held;
      const overrides = [...held.overrides.values()];
      const reviewedAt = new Map(
        reviewed.overrides.map((o) => [o.id, o.updatedAt]),
      );
      const asSeen =
        schedule.isActive &&
        sameInstant(schedule.updatedAt, reviewed.updatedAt) &&
        ensureYMD(schedule.nextDueDate) === reviewed.nextDueDate &&
        overrides.length === reviewedAt.size &&
        overrides.every((o) => {
          const at = reviewedAt.get(o.id);
          return at !== undefined && sameInstant(o.updatedAt, at);
        });
      if (!asSeen) throw changedConcurrently();
    }
  }

  /** The schedule and its pending overrides, read under their row locks. */
  private async lockSchedule(
    m: EntityManager,
    userId: string,
    id: string,
  ): Promise<LockedSchedule> {
    const schedule = await m.findOne(ScheduledTransaction, {
      where: { id, userId },
      lock: { mode: "pessimistic_write" },
    });
    // Deleted since, or another person's: neither is what was reviewed.
    if (!schedule) throw changedConcurrently();
    const overrides = await m.find(ScheduledTransactionOverride, {
      where: {
        scheduledTransactionId: id,
        originalDate: MoreThanOrEqual(ensureYMD(schedule.nextDueDate)),
      },
      order: { id: "ASC" },
      lock: { mode: "pessimistic_write" },
    });
    return {
      schedule,
      overrides: new Map(overrides.map((o) => [ensureYMD(o.originalDate), o])),
    };
  }

  /** The slots still to come through `through`, in order. */
  private pendingSlots(
    schedule: ScheduledTransaction,
    through: string,
  ): string[] {
    if (!schedule.isActive) return [];
    return expandOccurrenceSlots(schedule, [], { through }).map(
      (slot) => slot.originalDate,
    );
  }

  private async applyScheduleChange(
    m: EntityManager,
    userId: string,
    change: WhatIfScheduleChangeDto,
  ): Promise<UpdatedSchedule> {
    const { schedule, overrides } = await this.lockSchedule(
      m,
      userId,
      change.scheduledTransactionId,
    );
    const slots = this.pendingSlots(schedule, change.from);
    if (slots[slots.length - 1] !== change.from) throw notPending(change.from);
    const fromNext = slots.length === 1;
    const update = (dto: UpdateScheduledTransactionDto) =>
      this.scheduled.updateWithoutHistory(userId, schedule.id, dto, {
        actorIsDelegate: false,
      });

    if (change.stop) {
      return update(
        fromNext
          ? { isActive: false }
          : { endDate: addDaysYMD(change.from, -1) },
      );
    }

    const amount = stated(change.amount);
    const frequency = stated(change.frequency);
    const firstDate = stated(change.firstDate);
    if (amount === null && frequency === null && firstDate === null) {
      throw new BadRequestException(
        tr("errors.scheduled.whatIfEmptyChange", "This change says nothing"),
      );
    }
    const movesPattern = frequency !== null || firstDate !== null;
    if (movesPattern && !fromNext) throw notYet(schedule.name);
    if (amount !== null) {
      await this.assertAmountIsPlain(m, userId, schedule, { permanent: true });
      if (!fromNext) {
        if (schedule.amountIsEstimated) throw notYet(schedule.name);
        await this.pinEarlierAmounts(userId, schedule, overrides, slots);
      }
    }
    return update({
      ...(amount !== null && { amount }),
      ...(amount !== null &&
        schedule.amountIsEstimated && { amountIsEstimated: false }),
      ...(frequency !== null && { frequency }),
      ...(firstDate !== null && { nextDueDate: firstDate }),
      ...(movesPattern && {
        removeOverrideIds: orphanedOverrides(
          {
            frequency: frequency ?? schedule.frequency,
            nextDueDate: firstDate ?? ensureYMD(schedule.nextDueDate),
            startDate: ensureYMD(schedule.startDate),
            customRecurrence:
              frequency === null ? schedule.customRecurrence : null,
            previousNextDueDate: ensureYMD(schedule.nextDueDate),
          },
          [...overrides.values()],
        ).map(({ id }) => id),
      }),
    });
  }

  /**
   * Hold the payments before a later permanent amount at today's amount: an
   * override for each that states none. `slots` ends with the first changed one.
   */
  private async pinEarlierAmounts(
    userId: string,
    schedule: ScheduledTransaction,
    overrides: LockedSchedule["overrides"],
    slots: readonly string[],
  ): Promise<void> {
    const earlier = slots.slice(0, -1);
    if (earlier.length > WHAT_IF_MAX_SLOTS) throw notYet(schedule.name);
    const amount = Number(schedule.amount);
    for (const slot of earlier) {
      const held = overrides.get(slot);
      if (held && (held.amount !== null || held.isSplit === true)) continue;
      await this.writeOverride(userId, schedule.id, slot, held, { amount });
    }
  }

  private async applyOccurrenceChange(
    m: EntityManager,
    userId: string,
    change: WhatIfOccurrenceChangeDto,
  ): Promise<void> {
    const { schedule, overrides } = await this.lockSchedule(
      m,
      userId,
      change.scheduledTransactionId,
    );
    const slots = [...change.slots].sort();
    const pending = new Set(
      this.pendingSlots(schedule, slots[slots.length - 1]),
    );
    const missing = slots.find((slot) => !pending.has(slot));
    if (missing) throw notPending(missing);

    if (change.skip) {
      await this.skipSlots(m, userId, schedule, slots);
      return;
    }

    const amount = stated(change.amount);
    const shiftDays = stated(change.shiftDays);
    if (amount === null && shiftDays === null) {
      throw new BadRequestException(
        tr("errors.scheduled.whatIfEmptyChange", "This change says nothing"),
      );
    }
    if (amount !== null) {
      await this.assertAmountIsPlain(m, userId, schedule, { permanent: false });
      if (slots.some((slot) => overrides.get(slot)?.isSplit === true)) {
        throw needsEditor(schedule.name);
      }
    }
    for (const slot of slots) {
      await this.writeOverride(userId, schedule.id, slot, overrides.get(slot), {
        ...(amount !== null && { amount }),
        ...(shiftDays !== null && {
          overrideDate: addDaysYMD(slot, shiftDays),
        }),
      });
    }
  }

  /**
   * Skip the payments that are next in line as the Skip button does, and hold
   * each later one at 0, never posted automatically: a schedule has one cursor,
   * so a payment behind another cannot be consumed before it.
   */
  private async skipSlots(
    m: EntityManager,
    userId: string,
    schedule: ScheduledTransaction,
    slots: readonly string[],
  ): Promise<void> {
    const remaining = [...slots];
    let current = schedule;
    while (
      remaining.length > 0 &&
      current.isActive &&
      ensureYMD(current.nextDueDate) === remaining[0]
    ) {
      current = await this.scheduled.skip(userId, schedule.id);
      // A skip also steps over slots a settlement rule already claimed.
      const cursor = ensureYMD(current.nextDueDate);
      while (
        remaining.length > 0 &&
        (remaining[0] < cursor || schedule.frequency === "ONCE")
      ) {
        remaining.shift();
      }
    }
    if (remaining.length === 0) return;
    if (schedule.isInvestment || (await this.paysLoan(m, userId, schedule))) {
      throw notYet(schedule.name);
    }
    const { overrides } = await this.lockSchedule(m, userId, schedule.id);
    for (const slot of remaining) {
      await this.writeOverride(userId, schedule.id, slot, overrides.get(slot), {
        amount: 0,
        autoPost: false,
        ...(schedule.isSplit || overrides.get(slot)?.isSplit
          ? { isSplit: false, splits: null }
          : {}),
      });
    }
  }

  private async writeOverride(
    userId: string,
    scheduleId: string,
    slot: string,
    held: ScheduledTransactionOverride | undefined,
    fields: {
      amount?: number;
      overrideDate?: string;
      autoPost?: boolean;
      isSplit?: boolean;
      splits?: null;
    },
  ): Promise<void> {
    if (held) {
      await this.scheduled.updateOverride(userId, scheduleId, held.id, fields, {
        actorIsDelegate: false,
      });
      return;
    }
    await this.scheduled.createOverride(
      userId,
      scheduleId,
      { originalDate: slot, overrideDate: slot, ...fields },
      { actorIsDelegate: false },
    );
  }

  /**
   * Refuse an amount that has lines, a trade, an installment or a foreign
   * entry behind it: which of those the difference belongs to is the person's
   * to say, in the editor that shows them.
   */
  private async assertAmountIsPlain(
    m: EntityManager,
    userId: string,
    schedule: ScheduledTransaction,
    { permanent }: { permanent: boolean },
  ): Promise<void> {
    const foreign =
      !!schedule.originalCurrencyCode && schedule.originalAmount !== null;
    if (
      schedule.isSplit ||
      schedule.isInvestment ||
      (permanent && foreign) ||
      (await this.paysLoan(m, userId, schedule))
    ) {
      throw needsEditor(schedule.name);
    }
  }

  /** A loan's or mortgage's payment: named by the account, or paying into one. */
  private async paysLoan(
    m: EntityManager,
    userId: string,
    schedule: ScheduledTransaction,
  ): Promise<boolean> {
    const lines = schedule.isSplit
      ? await m.find(ScheduledTransactionSplit, {
          where: { scheduledTransactionId: schedule.id },
          select: { id: true, transferAccountId: true },
        })
      : [];
    const intoIds = [
      schedule.isTransfer ? schedule.transferAccountId : null,
      ...lines.map((line) => line.transferAccountId),
    ].filter((id): id is string => !!id);
    const accounts = await m.find(Account, {
      where: [
        { scheduledTransactionId: schedule.id, userId },
        ...(intoIds.length > 0 ? [{ id: In(intoIds) }] : []),
      ],
      select: { id: true, accountType: true, scheduledTransactionId: true },
    });
    return accounts.some(
      (account) =>
        account.scheduledTransactionId === schedule.id ||
        LOAN_LIKE_ACCOUNT_TYPES.has(account.accountType),
    );
  }

  private async createSchedule(
    m: EntityManager,
    userId: string,
    item: WhatIfNewScheduleDto,
  ): Promise<ScheduledTransaction> {
    // The ordinary repeat of a request whose answer was lost. Two at once are
    // refused by the primary key, which rolls the loser back with a 409 too.
    if (await m.existsBy(ScheduledTransaction, { id: item.id })) {
      throw changedConcurrently();
    }
    const account = await this.accounts.findOne(userId, item.accountId);
    return this.scheduled.createWithoutHistory(
      userId,
      {
        name: item.name,
        accountId: item.accountId,
        amount: item.amount,
        currencyCode: account.currencyCode,
        frequency: item.frequency,
        nextDueDate: item.date,
        ...(stated(item.payments) !== null && {
          occurrencesRemaining: item.payments as number,
        }),
        ...(item.categoryId && { categoryId: item.categoryId }),
        ...(item.transferAccountId && {
          isTransfer: true,
          transferAccountId: item.transferAccountId,
        }),
      },
      { actorIsDelegate: false, id: item.id },
    );
  }
}

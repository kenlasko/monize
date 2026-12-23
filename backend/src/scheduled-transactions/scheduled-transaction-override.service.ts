import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import { DataSource, EntityManager, QueryFailedError } from "typeorm";
import {
  ScheduledTransactionOverride,
  OverrideSplit,
} from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import { assertOverrideAutoPostAllowed } from "./occurrence-auto-post";
import {
  CreateScheduledTransactionOverrideDto,
  UpdateScheduledTransactionOverrideDto,
  OverrideSplitDto,
} from "./dto/scheduled-transaction-override.dto";

/**
 * Currency-pair provenance for an override's investment splits (issue #1167),
 * keyed by split index. Derived by the scheduled service, which owns the
 * settlement account; the override service just merges it into the stored jsonb.
 */
export type OverrideInvestmentProvenance = Map<
  number,
  { from: string | null; to: string | null }
>;
import { Account } from "../accounts/entities/account.entity";
import type { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { assertActionAllowedInSplit } from "../transactions/investment-split-line.util";
import {
  resolveLineBrokerages,
  storedLineBrokerageId,
} from "../transactions/split-line-brokerage";
import { validateSplitAmountSum } from "../common/split-amount.util";
import { withScopedDb } from "../common/db/scoped-db";
import {
  fitOverrideCategories,
  lockOverrideCategoryOwner,
} from "./scheduled-category-fit";
import { assertAmountPrecision } from "../common/amount-precision.util";
import { assertOverrideSplitChargesPost } from "./scheduled-split-investment-charges";
import { stampOverrideReceivedAmounts } from "./scheduled-split-received-amount";
import {
  loadCurrencyPlaces,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { FIAT_MONEY_DECIMALS } from "../common/round.util";
import { tr } from "../i18n/translate";
import { readOverridePostingContent } from "./schedule-posting-content";

/** PostgreSQL's unique-violation SQLSTATE. */
const UNIQUE_VIOLATION = "23505";

/**
 * The constraint that names an occurrence: one override per recurrence slot
 * (migration 168). Matched by name, so a violation of some OTHER unique
 * constraint on this table is not reported as "you already have an override for
 * that occurrence" -- a message about the wrong thing sends the caller to fix
 * something that is not broken.
 */
const OCCURRENCE_IDENTITY_CONSTRAINT = "uq_sched_txn_overrides_occurrence";

/**
 * Lock, and so prove, every account an override's split lines transfer into
 * or trade in.
 * Those ids live in the `splits` JSONB, which no foreign key guards, so nothing
 * else stops a line naming another user's account or one being deleted. The
 * share lock conflicts with the delete's `lockAccountsForBalanceWrite`: an
 * account delete either sees this override in its count or this write waits
 * and then finds the account gone (INV-ACCOUNTDELETE-001).
 */
async function lockOverrideLineAccounts(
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
 * An override's split lines as they are stored: each investment line's action
 * is one a split can hold and its brokerage is the owner's own, or the refusal
 * the posting would give. The brokerage is left out when it is the one linked
 * to the schedule's account, as on the schedule's own lines.
 */
async function resolveOverrideLineBrokerages<
  S extends {
    investment?: { action: string; brokerageAccountId?: string | null } | null;
  },
>(
  m: EntityManager,
  scheduledTransactionId: string,
  splits: readonly S[] | null | undefined,
): Promise<S[] | null | undefined> {
  const lines = (splits ?? []).flatMap((split) =>
    split.investment ? [split.investment] : [],
  );
  if (!splits || lines.length === 0) return splits && [...splits];
  for (const line of lines) {
    assertActionAllowedInSplit(line.action as InvestmentAction);
  }
  const schedule = await m.getRepository(ScheduledTransaction).findOne({
    where: { id: scheduledTransactionId },
    select: { id: true, userId: true, accountId: true },
  });
  const parent = schedule
    ? await m.getRepository(Account).findOne({
        where: { id: schedule.accountId, userId: schedule.userId },
      })
    : null;
  if (!schedule || !parent) {
    throw new NotFoundException(
      tr("errors.accounts.notFound", "Account not found"),
    );
  }
  await resolveLineBrokerages(
    m,
    schedule.userId,
    parent,
    lines.map((line) => line.brokerageAccountId),
  );
  return splits.map((split) =>
    split.investment
      ? {
          ...split,
          investment: {
            ...split.investment,
            brokerageAccountId:
              storedLineBrokerageId(
                parent,
                split.investment.brokerageAccountId,
              ) ?? undefined,
          },
        }
      : split,
  );
}

function isOccurrenceAlreadyOverridden(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { code?: string; constraint?: string } | undefined;
  return (
    driver?.code === UNIQUE_VIOLATION &&
    driver?.constraint === OCCURRENCE_IDENTITY_CONSTRAINT
  );
}

@Injectable()
export class ScheduledTransactionOverrideService {
  private readonly logger = new Logger(
    ScheduledTransactionOverrideService.name,
  );

  constructor(private dataSource: DataSource) {}

  /**
   * Reshape override split DTOs into the stored jsonb, merging in the
   * currency-pair provenance for any investment split that carries a rate
   * (issue #1167). The pair travels inside the split's `investment` object so
   * the posting path can tell a still-valid stored rate from a stale one.
   */
  private buildOverrideSplits(
    splits: OverrideSplitDto[] | null | undefined,
    investmentProvenance?: OverrideInvestmentProvenance,
  ): OverrideSplit[] | null {
    return (
      splits?.map((s, index) => {
        const pair = investmentProvenance?.get(index);
        // When the service decided a pair for this split, apply it -- including a
        // deliberate null (a legacy or unverifiable rate the server refuses to
        // bless, #1167 R7-F2), which overwrites any stale pair the client echoed
        // with "unprovenanced" (undefined) so posting re-resolves it.
        const investment =
          s.investment && pair
            ? {
                ...s.investment,
                exchangeRateFromCurrency: pair.from ?? undefined,
                exchangeRateToCurrency: pair.to ?? undefined,
              }
            : s.investment;
        return {
          // Preserve the stable id a continuing split echoes (sourceSplitId), or
          // mint one for a new split, so identity survives across edits (#1167 F4).
          id: s.sourceSplitId ?? randomUUID(),
          splitKind: s.splitKind,
          categoryId: s.categoryId ?? null,
          transferAccountId: s.transferAccountId ?? null,
          investment,
          amount: s.amount,
          // The figure as the request stated it; `stampOverrideReceivedAmounts`
          // judges it and adds its pair inside the write's transaction.
          ...(s.transferTargetAmount !== undefined &&
          s.transferTargetAmount !== null
            ? { transferTargetAmount: s.transferTargetAmount }
            : {}),
          memo: s.memo ?? null,
        };
      }) ?? null
    );
  }

  async createOverride(
    scheduledTransactionId: string,
    createDto: CreateScheduledTransactionOverrideDto,
    investmentProvenance?: OverrideInvestmentProvenance,
    amountCurrencyCode?: string,
    /** An acting delegate writes it (INV-RULE-001); verified identity only. */
    actor: { writtenByDelegate?: boolean } = {},
  ): Promise<ScheduledTransactionOverride> {
    return withScopedDb(this.dataSource, async (m) => {
      // First lock: the category-owner lock before the schedule's row lock
      // the checks below take (`common/db/locks.ts`).
      await lockOverrideCategoryOwner(m, scheduledTransactionId, createDto);
      const decimals = await this.assertOverrideAmountsPrecision(
        m,
        amountCurrencyCode,
        createDto,
      );
      await this.assertAutoPostAllowed(m, scheduledTransactionId, createDto);
      // The override's category fits the schedule's kind and each split line
      // its own, all the owner's (INV-CATEGORY-001), before the write.
      await fitOverrideCategories(m, scheduledTransactionId, createDto);
      // An investment line a posting would refuse is refused now.
      await assertOverrideSplitChargesPost(
        m,
        scheduledTransactionId,
        createDto.splits,
      );
      const repo = m.getRepository(ScheduledTransactionOverride);
      // The friendly refusal, for the ordinary case. It is NOT what makes one
      // override per occurrence true: a SELECT is not a lock, so two concurrent
      // creates for one slot both read no existing row and both proceed. The
      // database's `uq_sched_txn_overrides_occurrence` is the mechanism
      // (migration 168); this read exists so the common case gets a 400 naming
      // the date instead of a driver error, and the catch below turns the
      // constraint's own refusal into the same message.
      const existing = await repo
        .createQueryBuilder("override")
        .where("override.scheduledTransactionId = :scheduledTransactionId", {
          scheduledTransactionId,
        })
        .andWhere("override.originalDate = :date", {
          date: createDto.originalDate,
        })
        .getOne();

      if (existing) {
        throw this.occurrenceAlreadyOverridden(createDto.originalDate);
      }

      if (
        createDto.isSplit &&
        createDto.splits &&
        createDto.splits.length > 0
      ) {
        if (createDto.amount === undefined || createDto.amount === null) {
          throw new BadRequestException(
            tr(
              "errors.scheduled.splitOverrideRequiresAmount",
              "Amount is required when creating split override",
            ),
          );
        }
        this.validateOverrideSplits(
          createDto.splits,
          createDto.amount,
          decimals,
        );
      }

      await lockOverrideLineAccounts(
        m,
        scheduledTransactionId,
        createDto.splits,
      );

      const override = repo.create({
        scheduledTransactionId,
        originalDate: createDto.originalDate,
        overrideDate: createDto.overrideDate,
        amount: createDto.amount ?? null,
        categoryId: createDto.categoryId ?? null,
        description: createDto.description ?? null,
        isSplit: createDto.isSplit ?? null,
        splits: await stampOverrideReceivedAmounts(
          m,
          scheduledTransactionId,
          this.buildOverrideSplits(
            await resolveOverrideLineBrokerages(
              m,
              scheduledTransactionId,
              createDto.splits,
            ),
            investmentProvenance,
          ),
        ),
        investmentQuantity: createDto.investmentQuantity ?? null,
        investmentPrice: createDto.investmentPrice ?? null,
        investmentTotalAmount: createDto.investmentTotalAmount ?? null,
        autoPost: createDto.autoPost ?? null,
        writtenByDelegate: actor.writtenByDelegate === true,
      });

      try {
        return await repo.save(override);
      } catch (error) {
        // The loser of a concurrent create. Rejected by the constraint before
        // anything committed, and reported as the same 400 the pre-check gives
        // -- a caller must not have to tell the two apart.
        if (isOccurrenceAlreadyOverridden(error)) {
          throw this.occurrenceAlreadyOverridden(createDto.originalDate);
        }
        throw error;
      }
    });
  }

  /** One message for both routes to the same refusal. */
  private occurrenceAlreadyOverridden(
    originalDate: string,
  ): BadRequestException {
    return new BadRequestException(
      tr(
        "errors.scheduled.overrideAlreadyExists",
        `An override already exists for the ${originalDate} occurrence. Use update instead.`,
        { originalDate },
      ),
    );
  }

  async findOverrides(
    scheduledTransactionId: string,
  ): Promise<ScheduledTransactionOverride[]> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransactionOverride).find({
        where: { scheduledTransactionId },
        relations: ["category"],
        order: { overrideDate: "ASC" },
      }),
    );
  }

  async findOverride(
    scheduledTransactionId: string,
    overrideId: string,
  ): Promise<ScheduledTransactionOverride> {
    return withScopedDb(this.dataSource, (m) =>
      this.readOverride(m, scheduledTransactionId, overrideId),
    );
  }

  private async readOverride(
    m: EntityManager,
    scheduledTransactionId: string,
    overrideId: string,
    forUpdate = false,
  ): Promise<ScheduledTransactionOverride> {
    const repo = m.getRepository(ScheduledTransactionOverride);
    const where = { id: overrideId, scheduledTransactionId };
    // Lock the override alone before loading its nullable category.
    const locked =
      !forUpdate ||
      (await repo.findOne({
        where,
        select: { id: true },
        lock: { mode: "pessimistic_write" },
      }));
    const override = locked
      ? await repo.findOne({ where, relations: ["category"] })
      : null;

    if (!override) {
      throw new NotFoundException(
        tr(
          "errors.scheduled.overrideNotFound",
          `Override with ID ${overrideId} not found`,
          { overrideId },
        ),
      );
    }

    return override;
  }

  async findOverrideByDate(
    scheduledTransactionId: string,
    date: string,
  ): Promise<ScheduledTransactionOverride | null> {
    const normalizedDate = date.split("T")[0];

    this.logger.debug(
      `findOverrideByDate: Looking for override with scheduledTransactionId=${scheduledTransactionId}, date=${normalizedDate}`,
    );

    const allOverrides = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransactionOverride).find({
        where: { scheduledTransactionId },
        relations: ["category"],
      }),
    );

    this.logger.debug(
      `findOverrideByDate: Found ${allOverrides.length} total overrides for transaction`,
    );

    const override = allOverrides.find((o) => {
      const originalDate = String(o.originalDate).split("T")[0];
      this.logger.debug(
        `findOverrideByDate: Comparing originalDate ${originalDate} with ${normalizedDate}`,
      );
      return originalDate === normalizedDate;
    });

    this.logger.debug(
      `findOverrideByDate: Result = ${override ? `found id=${override.id}` : "null"}`,
    );

    return override || null;
  }

  async updateOverride(
    scheduledTransactionId: string,
    overrideId: string,
    updateDto: UpdateScheduledTransactionOverrideDto,
    investmentProvenance?: OverrideInvestmentProvenance,
    amountCurrencyCode?: string,
    /**
     * Who writes it: an acting delegate's change to what posts marks it, the
     * owner's own change clears it, an internal write (undefined) or a write
     * that leaves what posts unchanged leaves it (INV-RULE-001).
     */
    actor: { writtenByDelegate?: boolean } = {},
  ): Promise<ScheduledTransactionOverride> {
    return withScopedDb(this.dataSource, async (m) => {
      // Post and skip lock the schedule before consuming its override.
      // Follow that order, then edit only the row still present under lock.
      await lockOverrideCategoryOwner(m, scheduledTransactionId);
      await m.getRepository(ScheduledTransaction).findOne({
        where: { id: scheduledTransactionId },
        select: { id: true },
        lock: { mode: "pessimistic_read" },
      });
      const override = await this.readOverride(
        m,
        scheduledTransactionId,
        overrideId,
        true,
      );

      const splitAmount =
        updateDto.isSplit && updateDto.splits && updateDto.splits.length > 0
          ? (updateDto.amount ?? override.amount)
          : undefined;
      if (splitAmount === null) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.updateSplitOverrideRequiresAmount",
            "Amount is required for split override",
          ),
        );
      }

      // Moving the occurrence's date is an in-place update, so the row (and its
      // split identities / FX provenance) survives (issue #1167 R10-F3).
      if (updateDto.overrideDate !== undefined)
        override.overrideDate = updateDto.overrideDate;
      if (updateDto.amount !== undefined) override.amount = updateDto.amount;
      if (updateDto.categoryId !== undefined)
        override.categoryId = updateDto.categoryId ?? null;
      if (updateDto.description !== undefined)
        override.description = updateDto.description;
      if (updateDto.isSplit !== undefined) override.isSplit = updateDto.isSplit;
      if (updateDto.splits !== undefined) {
        override.splits = this.buildOverrideSplits(
          await resolveOverrideLineBrokerages(
            m,
            scheduledTransactionId,
            updateDto.splits,
          ),
          investmentProvenance,
        );
      }
      if (updateDto.investmentQuantity !== undefined)
        override.investmentQuantity = updateDto.investmentQuantity;
      if (updateDto.investmentPrice !== undefined)
        override.investmentPrice = updateDto.investmentPrice;
      if (updateDto.investmentTotalAmount !== undefined)
        override.investmentTotalAmount = updateDto.investmentTotalAmount;
      if (updateDto.autoPost !== undefined)
        override.autoPost = updateDto.autoPost;
      const before =
        actor.writtenByDelegate !== undefined
          ? await readOverridePostingContent(m, overrideId)
          : null;
      if (before) override.writtenByDelegate = before.writtenByDelegate;
      const decimals = await this.assertOverrideAmountsPrecision(
        m,
        amountCurrencyCode,
        updateDto,
      );
      // Judged on the override as this update leaves it.
      await this.assertAutoPostAllowed(m, scheduledTransactionId, override);
      // Its category and split lines as the update leaves them, fitted to the
      // schedule's kind and each line's (INV-CATEGORY-001).
      await fitOverrideCategories(m, scheduledTransactionId, override);
      // An investment line a posting would refuse is refused now.
      if (updateDto.splits) {
        await assertOverrideSplitChargesPost(
          m,
          scheduledTransactionId,
          updateDto.splits,
        );
      }
      // The lines sum to the override amount at the schedule currency's
      // precision, judged before the write with the currency read above.
      if (splitAmount !== undefined && updateDto.splits) {
        this.validateOverrideSplits(updateDto.splits, splitAmount, decimals);
      }
      // The lines the saved override will post: an update that only switches
      // `isSplit` back on (false -> true or NULL) revives the stored ones, so
      // they are proved again, not just the ones this request sent.
      await lockOverrideLineAccounts(
        m,
        scheduledTransactionId,
        override.isSplit !== false ? override.splits : updateDto.splits,
      );
      // Only the lines this request sent are judged and given a pair: stored
      // lines keep the pair they were stated for, which is what lets a figure
      // stop applying once an account moves to another currency.
      if (updateDto.splits !== undefined) {
        override.splits = await stampOverrideReceivedAmounts(
          m,
          scheduledTransactionId,
          override.splits,
        );
      }
      const saved = await m
        .getRepository(ScheduledTransactionOverride)
        .save(override);
      // An acting delegate's change to what posts marks it, the owner's own
      // change clears it; an auto-post toggle, a date move or an unchanged
      // resend leaves it.
      if (
        before &&
        actor.writtenByDelegate !== undefined &&
        before.writtenByDelegate !== actor.writtenByDelegate &&
        (await readOverridePostingContent(m, overrideId))?.content !==
          before.content
      ) {
        await m.update(ScheduledTransactionOverride, overrideId, {
          writtenByDelegate: actor.writtenByDelegate,
        });
        saved.writtenByDelegate = actor.writtenByDelegate;
      }
      return saved;
    });
  }

  /**
   * Refuse an override that opts an estimated schedule's occurrence into
   * auto-posting while it follows the estimate, inside the write's
   * transaction: the schedule is read under a share lock there, so a
   * concurrent switch to estimating either lands first and is seen, or waits
   * for this write.
   */
  private async assertAutoPostAllowed(
    m: EntityManager,
    scheduledTransactionId: string,
    override: {
      autoPost?: boolean | null;
      amount?: number | string | null;
      isSplit?: boolean | null;
    },
  ): Promise<void> {
    if (override.autoPost !== true) return;
    const schedule = await m.getRepository(ScheduledTransaction).findOne({
      where: { id: scheduledTransactionId },
      select: { id: true, amountIsEstimated: true },
      lock: { mode: "pessimistic_read" },
    });
    assertOverrideAutoPostAllowed(schedule ?? {}, override);
  }

  /**
   * Refuse an override amount, or a split line of one, with more places than
   * the schedule's currency carries (INV-MONEY-001), inside the write's
   * transaction and before it, and return that currency's money precision.
   * No currency named, nothing is judged and the precision is the fiat four.
   */
  private async assertOverrideAmountsPrecision(
    m: EntityManager,
    currencyCode: string | undefined,
    dto: {
      amount?: number | null;
      splits?: { amount: number }[] | null;
    },
  ): Promise<number> {
    if (!currencyCode) return FIAT_MONEY_DECIMALS;
    const places = await loadCurrencyPlaces(m, [currencyCode]);
    const currency = precisionCurrencyFor(places, currencyCode);
    if (dto.amount !== undefined && dto.amount !== null) {
      assertAmountPrecision(dto.amount, currency, "amount");
    }
    for (const [index, split] of (dto.splits ?? []).entries()) {
      assertAmountPrecision(split.amount, currency, `splits[${index}].amount`);
    }
    return moneyDecimalsForCode(places, currencyCode);
  }

  async removeOverride(
    scheduledTransactionId: string,
    overrideId: string,
  ): Promise<void> {
    const override = await this.findOverride(
      scheduledTransactionId,
      overrideId,
    );
    await withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransactionOverride).remove(override),
    );
  }

  async removeAllOverrides(scheduledTransactionId: string): Promise<number> {
    const result = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransactionOverride).delete({
        scheduledTransactionId,
      }),
    );
    return result.affected || 0;
  }

  async hasOverrides(
    scheduledTransactionId: string,
  ): Promise<{ hasOverrides: boolean; count: number }> {
    const count = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransactionOverride).count({
        where: { scheduledTransactionId },
      }),
    );

    return { hasOverrides: count > 0, count };
  }

  private validateOverrideSplits(
    splits: {
      categoryId?: string | null;
      amount: number;
      memo?: string | null;
    }[],
    transactionAmount: number,
    decimals: number,
  ): void {
    validateSplitAmountSum(splits, transactionAmount, { decimals });
  }
}

import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { RetirementPlanProjectionsService } from "../retirement-plan-projections/retirement-plan-projections.service";
import { lockRetirementPlans } from "../common/db/locks";
import { todayYMD } from "../common/date-utils";
import { withScopedDb } from "../common/db/scoped-db";
import { moneyDecimalsFor, roundMoney } from "../common/round.util";
import {
  CreateRetirementPlanDto,
  RetirementPlanAccountDto,
  RetirementPlanKindDto,
  RetirementPlanLimitDto,
  UpdateRetirementPlanDto,
} from "./dto/retirement-plan.dto";
import { PutRetirementPlanYearDto } from "./dto/retirement-plan-year.dto";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanKind } from "./entities/retirement-plan-kind.entity";
import { RetirementPlanLimit } from "./entities/retirement-plan-limit.entity";
import { RetirementPlanYear } from "./entities/retirement-plan-year.entity";
import {
  assertNoOverlapWithOtherPlans,
  PlanAccountRange,
  resolveChangedPlanAccounts,
  resolvePlanAccounts,
  ResolvedPlanAccounts,
} from "./retirement-plan-accounts";
import {
  kindNameDuplicate,
  kindNotOfPlan,
  limitAmountInvalid,
  limitNameDuplicate,
  limitNotOfPlan,
  limitRequired,
  planNotFound,
  taxYearOutOfRange,
} from "./retirement-plan-errors";
import {
  DEFAULT_RETIREMENT_PLAN_LIMIT_NAME,
  RETIREMENT_PLAN_AMOUNT_MAX,
  RETIREMENT_PLAN_MAX_TAX_YEAR,
  RETIREMENT_PLAN_MIN_TAX_YEAR,
} from "./retirement-plan-limits";
import {
  assertCurrencyChangeAllowed,
  assertDeadlineOrder,
  assertIdsOfPlan,
  assertKindsValid,
  assertKnownCurrency,
  assertPlanNameFree,
  assertUniqueNames,
} from "./retirement-plan-validation";
import {
  loadRetirementPlanSummaries,
  loadRetirementPlanYears,
  type RetirementPlanYears,
} from "./retirement-plan-summaries";
import { RetirementPlanSummary } from "./retirement-plan-summary";
import { loadPlanViews, RetirementPlanView } from "./retirement-plan-view";
import { PlanDeadlineDefaults } from "./retirement-plan-window";
import {
  NamedRowWrite,
  replaceAccounts,
  replaceNamedRows,
  writeLimitFigures,
  writeYearDeadline,
} from "./retirement-plan-writes";

/**
 * Retirement plans (docs/specs/retirement-accounts.md). Every method takes the
 * owner's id first and reads only that owner's rows; the module writes the
 * six plan tables and never the ledger (RA-1). No undo entry is recorded, as
 * tax forms and payroll deduction rules record none (spec section 6.9).
 *
 * Every write opens with `lockRetirementPlans` (a transaction-scoped advisory
 * lock per owner, `docs/concurrency-and-idempotency.md` section 2 row 6, the
 * per-owner shape `lockTransactionRuleList` uses), then row-locks the plan it
 * edits (`FOR UPDATE`), and only then reads what it checks. The advisory lock
 * is what makes RA-2 hold: the overlap check reads every plan's stored ranges
 * for the named accounts, and a lock on one plan's row cannot stop a write to
 * another plan, or the insert of a new one, naming the same account. What a
 * write names (a new currency, then accounts, then the kinds' categories,
 * payees, forms and lines) is read `FOR KEY SHARE`, so a concurrent delete of
 * one waits for the commit rather than failing the write's foreign key. Every
 * refusal runs under those locks, before the first write
 * (`docs/financial-calculation-contract.md` section 7).
 */
@Injectable()
export class RetirementPlansService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly currency: ReportCurrencyService,
    private readonly projections: RetirementPlanProjectionsService,
  ) {}

  /** The owner's plans, by name, with their lists and stored years. */
  async findAll(userId: string): Promise<RetirementPlanView[]> {
    return withScopedDb(this.dataSource, (m) => loadPlanViews(m, userId));
  }

  /**
   * Every plan's summary for `taxYear`, or for the plan year `today` falls in
   * when it is absent, per plan. `today` is the Tax Summary's (`todayYMD`).
   */
  getSummaries(
    userId: string,
    taxYear?: number,
    today: string = todayYMD(),
  ): Promise<RetirementPlanSummary[]> {
    return loadRetirementPlanSummaries(
      this.dataSource,
      { currency: this.currency, projections: this.projections },
      userId,
      taxYear,
      today,
    );
  }

  /** Every plan with each year it has contributions in, newest first. */
  getYears(
    userId: string,
    today: string = todayYMD(),
  ): Promise<RetirementPlanYears[]> {
    return loadRetirementPlanYears(
      this.dataSource,
      { currency: this.currency, projections: this.projections },
      userId,
      today,
    );
  }

  async create(
    userId: string,
    dto: CreateRetirementPlanDto,
  ): Promise<RetirementPlanView> {
    return withScopedDb(this.dataSource, async (m) => {
      await lockRetirementPlans(m, userId);
      await assertPlanNameFree(m, userId, dto.name, null);
      await assertKnownCurrency(m, dto.currencyCode);
      const accounts = await resolvePlanAccounts(
        m,
        userId,
        toRanges(dto.accounts ?? []),
      );
      await assertNoOverlapWithOtherPlans(m, userId, null, accounts);
      const limits: RetirementPlanLimitDto[] = dto.limits ?? [
        { name: DEFAULT_RETIREMENT_PLAN_LIMIT_NAME, roomMode: "TOTAL" },
      ];
      const kinds = dto.kinds ?? [];
      assertLists(limits, kinds, new Set(), new Set());
      await assertKindsValid(m, userId, kinds, limits.length);

      const repo = m.getRepository(RetirementPlan);
      const plan = await repo.save(
        repo.create({
          userId,
          name: dto.name,
          holderName: dto.holderName ?? null,
          currencyCode: dto.currencyCode,
          deadlineMonth: dto.deadlineMonth ?? 12,
          deadlineDay: dto.deadlineDay ?? 31,
          deadlineYearOffset: dto.deadlineYearOffset ?? 0,
        }),
      );
      await this.writeLists(m, userId, plan.id, {
        limits,
        storedLimits: [],
        kinds,
        storedKinds: [],
        accounts,
      });
      return this.view(m, userId, plan.id);
    });
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateRetirementPlanDto,
  ): Promise<RetirementPlanView> {
    return withScopedDb(this.dataSource, async (m) => {
      await lockRetirementPlans(m, userId);
      const plan = await lockOwnPlan(m, userId, id);
      // `== null` throughout: the DTO refuses a null NOT NULL field, and the
      // service, the boundary for any other caller, reads one as not sent.
      if (dto.name != null && dto.name !== plan.name) {
        await assertPlanNameFree(m, userId, dto.name, id);
      }
      if (dto.currencyCode != null && dto.currencyCode !== plan.currencyCode) {
        await assertKnownCurrency(m, dto.currencyCode);
      }
      const defaults: PlanDeadlineDefaults = {
        deadlineMonth: dto.deadlineMonth ?? plan.deadlineMonth,
        deadlineDay: dto.deadlineDay ?? plan.deadlineDay,
        deadlineYearOffset: dto.deadlineYearOffset ?? planOffset(plan),
      };
      if (
        defaults.deadlineMonth !== plan.deadlineMonth ||
        defaults.deadlineDay !== plan.deadlineDay ||
        defaults.deadlineYearOffset !== planOffset(plan)
      ) {
        assertDeadlineOrder(defaults, await storedDeadlines(m, userId, id));
      }
      // Null when not sent or equal to the stored rows: nothing to resolve,
      // check or write (`resolveChangedPlanAccounts`).
      const accounts = await resolveChangedPlanAccounts(
        m,
        userId,
        id,
        dto.accounts == null ? null : toRanges(dto.accounts),
      );
      if (accounts) {
        await assertNoOverlapWithOtherPlans(m, userId, id, accounts);
      }
      const storedLimits = await storedRows(m, RetirementPlanLimit, userId, id);
      if (dto.currencyCode != null && dto.currencyCode !== plan.currencyCode) {
        // The limits the request deletes take their figures with them
        // (cascade), so only the stored limits that survive can block it.
        const kept = dto.limits
          ? new Set(dto.limits.map((limit) => limit.id))
          : null;
        await assertCurrencyChangeAllowed(
          m,
          userId,
          storedLimits
            .map((row) => row.id)
            .filter((limitId) => kept === null || kept.has(limitId)),
        );
      }
      const storedKinds = dto.kinds
        ? await storedRows(m, RetirementPlanKind, userId, id)
        : [];
      assertLists(
        dto.limits,
        dto.kinds ?? [],
        new Set(storedLimits.map((row) => row.id)),
        new Set(storedKinds.map((row) => row.id)),
      );
      if (dto.kinds) {
        const limitCount = (dto.limits ?? storedLimits).length;
        await assertKindsValid(m, userId, dto.kinds, limitCount, storedKinds);
      }

      const columns = changedPlanColumns(plan, dto, defaults);
      if (Object.keys(columns).length > 0) {
        await m.getRepository(RetirementPlan).update({ id, userId }, columns);
      }
      await this.writeLists(m, userId, id, {
        limits: dto.limits,
        storedLimits,
        kinds: dto.kinds,
        storedKinds,
        accounts,
      });
      return this.view(m, userId, id);
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      await lockRetirementPlans(m, userId);
      await lockOwnPlan(m, userId, id);
      // Accounts, limits, kinds, years and limit years cascade.
      await m.getRepository(RetirementPlan).delete({ id, userId });
    });
  }

  /**
   * One year's own deadline and its limit figures (spec section 6.7). A null
   * deadline deletes the year's `retirement_plan_years` row, so a row exists
   * exactly while the year stores a deadline of its own; the limit figures
   * live in `retirement_plan_limit_years` and do not need it. A null amount
   * deletes that limit's figure for the year; limits not named are untouched.
   */
  async putYear(
    userId: string,
    id: string,
    taxYear: number,
    dto: PutRetirementPlanYearDto,
  ): Promise<RetirementPlanView> {
    return withScopedDb(this.dataSource, async (m) => {
      if (
        taxYear < RETIREMENT_PLAN_MIN_TAX_YEAR ||
        taxYear > RETIREMENT_PLAN_MAX_TAX_YEAR
      ) {
        throw taxYearOutOfRange(
          RETIREMENT_PLAN_MIN_TAX_YEAR,
          RETIREMENT_PLAN_MAX_TAX_YEAR,
        );
      }
      await lockRetirementPlans(m, userId);
      const plan = await lockOwnPlan(m, userId, id);
      const decimals = moneyDecimalsFor(
        await assertKnownCurrency(m, plan.currencyCode),
      );
      const storedLimits = await storedRows(m, RetirementPlanLimit, userId, id);
      assertIdsOfPlan(
        dto.limits.map((row) => ({ id: row.limitId })),
        new Set(storedLimits.map((row) => row.id)),
        limitNotOfPlan,
      );
      const figures = dto.limits.map((row) => ({
        limitId: row.limitId,
        amount:
          row.amount === null ? null : checkedAmount(row.amount, decimals),
      }));
      if (dto.deadline !== undefined) {
        const deadlines = new Map(await storedDeadlines(m, userId, id));
        if (dto.deadline === null) deadlines.delete(taxYear);
        else deadlines.set(taxYear, dto.deadline);
        assertDeadlineOrder(
          {
            deadlineMonth: plan.deadlineMonth,
            deadlineDay: plan.deadlineDay,
            deadlineYearOffset: planOffset(plan),
          },
          deadlines,
          taxYear,
        );
        await writeYearDeadline(m, userId, id, taxYear, dto.deadline);
      }
      await writeLimitFigures(m, userId, taxYear, figures);
      return this.view(m, userId, id);
    });
  }

  /** Writes the lists a request sent; a list not sent is left as stored. */
  private async writeLists(
    m: EntityManager,
    userId: string,
    planId: string,
    lists: {
      limits: RetirementPlanLimitDto[] | undefined;
      storedLimits: RetirementPlanLimit[];
      kinds: RetirementPlanKindDto[] | undefined;
      storedKinds: RetirementPlanKind[];
      accounts: ResolvedPlanAccounts | null;
    },
  ): Promise<void> {
    const limitIds = lists.limits
      ? await replaceNamedRows(
          m,
          RetirementPlanLimit,
          userId,
          planId,
          lists.storedLimits,
          lists.limits.map(
            (limit, position): NamedRowWrite<RetirementPlanLimit> => ({
              id: limit.id,
              name: limit.name,
              columns: { position, roomMode: limit.roomMode },
            }),
          ),
        )
      : lists.storedLimits.map((limit) => limit.id);
    if (lists.kinds) {
      await replaceNamedRows(
        m,
        RetirementPlanKind,
        userId,
        planId,
        lists.storedKinds,
        lists.kinds.map(
          (kind, position): NamedRowWrite<RetirementPlanKind> => ({
            id: kind.id,
            name: kind.name,
            columns: kindColumns(kind, position, limitIds),
          }),
        ),
      );
    }
    if (lists.accounts) {
      await replaceAccounts(m, userId, planId, lists.accounts.rows);
    }
  }

  private async view(
    m: EntityManager,
    userId: string,
    id: string,
  ): Promise<RetirementPlanView> {
    const [view] = await loadPlanViews(m, userId, id);
    if (!view) throw planNotFound(id);
    return view;
  }
}

/**
 * The plan row, locked `FOR UPDATE` for the rest of the transaction; 404 when
 * it is missing or another user's (the owner is in the `where`, so this holds
 * at every `RLS_MODE`).
 */
async function lockOwnPlan(
  m: EntityManager,
  userId: string,
  id: string,
): Promise<RetirementPlan> {
  const plan = await m.getRepository(RetirementPlan).findOne({
    where: { id, userId },
    lock: { mode: "pessimistic_write" },
  });
  if (!plan) throw planNotFound(id);
  return plan;
}

/** The plan's limits or kinds, in position order. */
function storedRows<E extends RetirementPlanLimit | RetirementPlanKind>(
  m: EntityManager,
  entity: new () => E,
  userId: string,
  planId: string,
): Promise<E[]> {
  return m.getRepository(entity as typeof RetirementPlanLimit).find({
    where: { planId, userId },
    order: { position: "ASC", id: "ASC" },
  }) as Promise<E[]>;
}

/** Tax year -> the plan's stored deadline, for the years that have one. */
async function storedDeadlines(
  m: EntityManager,
  userId: string,
  planId: string,
): Promise<Map<number, string>> {
  const years = await m.getRepository(RetirementPlanYear).find({
    where: { planId, userId },
  });
  const map = new Map<number, string>();
  for (const year of years) {
    if (year.deadline !== null) map.set(year.taxYear, year.deadline);
  }
  return map;
}

/** The request's limit and kind lists: ids of this plan, names unique, a limit. */
function assertLists(
  limits: readonly RetirementPlanLimitDto[] | undefined,
  kinds: readonly RetirementPlanKindDto[],
  storedLimitIds: ReadonlySet<string>,
  storedKindIds: ReadonlySet<string>,
): void {
  // The DTO refuses an empty `limits` and a POST without one gets the
  // default; held here as well so no path stores a plan with no limit.
  if (limits != null && limits.length === 0) throw limitRequired();
  assertIdsOfPlan(limits ?? [], storedLimitIds, limitNotOfPlan);
  assertUniqueNames(limits ?? [], limitNameDuplicate);
  assertIdsOfPlan(kinds, storedKindIds, kindNotOfPlan);
  assertUniqueNames(kinds, kindNameDuplicate);
}

function toRanges(
  accounts: readonly RetirementPlanAccountDto[],
): PlanAccountRange[] {
  return accounts.map((row) => ({
    accountId: row.accountId,
    validFrom: row.validFrom ?? null,
    validTo: row.validTo ?? null,
  }));
}

function planOffset(plan: RetirementPlan): 0 | 1 {
  return plan.deadlineYearOffset === 1 ? 1 : 0;
}

/** The plan columns a PATCH changes, compared with the stored row. */
function changedPlanColumns(
  plan: RetirementPlan,
  dto: UpdateRetirementPlanDto,
  defaults: PlanDeadlineDefaults,
): Partial<RetirementPlan> {
  const next: Partial<RetirementPlan> = {
    name: dto.name ?? plan.name,
    holderName: dto.holderName === undefined ? plan.holderName : dto.holderName,
    currencyCode: dto.currencyCode ?? plan.currencyCode,
    deadlineMonth: defaults.deadlineMonth,
    deadlineDay: defaults.deadlineDay,
    deadlineYearOffset: defaults.deadlineYearOffset,
  };
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => plan[key as keyof RetirementPlan] !== value,
    ),
  ) as Partial<RetirementPlan>;
}

function kindColumns(
  kind: RetirementPlanKindDto,
  position: number,
  limitIds: readonly string[],
): Partial<RetirementPlanKind> {
  return {
    position,
    limitId: kind.limitIndex === null ? null : limitIds[kind.limitIndex],
    categoryId: kind.categoryId ?? null,
    payeeId: kind.payeeId ?? null,
    matchTransfersIn: kind.matchTransfersIn,
    taxTreatment: kind.taxTreatment ?? null,
    taxFormId: kind.taxFormId ?? null,
    taxFormLineId: kind.taxFormLineId ?? null,
    taxFormCopy: kind.taxFormCopy ?? null,
  };
}

/**
 * A figure at the plan currency's money precision. The DTO has checked the
 * type and the bounds; held again here because the service is also the
 * boundary for any caller that is not the controller.
 */
function checkedAmount(amount: number, decimals: number): number {
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > RETIREMENT_PLAN_AMOUNT_MAX
  ) {
    throw limitAmountInvalid(RETIREMENT_PLAN_AMOUNT_MAX);
  }
  return roundMoney(amount, decimals);
}

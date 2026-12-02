import { EntityManager, In, IsNull } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import {
  chargeRefusalFormatFor,
  fitInvestmentCategories,
} from "../securities/investment-charge-lines";
import {
  actionTakesChargeLines,
  ChargeLineInput,
  ChargePlan,
  isCashDistribution,
  resolveChargePlan,
  resolveIncomeCategoryId,
  StoredChargeLine,
  sumChargeLines,
} from "../securities/investment-charges.util";
import { ScheduledInvestmentCharge } from "./entities/scheduled-investment-charge.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";

/**
 * The reads and the writes of a scheduled investment trade's template charge
 * lines and income category (`docs/specs/investment-charges.md` section 2.4).
 * The rules are the investment transaction's own pure functions
 * (`resolveChargePlan`, `resolveIncomeCategoryId`), so a schedule and a manual
 * entry mean the same thing by the same request (INV-CHARGE-003); posting
 * hands the template's lines to `InvestmentTransactionsService.create`, the
 * writer a manual entry goes through.
 *
 * Only the schedule's own trade is read and written here. A scheduled split's
 * investment line has its own template lines, which carry the split's id
 * (`scheduled-split-investment-charges.ts`).
 */

/** A template charge line as a response carries it. */
export interface ScheduledInvestmentChargeView {
  id: string;
  kind: InvestmentChargeKind;
  amount: number;
  categoryId: string | null;
  category: { id: string; name: string } | null;
  memo: string | null;
  sortOrder: number;
}

/** The schedule-level template lines of these schedules, in line order. */
async function loadTemplateRows(
  manager: EntityManager,
  userId: string,
  scheduledTransactionIds: readonly string[],
): Promise<ScheduledInvestmentCharge[]> {
  if (scheduledTransactionIds.length === 0) return [];
  return manager.getRepository(ScheduledInvestmentCharge).find({
    where: {
      userId,
      scheduledTransactionId: In([...scheduledTransactionIds]),
      scheduledTransactionSplitId: IsNull(),
    },
    relations: { category: true },
    order: { sortOrder: "ASC", createdAt: "ASC", id: "ASC" },
  });
}

/**
 * The lines a schedule's trade states, as `resolveChargePlan` reads them, and
 * as posting hands them on. A schedule a previous release wrote can hold an
 * `investment_commission` and no line; `resolveChargePlan` reads that shape as
 * the legacy figure it is (spec 7.2), so it is not rewritten here.
 */
export async function loadScheduledChargeLines(
  manager: EntityManager,
  userId: string,
  scheduledTransactionId: string,
): Promise<StoredChargeLine[]> {
  const rows = await loadTemplateRows(manager, userId, [
    scheduledTransactionId,
  ]);
  return rows.map((line) => ({
    kind: line.kind,
    amount: Number(line.amount),
    categoryId: line.categoryId,
    memo: line.memo,
    needsReview: false,
    categoryName: line.category?.name ?? null,
  }));
}

/**
 * Stamp each investment schedule with its `investmentCharges` and its
 * `investmentIncomeCategory` name, so every path that returns a schedule
 * carries them. Not columns: the lines are their own table.
 */
export async function attachScheduledInvestmentCharges(
  manager: EntityManager,
  userId: string,
  rows: readonly ScheduledTransaction[],
): Promise<void> {
  const investments = rows.filter((row) => row.isInvestment);
  for (const row of rows) {
    if (!row.isInvestment) {
      row.investmentCharges = [];
      row.investmentIncomeCategory = null;
    }
  }
  if (investments.length === 0) return;

  const lines = await loadTemplateRows(
    manager,
    userId,
    investments.map((row) => row.id),
  );
  const byRow = new Map<string, ScheduledInvestmentChargeView[]>();
  for (const line of lines) {
    const list = byRow.get(line.scheduledTransactionId) ?? [];
    list.push({
      id: line.id,
      kind: line.kind,
      amount: Number(line.amount),
      categoryId: line.categoryId,
      category: line.category
        ? { id: line.category.id, name: line.category.name }
        : null,
      memo: line.memo,
      sortOrder: line.sortOrder,
    });
    byRow.set(line.scheduledTransactionId, list);
  }

  const incomeIds = [
    ...new Set(
      investments
        .map((row) => row.investmentIncomeCategoryId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const incomeCategories =
    incomeIds.length > 0
      ? await manager.getRepository(Category).find({
          where: { id: In(incomeIds), userId },
          select: ["id", "name"],
        })
      : [];
  const incomeById = new Map(
    incomeCategories.map((category) => [category.id, category]),
  );

  for (const row of investments) {
    row.investmentCharges = byRow.get(row.id) ?? [];
    const income = row.investmentIncomeCategoryId
      ? incomeById.get(row.investmentIncomeCategoryId)
      : undefined;
    row.investmentIncomeCategory = income
      ? { id: income.id, name: income.name }
      : null;
  }
}

/** What a schedule write stores of the trade's charges and income category. */
export interface ScheduledChargeResolution {
  readonly plan: ChargePlan;
  readonly incomeCategoryId: string | null;
}

/**
 * Whether a schedule request names a category for its trade's lines or its
 * income: the write takes the category owner's shared lock first, before any
 * row lock (spec 7.5).
 */
export function namesInvestmentCategory(request: {
  readonly investmentCharges?: readonly { categoryId?: string | null }[];
  readonly investmentIncomeCategoryId?: string | null;
}): boolean {
  return (
    Boolean(request.investmentIncomeCategoryId) ||
    (request.investmentCharges ?? []).some((line) => Boolean(line.categoryId))
  );
}

/**
 * The template lines, the `investment_commission` and the income category a
 * schedule write stores, or its refusal: the investment transaction's own
 * resolution (`resolveChargePlan`, `resolveIncomeCategoryId`), judged against
 * the action the schedule will have and the lines it holds now, so a schedule
 * refuses what a manual entry refuses (spec 7.2 and 7.3). Inside the write's
 * transaction, under the schedule's row lock, before its first write; the
 * categories a request names are the person's and of the type their holder
 * takes (INV-CHARGE-004).
 *
 * `scheduledTransactionId` is null for a schedule being created.
 */
export async function resolveScheduledInvestmentCharges(
  manager: EntityManager,
  userId: string,
  input: {
    readonly action: InvestmentAction;
    readonly scheduledTransactionId: string | null;
    readonly storedCommission: number | string | null | undefined;
    readonly storedIncomeCategoryId: string | null | undefined;
    readonly charges?: readonly ChargeLineInput[] | null;
    readonly commission?: number | string | null;
    readonly incomeCategoryId?: string | null;
  },
): Promise<ScheduledChargeResolution> {
  const storedLines = input.scheduledTransactionId
    ? await loadScheduledChargeLines(
        manager,
        userId,
        input.scheduledTransactionId,
      )
    : [];
  return resolveTemplateCharges(manager, userId, { ...input, storedLines });
}

/**
 * `resolveScheduledInvestmentCharges` against lines the caller already holds:
 * a schedule's own trade, or the investment line of a scheduled split
 * (`scheduled-split-investment-charges.ts`), whose template is the split it
 * continues.
 */
export async function resolveTemplateCharges(
  manager: EntityManager,
  userId: string,
  input: {
    readonly action: InvestmentAction;
    readonly storedLines: readonly StoredChargeLine[];
    readonly storedCommission: number | string | null | undefined;
    readonly storedIncomeCategoryId: string | null | undefined;
    readonly charges?: readonly ChargeLineInput[] | null;
    readonly commission?: number | string | null;
    readonly incomeCategoryId?: string | null;
  },
): Promise<ScheduledChargeResolution> {
  const storedLines = input.storedLines;
  const format = await chargeRefusalFormatFor(manager, userId);
  const resolved = resolveChargePlan(
    {
      action: input.action,
      storedLines,
      storedCommission: input.storedCommission,
      charges: input.charges,
      commission: input.commission,
    },
    format,
  );
  // A schedule of an action that takes no lines posts no commission
  // (`chargesToPost`), so it keeps none: the figure a schedule switched from
  // a trade carried is cleared with the price, as it always was. Lines it
  // still holds were refused above unless the request removes them.
  const plan: ChargePlan = actionTakesChargeLines(input.action)
    ? resolved
    : { commission: 0, lines: resolved.lines };
  const incomeCategoryId = resolveIncomeCategoryId({
    action: input.action,
    stored: input.storedIncomeCategoryId,
    requested: input.incomeCategoryId,
  });
  // Only the categories the request states: a stored one was fitted when it
  // was written, and a type change is refused while it is held. The request's
  // own are under the shared lock the caller took first.
  await fitInvestmentCategories(manager, userId, {
    charges: input.charges ?? [],
    incomeCategoryId:
      input.incomeCategoryId === undefined ? null : incomeCategoryId,
  });
  return { plan, incomeCategoryId };
}

/**
 * Write a schedule's template lines and its `investment_commission` together:
 * the one function that writes either, so the two cannot be written apart
 * (spec 2.4, by the rule of 2.3). The lines are replaced, in order, when the
 * plan states them; `investment_commission` is set to what the plan says.
 */
export async function writeScheduledInvestmentCharges(
  manager: EntityManager,
  userId: string,
  scheduledTransactionId: string,
  plan: ChargePlan,
): Promise<void> {
  if (plan.lines !== null) {
    const repo = manager.getRepository(ScheduledInvestmentCharge);
    await repo.delete({
      scheduledTransactionId,
      userId,
      scheduledTransactionSplitId: IsNull(),
    });
    if (plan.lines.length > 0) {
      await repo.insert(
        plan.lines.map((line, index) => ({
          userId,
          scheduledTransactionId,
          scheduledTransactionSplitId: null,
          kind: line.kind,
          amount: line.amount,
          categoryId: line.categoryId,
          memo: line.memo,
          sortOrder: index,
        })),
      );
    }
  }
  await manager.query(
    `UPDATE scheduled_transactions
        SET investment_commission = $3
      WHERE id = $1 AND user_id = $2
        AND investment_commission IS DISTINCT FROM $3::numeric`,
    [scheduledTransactionId, userId, plan.commission],
  );
}

/**
 * Insert a new scheduled split row's template lines. The row is new on every
 * save (its predecessor's lines went with it, by the cascade), so nothing is
 * replaced; its `investment_commission` was written with the row.
 */
export async function writeScheduledSplitCharges(
  manager: EntityManager,
  userId: string,
  scheduledTransactionId: string,
  scheduledTransactionSplitId: string,
  lines: readonly ChargeLineInput[],
): Promise<void> {
  if (lines.length === 0) return;
  await manager.getRepository(ScheduledInvestmentCharge).insert(
    lines.map((line, index) => ({
      userId,
      scheduledTransactionId,
      scheduledTransactionSplitId,
      kind: line.kind,
      amount: line.amount,
      categoryId: line.categoryId ?? null,
      memo: line.memo ?? null,
      sortOrder: index,
    })),
  );
}

/**
 * Remove a schedule's template lines and income category: the schedule stops
 * being an investment, or becomes a transfer.
 */
export async function clearScheduledInvestmentCharges(
  manager: EntityManager,
  userId: string,
  scheduledTransactionId: string,
): Promise<void> {
  await writeScheduledInvestmentCharges(
    manager,
    userId,
    scheduledTransactionId,
    { commission: 0, lines: [] },
  );
}

/**
 * The lines a posting of this schedule states, for
 * `InvestmentTransactionsService.create`: the template's lines, or, for a
 * schedule a previous release wrote with a trade's `investment_commission` and
 * no line, that commission as one FEE line (the legacy rule of spec 7.2, which
 * is what the create would make of it). `undefined` when the action takes no
 * lines, so the create is asked nothing about them.
 *
 * A cash distribution's commission with no line is not a charge: posting never
 * applied it (spec 11.5), so it states none.
 */
export function chargesToPost(
  action: InvestmentAction,
  storedLines: readonly StoredChargeLine[],
  storedCommission: number | string | null | undefined,
): ChargeLineInput[] | undefined {
  if (!actionTakesChargeLines(action)) return undefined;
  if (storedLines.length > 0) {
    return storedLines.map((line) => ({
      kind: line.kind,
      amount: line.amount,
      categoryId: line.categoryId,
      memo: line.memo,
    }));
  }
  const legacy = Number(storedCommission) || 0;
  if (legacy > 0 && !isCashDistribution(action)) {
    return [
      {
        kind: InvestmentChargeKind.FEE,
        amount: legacy,
        categoryId: null,
        memo: null,
      },
    ];
  }
  return [];
}

/** The charges a posting of these lines takes off, or adds to, its cash. */
export function chargesTotal(
  lines: readonly { readonly amount: number | string }[] | undefined,
): number {
  return lines ? sumChargeLines(lines) : 0;
}

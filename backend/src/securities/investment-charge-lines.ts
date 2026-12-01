import { EntityManager, In } from "typeorm";
import { fitCategories } from "../categories/category-fit";
import { Category } from "../categories/entities/category.entity";
import { numberFormatterFor } from "../common/number-locale.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import { InvestmentTransaction } from "./entities/investment-transaction.entity";
import { InvestmentTransactionCharge } from "./entities/investment-transaction-charge.entity";
import {
  ChargeLineInput,
  ChargePlan,
  ChargeRefusalFormat,
  investmentGrossAmount,
  StoredChargeLine,
} from "./investment-charges.util";

/**
 * The reads and the writes of an investment transaction's charge lines and
 * income category (`docs/specs/investment-charges.md`). The rules themselves
 * are the pure functions of `investment-charges.util.ts`.
 */

/** A category as a response names it. */
export interface InvestmentCategoryRef {
  id: string;
  name: string;
}

/** A charge line as a response carries it. */
export interface InvestmentChargeView {
  id: string;
  kind: InvestmentTransactionCharge["kind"];
  amount: number;
  categoryId: string | null;
  category: InvestmentCategoryRef | null;
  memo: string | null;
  sortOrder: number;
  needsReview: boolean;
}

/** The lines of these rows, in line order, with each line's category. */
async function loadChargeRows(
  manager: EntityManager,
  userId: string,
  investmentTransactionIds: readonly string[],
): Promise<InvestmentTransactionCharge[]> {
  if (investmentTransactionIds.length === 0) return [];
  return manager.getRepository(InvestmentTransactionCharge).find({
    where: {
      userId,
      investmentTransactionId: In([...investmentTransactionIds]),
    },
    relations: { category: true },
    order: { sortOrder: "ASC", createdAt: "ASC", id: "ASC" },
  });
}

function toView(line: InvestmentTransactionCharge): InvestmentChargeView {
  return {
    id: line.id,
    kind: line.kind,
    amount: Number(line.amount),
    categoryId: line.categoryId,
    category: line.category
      ? { id: line.category.id, name: line.category.name }
      : null,
    memo: line.memo,
    sortOrder: line.sortOrder,
    needsReview: line.needsReview,
  };
}

/** The stored lines of one row, as `resolveChargePlan` reads them. */
export async function loadStoredChargeLines(
  manager: EntityManager,
  userId: string,
  investmentTransactionId: string,
): Promise<StoredChargeLine[]> {
  const rows = await loadChargeRows(manager, userId, [investmentTransactionId]);
  return rows.map((line) => ({
    kind: line.kind,
    amount: Number(line.amount),
    categoryId: line.categoryId,
    memo: line.memo,
    needsReview: line.needsReview,
    categoryName: line.category?.name ?? null,
  }));
}

/**
 * Stamp each row with its `charges`, its `incomeCategory` and its
 * `grossAmount`, so every path that returns an investment transaction carries
 * them and no client re-derives the gross (spec 7.1). Not columns of the row:
 * the lines are their own table, and the gross is `total_amount + commission`
 * for a cash distribution and `null` for every other action.
 */
export async function attachInvestmentCharges(
  manager: EntityManager,
  userId: string,
  rows: readonly InvestmentTransaction[],
): Promise<void> {
  if (rows.length === 0) return;
  const lines = await loadChargeRows(
    manager,
    userId,
    rows.map((row) => row.id),
  );
  const byRow = new Map<string, InvestmentChargeView[]>();
  for (const line of lines) {
    const list = byRow.get(line.investmentTransactionId) ?? [];
    list.push(toView(line));
    byRow.set(line.investmentTransactionId, list);
  }

  const incomeIds = [
    ...new Set(
      rows
        .map((row) => row.incomeCategoryId)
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

  for (const row of rows) {
    row.charges = byRow.get(row.id) ?? [];
    const income = row.incomeCategoryId
      ? incomeById.get(row.incomeCategoryId)
      : undefined;
    row.incomeCategory = income ? { id: income.id, name: income.name } : null;
    row.grossAmount = investmentGrossAmount(row);
  }
}

/**
 * Refuse a category the person does not own (404) or one of the wrong type
 * (400, naming it): a line takes an Expense category and a distribution an
 * Income one (INV-CHARGE-004). Inside the write's transaction, before its
 * first write, and under the category owner's shared lock, which
 * `fitCategories` takes when any category is named: after the holdings
 * advisory lock and before any row lock (spec 7.5).
 */
export async function fitInvestmentCategories(
  manager: EntityManager,
  userId: string,
  input: {
    readonly charges?: readonly Pick<ChargeLineInput, "categoryId">[] | null;
    readonly incomeCategoryId?: string | null;
  },
): Promise<void> {
  await fitCategories(manager, userId, [
    ...(input.charges ?? []).map((line) => ({
      categoryId: line.categoryId,
      holder: "investmentCharge" as const,
    })),
    { categoryId: input.incomeCategoryId, holder: "investmentIncome" as const },
  ]);
}

/**
 * Write a row's charge lines and its `commission` together. The one function
 * that writes either (INV-CHARGE-001): the lines are replaced, in order, when
 * the plan states them, and `commission` is set to what the plan says, so the
 * two cannot be written apart. The deferred constraint trigger
 * `investment_commission_is_charge_sum` checks the same equality at commit.
 */
export async function writeInvestmentCharges(
  manager: EntityManager,
  userId: string,
  investmentTransactionId: string,
  plan: ChargePlan,
): Promise<void> {
  if (plan.lines !== null) {
    const repo = manager.getRepository(InvestmentTransactionCharge);
    await repo.delete({ investmentTransactionId, userId });
    if (plan.lines.length > 0) {
      await repo.insert(
        plan.lines.map((line, index) => ({
          userId,
          investmentTransactionId,
          kind: line.kind,
          amount: line.amount,
          categoryId: line.categoryId,
          memo: line.memo,
          sortOrder: index,
          needsReview: line.needsReview,
        })),
      );
    }
  }
  await manager.query(
    `UPDATE investment_transactions
        SET commission = $3
      WHERE id = $1 AND user_id = $2
        AND commission IS DISTINCT FROM $3::numeric`,
    [investmentTransactionId, userId, plan.commission],
  );
}

/** The fewest decimals, from two to four, that show `amount` exactly. */
function chargeAmountDecimals(amount: number): number {
  for (const decimals of [2, 3]) {
    if (Number(amount.toFixed(decimals)) === amount) return decimals;
  }
  return 4;
}

/**
 * How a refusal that names a row's lines spells an amount: by the caller's own
 * number format (spec 7.2), read from their preferences.
 */
export async function chargeRefusalFormatFor(
  manager: EntityManager,
  userId: string,
): Promise<ChargeRefusalFormat> {
  const prefs = await manager.getRepository(UserPreference).findOne({
    where: { userId },
    select: ["userId", "numberFormat", "language"],
  });
  const n = numberFormatterFor(prefs?.numberFormat, prefs?.language);
  return {
    formatAmount: (amount) =>
      n.formatNumber(amount, chargeAmountDecimals(amount)),
  };
}

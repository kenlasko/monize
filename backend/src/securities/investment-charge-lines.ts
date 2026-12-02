import { EntityManager, In } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { fitCategories } from "../categories/category-fit";
import { Category } from "../categories/entities/category.entity";
import { numberFormatterFor } from "../common/number-locale.util";
import { UserPreference } from "../users/entities/user-preference.entity";
import { InvestmentTransaction } from "./entities/investment-transaction.entity";
import { InvestmentTransactionCharge } from "./entities/investment-transaction-charge.entity";
import {
  actionTakesChargeLines,
  actionTakesIncomeCategory,
  ChargeLineInput,
  ChargeLineWrite,
  ChargePlan,
  ChargeRefusalFormat,
  INVESTMENT_CHARGE_MEMO_MAX_LENGTH,
  investmentGrossAmount,
  isCashDistribution,
  resolveChargePlan,
  StoredChargeLine,
  sumChargeLines,
} from "./investment-charges.util";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import { INVESTMENT_CATEGORY_TYPE_BY_HOLDER } from "../categories/category-fit";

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

/**
 * How many charge lines and distributions of the owner hold `categoryId`: what
 * a category delete moves or clears beside its ledger rows, and what a
 * reassign target must fit (`docs/specs/investment-charges.md` section 8).
 */
export async function investmentCategoryHolders(
  manager: EntityManager,
  userId: string,
  categoryId: string,
): Promise<{ charges: number; income: number }> {
  // includes VOID rows: a category reference a delete moves or clears,
  // whatever the row's status.
  const [row] = await manager.query(
    `SELECT
       (SELECT count(*)::int FROM investment_transaction_charges
         WHERE user_id = $1 AND category_id = $2) AS charges,
       (SELECT count(*)::int FROM investment_transactions
         WHERE user_id = $1 AND income_category_id = $2) AS income`,
    [userId, categoryId],
  );
  return {
    charges: Number(row?.charges ?? 0),
    income: Number(row?.income ?? 0),
  };
}

/**
 * Move the investment categories that hold `from` to `to` (null clears them):
 * a category delete or reassign with a target, and the undo and redo of one
 * (`docs/specs/investment-charges.md` section 8). Only a category reference
 * changes; no amount, no `commission` and no balance moves. Without `ids`
 * every line or distribution of the owner holding `from` moves; with them,
 * only those still holding `from` (a compare-and-set per row, as the undo of
 * a category delete moves its other rows). Answers the ids that moved.
 * The caller has fitted `to` to each holder: a charge line takes an expense
 * category, a distribution an income one (the database's category type
 * triggers refuse anything else too).
 */
export async function moveInvestmentCategories(
  manager: EntityManager,
  userId: string,
  from: string | null,
  to: string | null,
  ids?: { charges: readonly string[]; income: readonly string[] },
): Promise<{ charges: string[]; income: string[] }> {
  const move = async (
    table: "investment_transaction_charges" | "investment_transactions",
    column: "category_id" | "income_category_id",
    only: readonly string[] | undefined,
  ): Promise<string[]> => {
    if (only !== undefined && only.length === 0) return [];
    const params: unknown[] = [to, userId, from];
    if (only !== undefined) params.push([...only]);
    // `table` and `column` are the literals above, never request values.
    const result = await manager.query(
      `UPDATE ${table} SET ${column} = $1
        WHERE user_id = $2 AND ${column} IS NOT DISTINCT FROM $3::uuid
          ${only !== undefined ? "AND id = ANY($4::uuid[])" : ""}
        RETURNING id`,
      params,
    );
    return returnedRows<{ id: string }>(result).map((row) => row.id);
  };
  return {
    charges: await move(
      "investment_transaction_charges",
      "category_id",
      ids?.charges,
    ),
    income: await move(
      "investment_transactions",
      "income_category_id",
      ids?.income,
    ),
  };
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

/** The ids among `categoryIds` that are still the person's own and of `type`. */
async function categoriesStillOfType(
  manager: EntityManager,
  userId: string,
  categoryIds: readonly (string | null | undefined)[],
  type: string,
): Promise<Set<string>> {
  const ids = [
    ...new Set(categoryIds.filter((id): id is string => Boolean(id))),
  ];
  if (ids.length === 0) return new Set();
  const found = await manager.getRepository(Category).find({
    where: { id: In(ids), userId },
    select: ["id", "categoryType"],
  });
  return new Set(
    found
      .filter((category) => category.categoryType === type)
      .map((category) => category.id),
  );
}

/**
 * The income category a snapshot's row goes back with: the one it held, when
 * its action still takes one and the category is still the person's Income
 * category; otherwise none. An undo restores what the row was, and never
 * fails for a category deleted or re-typed since (spec 7.4, "restored
 * verbatim", as far as the references still stand).
 */
export async function restorableIncomeCategoryId(
  manager: EntityManager,
  userId: string,
  snapshot: { action: string; incomeCategoryId?: string | null },
): Promise<string | null> {
  const id = snapshot.incomeCategoryId ?? null;
  if (!id || !actionTakesIncomeCategory(snapshot.action)) return null;
  const kept = await categoriesStillOfType(
    manager,
    userId,
    [id],
    INVESTMENT_CATEGORY_TYPE_BY_HOLDER.investmentIncome,
  );
  return kept.has(id) ? id : null;
}

/**
 * Write a re-inserted row's lines back from its snapshot (an undo of a delete,
 * a redo of a create), with the `commission` they sum to (INV-CHARGE-001).
 *
 * A snapshot taken since charge lines exist carries them and they go back as
 * they were, review marker included; a line whose category has been deleted or
 * is no longer an Expense category goes back uncategorized. A snapshot older
 * than that carries only `commission`, which becomes one FEE line by the rule
 * every legacy writer follows (spec 7.2), marked for review on a cash
 * distribution as the migration marks it (spec 11.3). A row of an action that
 * takes no lines keeps the commission its snapshot states and owns none, and
 * so does a row whose commission is negative.
 */
export async function restoreInvestmentCharges(
  manager: EntityManager,
  userId: string,
  snapshot: {
    id: string;
    action: string;
    commission?: number | string | null;
    charges?: readonly {
      kind?: string;
      amount?: number | string | null;
      categoryId?: string | null;
      memo?: string | null;
      needsReview?: boolean;
    }[];
  },
): Promise<void> {
  if (!actionTakesChargeLines(snapshot.action)) return;
  // A negative commission is a rebate an import recorded: no line states it,
  // so a snapshot of such a row carries no lines and the figure goes back as
  // it was.
  const keepsLegacyRebate =
    Array.isArray(snapshot.charges) &&
    snapshot.charges.length === 0 &&
    Number(snapshot.commission) < 0;
  if (!Array.isArray(snapshot.charges) || keepsLegacyRebate) {
    const plan = resolveChargePlan({
      action: snapshot.action,
      storedLines: [],
      storedCommission: 0,
      commission: snapshot.commission,
    });
    // A distribution snapshotted before charge lines stored a commission its
    // total never had taken off. Its line goes back marked for review, as the
    // migration marked the same row's twins (spec 11.3): its gross now reads
    // as the deposit plus the charge, and the person is told so.
    const needsReview =
      !Array.isArray(snapshot.charges) && isCashDistribution(snapshot.action);
    await writeInvestmentCharges(manager, userId, snapshot.id, {
      commission: plan.commission,
      lines: (plan.lines ?? []).map((line) => ({ ...line, needsReview })),
    });
    return;
  }
  const kept = await categoriesStillOfType(
    manager,
    userId,
    snapshot.charges.map((line) => line.categoryId),
    INVESTMENT_CATEGORY_TYPE_BY_HOLDER.investmentCharge,
  );
  const lines: ChargeLineWrite[] = snapshot.charges.map((line) => ({
    kind:
      line.kind === InvestmentChargeKind.TAX
        ? InvestmentChargeKind.TAX
        : InvestmentChargeKind.FEE,
    amount: Number(line.amount) || 0,
    categoryId:
      line.categoryId && kept.has(line.categoryId) ? line.categoryId : null,
    memo: line.memo ?? null,
    needsReview: line.needsReview === true,
  }));
  await writeInvestmentCharges(manager, userId, snapshot.id, {
    commission: sumChargeLines(lines),
    lines,
  });
}

/**
 * Give each row a writer has just inserted with a `commission` and no lines
 * its one FEE line: the legacy rule of spec 7.2 ("commission only, no line"),
 * for the writers that state a single figure and insert their rows in bulk
 * (the file importers). Rows of an action that takes no lines, and rows with
 * no commission, get none. The row's `commission` is already the line's
 * amount, so the two agree at commit (INV-CHARGE-001).
 */
export async function writeLegacyCommissionLines(
  manager: EntityManager,
  userId: string,
  rows: readonly {
    readonly id: string;
    readonly action: string;
    readonly commission?: number | string | null;
  }[],
): Promise<void> {
  await writeImportedChargeLines(manager, userId, rows);
}

/** A charge line a file states for a row, with its category already fitted. */
export interface ImportedChargeLine {
  readonly kind: InvestmentChargeKind;
  /** Non-negative, in the security's currency, at money precision. */
  readonly amount: number;
  /** An Expense category the caller has already checked (INV-CHARGE-004). */
  readonly categoryId: string | null;
  readonly memo: string | null;
}

/**
 * The lines of rows a file importer has just inserted, in one bulk insert
 * (spec 7.4). A row that states `charges` gets exactly those lines, in order;
 * their sum is its `commission`, which the caller computed from the same lines
 * (INV-CHARGE-001). A row that states none gets the legacy rule of spec 7.2:
 * one uncategorized FEE line of its `commission`, none when that is zero or a
 * negative rebate (spec 11.2). A row of an action that takes no lines gets
 * none either way.
 */
export async function writeImportedChargeLines(
  manager: EntityManager,
  userId: string,
  rows: readonly {
    readonly id: string;
    readonly action: string;
    readonly commission?: number | string | null;
    readonly charges?: readonly ImportedChargeLine[];
  }[],
): Promise<void> {
  const lines = rows
    .filter((row) => actionTakesChargeLines(row.action))
    .flatMap((row) => {
      const stated: readonly ImportedChargeLine[] =
        row.charges ??
        (Number(row.commission) > 0
          ? [
              {
                kind: InvestmentChargeKind.FEE,
                amount: Number(row.commission),
                categoryId: null,
                memo: null,
              },
            ]
          : []);
      return stated.map((line, index) => ({
        userId,
        investmentTransactionId: row.id,
        kind: line.kind,
        amount: line.amount,
        categoryId: line.categoryId,
        memo: trimmedMemo(line.memo),
        sortOrder: index,
        needsReview: false,
      }));
    });
  if (lines.length === 0) return;
  await manager.getRepository(InvestmentTransactionCharge).insert(lines);
}

/** A memo as a line stores it: trimmed, at most its column's length, or none. */
function trimmedMemo(memo: string | null): string | null {
  const text = typeof memo === "string" ? memo.trim() : "";
  return text.length > 0
    ? text.slice(0, INVESTMENT_CHARGE_MEMO_MAX_LENGTH)
    : null;
}

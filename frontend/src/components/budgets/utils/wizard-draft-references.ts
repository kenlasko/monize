import type { Account } from '@/types/account';
import type { ApplyBudgetCategoryData, GenerateBudgetResponse } from '@/types/budget';
import {
  categoryTypeOf,
  categoryTypeOrUndefined,
  isIncomeCategory,
  isTransferCategory,
  type CategoryTypeSource,
} from '@/lib/category-type';
import type { Category } from '@/types/category';
import type { WizardState } from '../BudgetWizard';

/** `deleted` covers an account whose owner no longer shares it: it reads the same. */
export type MissingReason = 'deleted' | 'closed';
/** `retyped`: it changed between Income, Expense and Transfer since, which its line and figures follow. */
export type CategoryMissingReason = 'deleted' | 'retyped';

/** What a resumed draft names that a budget can no longer use. */
export interface MissingReferences {
  categories: ReadonlyMap<string, CategoryMissingReason>;
  accounts: ReadonlyMap<string, MissingReason>;
}

export const NOTHING_MISSING: MissingReferences = {
  categories: new Map(),
  accounts: new Map(),
};

export type StaleLineKind = 'category' | 'transfer' | 'transferIn' | 'excludedAccount';

/** A choice in the draft that the person has to let go of. */
export type StaleLine = StaleLineFields &
  (
    | { kind: 'category'; reason: CategoryMissingReason }
    | { kind: Exclude<StaleLineKind, 'category'>; reason: MissingReason }
  );

interface StaleLineFields {
  /** The category's id, or the account's. */
  id: string;
  /** `null` when the draft never held the name. */
  name: string | null;
  /** `null` for an excluded account, which has no amount. */
  amount: number | null;
  isIncome: boolean;
}

type LineMap = ReadonlyMap<string, ApplyBudgetCategoryData>;

/** Compares every category and account a draft names with the current ones. */
export function missingReferences(
  state: WizardState,
  categories: readonly Pick<Category, 'id' | 'categoryType'>[],
  accounts: readonly (Pick<Account, 'id' | 'isClosed'> & Partial<Pick<Account, 'closedDate'>>)[],
): MissingReferences {
  const analysis = state.analysisResult;
  const categoriesById = new Map(categories.map((c) => [c.id, c]));
  const categoryRows = [...(analysis?.categories ?? []), ...(analysis?.rollups ?? [])];
  const accountsById = new Map(accounts.map((a) => [a.id, a]));

  const namedCategories = [
    ...categoryRows.map((c) => c.categoryId),
    ...state.selectedCategories.keys(),
  ];
  const namedAccounts = [
    ...(analysis?.transfers ?? []).map((a) => a.accountId),
    ...(analysis?.incomeTransfers ?? []).map((a) => a.accountId),
    ...state.selectedTransfers.keys(),
    ...state.selectedIncomeTransfers.keys(),
    ...state.excludedAccountIds,
  ];
  const missingCategories = new Map<string, CategoryMissingReason>();
  for (const id of namedCategories) {
    const category = categoriesById.get(id);
    const row = categoryRows.find((c) => c.categoryId === id) ?? state.selectedCategories.get(id);
    if (!category) missingCategories.set(id, 'deleted');
    else if (row && isRetyped(row, category)) missingCategories.set(id, 'retyped');
  }
  const missingAccounts = new Map<string, MissingReason>();
  for (const id of namedAccounts) {
    const account = accountsById.get(id);
    if (!account) missingAccounts.set(id, 'deleted');
    else if (account.isClosed && !wasClosedBefore(account.closedDate, state.analyzedOn)) missingAccounts.set(id, 'closed');
  }
  return {
    categories: missingCategories,
    accounts: missingAccounts,
  };
}

/**
 * The analysis offers an account closed before it, and a budget may name one.
 * A shared account does not say when it was closed, so it is not called stale.
 */
function wasClosedBefore(closedDate?: string | null, analyzedOn?: string | null): boolean {
  if (closedDate === undefined) return true;
  return !!closedDate && !!analyzedOn && closedDate.slice(0, 10) < analyzedOn;
}

/** Whether a drafted row was made while the category had another type. */
function isRetyped(
  drafted: { categoryType?: CategoryTypeSource['categoryType']; isIncome?: boolean },
  category: CategoryTypeSource,
): boolean {
  const then = categoryTypeOrUndefined(drafted);
  if (then) return then !== categoryTypeOf(category);
  // Without its type, only the direction can be compared; a transfer has either.
  return !isTransferCategory(category) && (drafted.isIncome ?? false) !== isIncomeCategory(category);
}

/**
 * What a resumed draft can still name after a new analysis replaced its lines:
 * the excluded accounts, which stay chosen, and only `deleted` matters for one.
 */
export function stillMissingAfterAnalysis({ accounts }: MissingReferences): MissingReferences {
  return {
    categories: new Map(),
    accounts: new Map([...accounts].filter(([, reason]) => reason === 'deleted')),
  };
}

function accountName(analysis: GenerateBudgetResponse | null, id: string): string | null {
  const rows = [...(analysis?.transfers ?? []), ...(analysis?.incomeTransfers ?? [])];
  return rows.find((a) => a.accountId === id)?.accountName ?? null;
}

/** The choices that name something missing, in the order the review lists them. */
export function staleLines(state: WizardState, missing: MissingReferences): StaleLine[] {
  const analysis = state.analysisResult;
  const categoryRows = [...(analysis?.categories ?? []), ...(analysis?.rollups ?? [])];
  const categories = [...state.selectedCategories]
    .flatMap(([id, line]): StaleLine[] => {
      const reason = missing.categories.get(id);
      if (!reason) return [];
      const name = categoryRows.find((c) => c.categoryId === id)?.categoryName ?? null;
      return [{ kind: 'category', id, name, amount: line.amount, isIncome: line.isIncome ?? false, reason }];
    });
  const transfers = (kind: 'transfer' | 'transferIn', lines: LineMap): StaleLine[] =>
    [...lines].flatMap(([id, line]) => {
      const reason = missing.accounts.get(id);
      if (!reason) return [];
      return [
        { kind, id, name: accountName(analysis, id), amount: line.amount, isIncome: kind === 'transferIn', reason },
      ];
    });
  // A closed account can still be excluded: its past rows are what is left out.
  const excluded = state.excludedAccountIds
    .filter((id) => missing.accounts.get(id) === 'deleted')
    .map((id): StaleLine => ({
      kind: 'excludedAccount',
      id,
      name: accountName(analysis, id),
      amount: null,
      isIncome: false,
      reason: 'deleted',
    }));
  return [
    ...categories,
    ...transfers('transferIn', state.selectedIncomeTransfers),
    ...transfers('transfer', state.selectedTransfers),
    ...excluded,
  ];
}

const without = (lines: LineMap, id: string): Map<string, ApplyBudgetCategoryData> =>
  new Map([...lines].filter(([key]) => key !== id));

/** The draft without one stale choice. */
export function removeStaleLine(state: WizardState, line: StaleLine): WizardState {
  switch (line.kind) {
    case 'category':
      return {
        ...state,
        selectedCategories: without(state.selectedCategories, line.id),
        foldedCategoryIds: new Set([...(state.foldedCategoryIds ?? [])].filter((id) => id !== line.id)),
      };
    case 'transfer':
      return { ...state, selectedTransfers: without(state.selectedTransfers, line.id) };
    case 'transferIn':
      return { ...state, selectedIncomeTransfers: without(state.selectedIncomeTransfers, line.id) };
    case 'excludedAccount':
      return {
        ...state,
        excludedAccountIds: state.excludedAccountIds.filter((id) => id !== line.id),
      };
  }
}

/**
 * Leaves out of the wizard's tables the rows that name something missing and
 * that nobody chose, so they cannot be ticked. A chosen one stays until it is
 * removed: `staleLines` names it.
 */
export function dropUnchosenMissingRows(
  state: WizardState,
  missing: MissingReferences,
): WizardState {
  const analysis = state.analysisResult;
  if (!analysis) return state;
  const keepCategory = ({ categoryId }: { categoryId: string }) =>
    !missing.categories.has(categoryId) || state.selectedCategories.has(categoryId);
  const keepAccount =
    (chosen: LineMap) =>
    ({ accountId }: { accountId: string }) =>
      !missing.accounts.has(accountId) || chosen.has(accountId);
  return {
    ...state,
    analysisResult: {
      ...analysis,
      categories: analysis.categories.filter(keepCategory),
      ...(analysis.rollups ? { rollups: analysis.rollups.filter(keepCategory) } : {}),
      transfers: analysis.transfers.filter(keepAccount(state.selectedTransfers)),
      incomeTransfers: (analysis.incomeTransfers ?? []).filter(
        keepAccount(state.selectedIncomeTransfers),
      ),
    },
  };
}

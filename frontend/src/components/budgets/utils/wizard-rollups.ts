import type {
  ApplyBudgetCategoryData,
  CategoryAnalysis,
  CategoryRollupAnalysis,
  GenerateBudgetResponse,
} from '@/types/budget';

/**
 * The wizard's category rows when some parents include their subcategories
 * (docs/specs/budget-subcategory-rollup.md section 7): a folded parent is one
 * row, its roll-up, and every category below it leaves the list.
 */
export type WizardCategoryRow = CategoryAnalysis & {
  /** This row is a parent's roll-up: its line includes the subcategories. */
  includesSubcategories?: true;
};

type Analysis = Pick<GenerateBudgetResponse, 'categories' | 'rollups'>;

/** Each category's parent, from the analysed rows and the roll-ups. */
function parentMap(analysis: Analysis): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  for (const row of [...analysis.categories, ...(analysis.rollups ?? [])]) {
    parents.set(row.categoryId, row.parentId ?? null);
  }
  return parents;
}

/** Whether `ancestorId` is a proper ancestor of `id`. */
function isUnder(id: string, ancestorId: string, parents: ReadonlyMap<string, string | null>): boolean {
  const seen = new Set<string>([id]);
  let current = parents.get(id) ?? null;
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

/** The roll-ups by parent id. */
export function rollupsByParent(analysis: Analysis | null): Map<string, CategoryRollupAnalysis> {
  return new Map((analysis?.rollups ?? []).map((r) => [r.categoryId, r]));
}

/** The folds that hold: a fold inside another folded parent is covered by it. */
function effectiveFolds(analysis: Analysis, folded: ReadonlySet<string>): CategoryRollupAnalysis[] {
  const rollups = rollupsByParent(analysis);
  const parents = parentMap(analysis);
  const active = [...folded].filter((id) => rollups.has(id));
  return active
    .filter((id) => !active.some((other) => other !== id && isUnder(id, other, parents)))
    .map((id) => rollups.get(id) as CategoryRollupAnalysis);
}

/** The rows the categories step lists, and every later step names lines by. */
export function wizardCategoryRows(
  analysis: Analysis | null,
  folded: ReadonlySet<string> = new Set(),
): WizardCategoryRow[] {
  if (!analysis) return [];
  const folds = effectiveFolds(analysis, folded);
  if (folds.length === 0) return analysis.categories;
  const parents = parentMap(analysis);
  const covered = (id: string) =>
    folds.some((fold) => fold.categoryId === id || isUnder(id, fold.categoryId, parents));
  return [
    ...analysis.categories.filter((c) => !covered(c.categoryId)),
    ...folds.map((fold) => ({ ...fold, includesSubcategories: true as const })),
  ];
}

/**
 * Folds `parentId`'s subcategories into one line on it: the parent's roll-up
 * is selected with `includeSubcategories`, keeping what its own selection
 * held (group, bucket, rollover), and every selected line below it is dropped.
 */
export function foldCategory(
  analysis: Analysis,
  folded: ReadonlySet<string>,
  selected: ReadonlyMap<string, ApplyBudgetCategoryData>,
  parentId: string,
  lineFor: (row: CategoryAnalysis) => ApplyBudgetCategoryData,
): { foldedCategoryIds: Set<string>; selectedCategories: Map<string, ApplyBudgetCategoryData> } {
  const rollup = rollupsByParent(analysis).get(parentId);
  if (!rollup) return { foldedCategoryIds: new Set(folded), selectedCategories: new Map(selected) };
  const parents = parentMap(analysis);
  const inside = (id: string) => id === parentId || isUnder(id, parentId, parents);
  const selectedCategories = new Map(
    [...selected].filter(([id]) => !inside(id)),
  );
  selectedCategories.set(parentId, {
    ...lineFor(rollup),
    ...selected.get(parentId),
    categoryId: parentId,
    amount: rollup.suggested,
    isIncome: rollup.isIncome,
    includeSubcategories: true,
  });
  return {
    foldedCategoryIds: new Set([...folded].filter((id) => !inside(id)).concat(parentId)),
    selectedCategories,
  };
}

/**
 * Undoes `foldCategory`: the roll-up line goes, and the rows it covered come
 * back selected as a fresh analysis would select them (`lineFor`, which
 * returns `null` for a row it would leave out).
 */
export function unfoldCategory(
  analysis: Analysis,
  folded: ReadonlySet<string>,
  selected: ReadonlyMap<string, ApplyBudgetCategoryData>,
  parentId: string,
  lineFor: (row: CategoryAnalysis) => ApplyBudgetCategoryData | null,
): { foldedCategoryIds: Set<string>; selectedCategories: Map<string, ApplyBudgetCategoryData> } {
  const foldedCategoryIds = new Set([...folded].filter((id) => id !== parentId));
  const selectedCategories = new Map(selected);
  selectedCategories.delete(parentId);
  const before = new Set(wizardCategoryRows(analysis, folded).map((r) => r.categoryId));
  for (const row of wizardCategoryRows(analysis, foldedCategoryIds)) {
    if (before.has(row.categoryId) && row.categoryId !== parentId) continue;
    const line = lineFor(row);
    if (line) selectedCategories.set(row.categoryId, line);
  }
  return { foldedCategoryIds, selectedCategories };
}

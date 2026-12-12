import { isExpenseCategory, isTransferCategory } from '@/lib/category-type';
import type { Category } from '@/types/category';

/**
 * Words that mark a category as likely tax deductible. Moved here from the
 * backend's tax report (docs/future-plans/category-tax-groups.md section 197),
 * which no longer guesses: the user ticks the categories to include.
 */
export const TAX_DEDUCTIBLE_KEYWORDS = [
  'medical',
  'health',
  'dental',
  'vision',
  'prescription',
  'pharmacy',
  'donation',
  'charity',
  'charitable',
  'education',
  'tuition',
  'school',
  'course',
  'training',
  'childcare',
  'daycare',
  'moving',
  'union',
  'professional dues',
  'rrsp',
  'retirement',
] as const;

export function matchesTaxKeywords(name: string): boolean {
  const lower = name.toLowerCase();
  return TAX_DEDUCTIBLE_KEYWORDS.some((keyword) => lower.includes(keyword));
}

/** "Parent: Child" for a child, the bare name for a top-level category. */
export function categoryDisplayName(category: Category, byId: ReadonlyMap<string, Category>): string {
  const parent = category.parentId ? byId.get(category.parentId) : undefined;
  return parent ? `${parent.name}: ${category.name}` : category.name;
}

/**
 * The expense and transfer categories (RRSP contributions are transfers) whose full name or own name matches a keyword and
 * that are not yet included on tax reports, sorted by name.
 */
export function suggestTaxCategories(categories: Category[]): { category: Category; label: string }[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  return categories
    .filter((c) => (isExpenseCategory(c) || isTransferCategory(c)) && c.taxInclude !== true)
    .map((category) => ({ category, label: categoryDisplayName(category, byId) }))
    .filter(({ category, label }) => matchesTaxKeywords(label) || matchesTaxKeywords(category.name))
    .sort((a, b) => a.label.localeCompare(b.label));
}

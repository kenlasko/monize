import { buildReportRegisterHref } from '@/lib/transactions-href';
import type {
  TaxSummaryCategory,
  TaxSummaryForm,
  TaxSummaryLine,
  TaxSummaryPlan,
  TaxSummaryResponse,
  TaxSummarySection,
  TaxYearRange,
} from '@/types/built-in-reports';
import type { UserPreferences } from '@/types/auth';
import type { TaxLinePayeeMode } from '@/types/category';
import { daysInMonth } from '@/lib/helpers/days-in-month';

/**
 * Client helpers for the Tax Summary report
 * (docs/specs/category-tax-groups.md sections 8.3 and 11). Every figure
 * is the server's; nothing here adds money.
 */

export interface TaxYearStart {
  /** 1-12. */
  month: number;
  /** 1-31; clamped to the month's length where a date is built from it. */
  day: number;
}

/** A stored part, or `fallback` when absent or out of range (as the server reads it). */
function startPart(value: number | null | undefined, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max ? value : 1;
}

/** The reader's tax-year start, 1 January when unset. */
export function taxYearStartOf(
  preferences: Pick<UserPreferences, 'taxYearStartMonth' | 'taxYearStartDay'> | null | undefined,
): TaxYearStart {
  return {
    month: startPart(preferences?.taxYearStartMonth, 12),
    day: startPart(preferences?.taxYearStartDay, 31),
  };
}

/** A leap year, so 29 February stays a day a tax year can start on. */
const LEAP_YEAR = 2000;

/**
 * The last day a tax year starting in `month` (1-12) can name: the month's
 * length in a leap year, so 31 February or 31 April is never offered and 29
 * February is (the server clamps it to the 28th in a common year).
 */
export function lastTaxYearStartDay(month: number): number {
  return daysInMonth(LEAP_YEAR, month);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The tax year `todayYmd` falls in: the calendar year when today is on or
 * after that year's start date (the day clamped to the month), else the year
 * before. A year starting 6 April holds 5 April 2027 in tax year 2026.
 */
export function currentTaxYear(todayYmd: string, start: TaxYearStart): number {
  const year = Number(todayYmd.slice(0, 4));
  const day = Math.min(start.day, daysInMonth(year, start.month));
  return todayYmd >= `${year}-${pad(start.month)}-${pad(day)}` ? year : year - 1;
}

/**
 * The label a tax year is offered under in the picker: "N" for a year starting
 * 1 January, "N-(N+1)" otherwise. The same rule as the server's
 * `taxYearRange` (`backend/src/built-in-reports/tax-year.ts`), whose label
 * the report heading shows.
 */
export function taxYearLabel(year: number, start: TaxYearStart): string {
  return start.month === 1 && start.day === 1 ? String(year) : `${year}-${year + 1}`;
}

/** The search term that keeps the transactions without an attachment. */
export const MISSING_RECEIPTS_SEARCH = '-has:attachment';

/**
 * The register for `categoryIds` over the tax year, in every account. With
 * `missingReceipts`, only the transactions that have no attachment.
 */
export function taxSummaryRegisterHref(
  categoryIds: readonly string[],
  taxYear: Pick<TaxYearRange, 'startDate' | 'endDate'>,
  options: {
    missingReceipts?: boolean;
    tagIds?: readonly string[];
    payeeMode?: TaxLinePayeeMode;
    payeeIds?: readonly string[];
  } = {},
): string {
  const payees = options.payeeIds ?? [];
  return buildReportRegisterHref([], {
    categoryIds,
    startDate: taxYear.startDate,
    endDate: taxYear.endDate,
    // The register's tag filter matches a row whose transaction or split line
    // carries any of them: the rule a line that requires tags counts by.
    ...(options.tagIds && options.tagIds.length > 0 ? { tagIds: options.tagIds } : {}),
    // The register's payee filters read a payee as a line does (issue #3044):
    // only these, or every payee but these, keeping a row with none.
    ...(options.payeeMode === 'only' && payees.length > 0 ? { payeeIds: payees } : {}),
    ...(options.payeeMode === 'except' && payees.length > 0 ? { excludePayeeIds: payees } : {}),
    ...(options.missingReceipts ? { search: MISSING_RECEIPTS_SEARCH } : {}),
  });
}

/** What a drill to the register filters on: categories and, when any, tags and payees. */
export interface TaxSummaryDrill {
  categoryIds: string[];
  tagIds: string[];
  payeeMode: TaxLinePayeeMode;
  payeeIds: string[];
}

/** The rule a category's link to a line counts its rows by, as one key. */
function ruleKey(category: TaxSummaryCategory): string {
  const mode = category.payeeMode ?? 'any';
  return [(category.requiredTagIds ?? []).join(','), mode, mode === 'any' ? '' : (category.payeeIds ?? []).join(',')].join(
    '|',
  );
}

/**
 * The drill behind a line: its categories and the tags and payees their links
 * to it count by (issues #3021, #3044), or `null` when the links differ,
 * since one register filter cannot say "this category when tagged X, or that
 * one when paid to Y".
 */
export function lineDrill(line: TaxSummaryLine): TaxSummaryDrill | null {
  // Categories run over the tax year and a plan over its window: no one filter shows both.
  if (line.plans.length > 0) return null;
  if (line.categories.some((category) => category.mixedRules === true)) return null;
  if (new Set(line.categories.map(ruleKey)).size > 1) return null;
  const first = line.categories[0];
  return {
    categoryIds: lineCategoryIds(line),
    ...(first ? ruleOf(first) : { tagIds: [], payeeMode: 'any' as const, payeeIds: [] }),
  };
}

/** The tags and payees one category's link to a line counts its rows by. */
function ruleOf(category: TaxSummaryCategory): Omit<TaxSummaryDrill, 'categoryIds'> {
  const payeeMode = category.payeeMode ?? 'any';
  return {
    tagIds: category.requiredTagIds ?? [],
    payeeMode,
    payeeIds: payeeMode === 'any' ? [] : (category.payeeIds ?? []),
  };
}

/**
 * The drill behind one category under a line, or `null` when its links there
 * count by different payee rules (`mixedRules`), which no one filter shows.
 */
export function categoryDrill(category: TaxSummaryCategory): TaxSummaryDrill | null {
  if (category.mixedRules === true) return null;
  return { categoryIds: [category.categoryId], ...ruleOf(category) };
}

/** The register filter options of a drill (`taxSummaryRegisterHref`). */
export function drillFilters(drill: TaxSummaryDrill) {
  return { tagIds: drill.tagIds, payeeMode: drill.payeeMode, payeeIds: drill.payeeIds };
}

/** The category ids behind a line, for its drill. */
export function lineCategoryIds(line: TaxSummaryLine): string[] {
  return line.categories.map((category) => category.categoryId);
}

/** Source currencies with no rate under any category or plan node of a node, sorted. */
export function missingCurrenciesUnder(
  node: TaxSummarySection | TaxSummaryForm | TaxSummaryLine | TaxSummaryCategory | TaxSummaryPlan,
): string[] {
  const codes = new Set<string>();
  const visit = (leaf: { missingCurrencies: string[] }) => {
    for (const code of leaf.missingCurrencies) codes.add(code);
  };
  const visitLine = (line: TaxSummaryLine) => {
    line.categories.forEach(visit);
    line.plans.forEach(visit);
  };
  if ('categoryId' in node || 'planId' in node) visit(node);
  else if ('categories' in node) visitLine(node);
  else if ('lines' in node) node.lines.forEach(visitLine);
  else node.forms.forEach((form) => form.lines.forEach(visitLine));
  return [...codes].sort();
}

/** A category or a plan node of the summary, with the section, form and line it sits under. */
export type TaxSummaryLeafRow = { section: TaxSummarySection; form: TaxSummaryForm; line: TaxSummaryLine } & (
  | { category: TaxSummaryCategory; plan?: undefined }
  | { plan: TaxSummaryPlan; category?: undefined }
);

/** Every category, then every plan node, of each line, in the order the report shows them. */
export function taxSummaryLeafRows(response: Pick<TaxSummaryResponse, 'sections'>): TaxSummaryLeafRow[] {
  const rows: TaxSummaryLeafRow[] = [];
  for (const section of response.sections) {
    for (const form of section.forms) {
      for (const line of form.lines) {
        for (const category of line.categories) rows.push({ section, form, line, category });
        for (const plan of line.plans) rows.push({ section, form, line, plan });
      }
    }
  }
  return rows;
}

/** Whether any plan node of the summary covers a window other than the tax year. */
export function hasUnalignedPlan(response: Pick<TaxSummaryResponse, 'sections'>): boolean {
  return taxSummaryLeafRows(response).some((row) => row.plan !== undefined && !row.plan.aligned);
}

/** Whether the summary has any plan node. */
export function hasPlanNode(response: Pick<TaxSummaryResponse, 'sections'>): boolean {
  return taxSummaryLeafRows(response).some((row) => row.plan !== undefined);
}

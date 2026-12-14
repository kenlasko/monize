import '@/lib/zodConfig';
import { z } from 'zod';
import type { BudgetMark, CategoryTaxLine, TaxTreatment } from '@/types/category';
import { CATEGORY_TYPES } from '@/lib/category-type';
import { treatmentTakesPercentage } from '@/lib/category-tax';

/** The most tax form lines one category may carry; the server refuses more. */
export const MAX_CATEGORY_TAX_LINES = 20;

/** The most tags one tax form line may require; the server refuses more. */
export const MAX_CATEGORY_TAX_LINE_TAGS = 20;

/** A tax form line row as the form holds it: '' is none. */
export interface TaxLineFormValue {
  taxFormId: string;
  taxFormLineId: string;
  taxFormCopy: string;
  /** Tags the line requires (issue #3021); empty counts every transaction. */
  requiredTagIds: string[];
  /** The treatment on this line (issue #3047); '' follows the category's own. */
  taxTreatment: string;
  /** The claimable percentage on this line; '' is none. */
  taxPercentage: string;
}

/**
 * A new row, starting with the treatment and percentage the category has
 * (issue #3047): what a line added without one is given on the server too.
 */
export const emptyTaxLine = (
  start: { taxTreatment?: string; taxPercentage?: string } = {},
): TaxLineFormValue => ({
  taxFormId: '',
  taxFormLineId: '',
  taxFormCopy: '',
  requiredTagIds: [],
  taxTreatment: start.taxTreatment ?? '',
  taxPercentage: start.taxPercentage ?? '',
});

/** A percentage as the form holds it: '' for none. */
const percentText = (value: number | null | undefined) => (value != null ? String(value) : '');

/** The percentage a row submits: only beside a treatment that takes one (CT-3). */
const rowPercentage = (row: TaxLineFormValue): number | null =>
  treatmentTakesPercentage(row.taxTreatment) && row.taxPercentage !== '' ? Number(row.taxPercentage) : null;

/** A row with no form chosen is left out of the save. */
const chosen = (rows: readonly TaxLineFormValue[]) => rows.filter((row) => row.taxFormId !== '');

/** What the server compares: the form, the line and the trimmed copy. */
const taxLineKey = (row: TaxLineFormValue) =>
  `${row.taxFormId}|${row.taxFormLineId}|${row.taxFormCopy.trim()}`;

/**
 * The rows a category's stored tax form lines load into. A line holding no
 * treatment of its own reports the category's, so it loads showing that one
 * (issue #3047).
 */
export function taxLinesToFormValues(
  lines: readonly CategoryTaxLine[] | undefined,
  category: { taxTreatment?: TaxTreatment | null; taxPercentage?: number | null } = {},
): TaxLineFormValue[] {
  return (lines ?? []).map((line) => ({
    taxFormId: line.taxFormId,
    taxFormLineId: line.taxFormLineId ?? '',
    taxFormCopy: line.taxFormCopy ?? '',
    requiredTagIds: line.requiredTagIds ?? [],
    taxTreatment: line.taxTreatment ?? category.taxTreatment ?? '',
    taxPercentage: line.taxTreatment ? percentText(line.taxPercentage) : percentText(category.taxPercentage),
  }));
}

export const buildCategorySchema = (t: (key: string) => string) => z.object({
  name: z.string().min(1, t('validation.nameRequired')).max(255),
  parentId: z.string().optional(),
  description: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().optional(),
  type: z.enum(CATEGORY_TYPES),
  // null = no explicit choice, inherit the nearest ancestor's (a root behaves as on).
  autoSign: z.boolean().nullable(),
  abbreviation: z.string().max(20),
  // '' = none: the category inherits its parent's group and mark.
  categoryGroupId: z.string(),
  budgetMark: z.string(),
  taxInclude: z.boolean(),
  taxTreatment: z.string(),
  taxPercentage: z.string().refine(
    (v) => v === '' || (Number(v) >= 0.01 && Number(v) <= 100),
    t('validation.percentageRange'),
  ),
  taxLines: z
    .array(
      z.object({
        taxFormId: z.string(),
        taxFormLineId: z.string(),
        taxFormCopy: z.string().max(50),
        requiredTagIds: z
          .array(z.string())
          .max(MAX_CATEGORY_TAX_LINE_TAGS, t('validation.taxLineTagsTooMany')),
        taxTreatment: z.string(),
        taxPercentage: z.string().refine(
          (v) => v === '' || (Number(v) >= 0.01 && Number(v) <= 100),
          t('validation.percentageRange'),
        ),
      }),
    )
    .max(MAX_CATEGORY_TAX_LINES, t('validation.taxLinesTooMany'))
    // A repeat is flagged on its own row, so the reader sees which one.
    .superRefine((rows, ctx) => {
      const seen = new Set<string>();
      rows.forEach((row, index) => {
        if (row.taxFormId === '') {
          // A copy or a line typed on a row with no form would be lost on save.
          if (row.taxFormCopy.trim() !== '' || row.taxFormLineId !== '') {
            ctx.addIssue({
              code: 'custom',
              path: [index, 'taxFormId'],
              message: t('validation.taxLineNeedsForm'),
            });
          }
          return;
        }
        const key = taxLineKey(row);
        if (seen.has(key)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'taxFormId'],
            message: t('validation.taxLineDuplicate'),
          });
        }
        seen.add(key);
      });
    }),
  applyTaxToDescendants: z.boolean(),
});

export type CategoryFormData = z.infer<ReturnType<typeof buildCategorySchema>>;

/** What the form submits: blank optional fields as null, numbers as numbers. */
export type CategorySubmitData = Omit<
  CategoryFormData,
  | 'abbreviation' | 'categoryGroupId' | 'budgetMark' | 'taxTreatment' | 'taxPercentage'
  | 'taxLines' | 'applyTaxToDescendants'
> & {
  abbreviation: string | null;
  categoryGroupId: string | null;
  budgetMark: BudgetMark | null;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxLines: CategoryTaxLine[];
  applyTaxToDescendants?: true;
};

export function toSubmitData(v: CategoryFormData): CategorySubmitData {
  const { applyTaxToDescendants, ...rest } = v;
  return {
    ...rest,
    abbreviation: v.abbreviation.trim() || null,
    categoryGroupId: v.categoryGroupId || null,
    budgetMark: (v.budgetMark || null) as BudgetMark | null,
    taxTreatment: (v.taxTreatment || null) as TaxTreatment | null,
    taxPercentage: v.taxPercentage === '' ? null : Number(v.taxPercentage),
    taxLines: chosen(v.taxLines).map((row) => ({
      taxFormId: row.taxFormId,
      taxFormLineId: row.taxFormLineId || null,
      taxFormCopy: row.taxFormCopy.trim() || null,
      requiredTagIds: row.requiredTagIds,
      taxTreatment: (row.taxTreatment || null) as TaxTreatment | null,
      taxPercentage: rowPercentage(row),
    })),
    ...(applyTaxToDescendants && { applyTaxToDescendants: true as const }),
  };
}

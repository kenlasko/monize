import '@/lib/zodConfig';
import { z } from 'zod';
import type { BudgetMark, TaxTreatment } from '@/types/category';
import { CATEGORY_TYPES } from '@/lib/category-type';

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
  taxFormId: z.string(),
  taxFormLineId: z.string(),
  taxFormCopy: z.string().max(50),
  applyTaxToDescendants: z.boolean(),
});

export type CategoryFormData = z.infer<ReturnType<typeof buildCategorySchema>>;

/** What the form submits: blank optional fields as null, numbers as numbers. */
export type CategorySubmitData = Omit<
  CategoryFormData,
  | 'abbreviation' | 'categoryGroupId' | 'budgetMark' | 'taxTreatment' | 'taxPercentage'
  | 'taxFormId' | 'taxFormLineId' | 'taxFormCopy' | 'applyTaxToDescendants'
> & {
  abbreviation: string | null;
  categoryGroupId: string | null;
  budgetMark: BudgetMark | null;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxFormId: string | null;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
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
    taxFormId: v.taxFormId || null,
    taxFormLineId: v.taxFormLineId || null,
    taxFormCopy: v.taxFormCopy.trim() || null,
    ...(applyTaxToDescendants && { applyTaxToDescendants: true as const }),
  };
}

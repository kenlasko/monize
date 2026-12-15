import type {
  AiActionPreviewRow,
  BatchCategoryRow,
  CategoryActionType,
  CategoryTaxLinePreview,
} from "../ai/actions/ai-action.types";
import type { CategoryType } from "./category-type.util";
import type { BudgetMark, TaxTreatment } from "./category-tax.types";
import type { CategoryTaxLineRef } from "./category-tax-line.types";

/**
 * The text bounds of a category as the `manage_categories` tool takes it,
 * the REST DTOs' (`CreateCategoryDto`). A name may be "Parent: Child", so a
 * reference allows two names and the separator.
 */
export const CATEGORY_NAME_MAX = 255;
export const CATEGORY_REF_MAX = 2 * CATEGORY_NAME_MAX + 2;
export const CATEGORY_DESCRIPTION_MAX = 255;
export const CATEGORY_ICON_MAX = 50;
export const CATEGORY_ABBREVIATION_MAX = 20;
export const CATEGORY_GROUP_NAME_MAX = 255;
export const CATEGORY_TAX_COPY_MAX = 50;

/** One tax form line named by a `manage_categories` item. */
export interface ManageCategoryTaxLineInput {
  /** The tax form's name. */
  form: string;
  /** A line of the form: its name, number or "number name"; absent for the form alone. */
  line?: string;
  /** Which copy of the form, such as "2". */
  copy?: string;
  /** addTaxLines: the treatment on the line (issue #3047); absent takes the category's. */
  taxTreatment?: TaxTreatment;
  /** addTaxLines: the share claimable on the line, with DEDUCTIBLE or CREDIT. */
  taxPercentage?: number | null;
}

/** One `manage_categories` item: the category by name, and what to set. */
export interface ManageCategoryRow {
  /** create: the new category's name. update/delete: its name or "Parent: Child". */
  category: string;
  /** update: rename to this. */
  newName?: string;
  /** create: the parent. update: move under it; an empty string makes it top-level. */
  parent?: string;
  /** A top-level category's type; a subcategory has its parent's. */
  type?: CategoryType;
  /** An empty string clears it (also color, icon, group, budgetMark, abbreviation, taxTreatment). */
  description?: string;
  color?: string;
  icon?: string;
  /** Automatic amount sign; null inherits from the nearest ancestor. */
  autoSign?: boolean | null;
  /** One of the user's category groups, by name. */
  group?: string;
  /** "Mark as" (the stored budget mark). */
  markAs?: BudgetMark | "";
  abbreviation?: string;
  taxInclude?: boolean;
  taxTreatment?: TaxTreatment | "";
  /** Null clears it. */
  taxPercentage?: number | null;
  /** Tax form lines the category is reported on, added after the stored ones. */
  addTaxLines?: ManageCategoryTaxLineInput[];
  /** update: stored lines removed (a form without `line` removes every link to it). */
  removeTaxLines?: ManageCategoryTaxLineInput[];
  /** update: copy the category's tax settings to its subcategories. */
  applyTaxToDescendants?: boolean;
  /** delete: move its records to this category, or "Uncategorized". */
  reassignTo?: string;
}

export type ManageCategoryOperation = "create" | "update" | "delete";

/** The id written to move a deleted category's rows to no category. */
export const REASSIGN_UNCATEGORIZED = "uncategorized";

export interface CreateCategoryPreview {
  type: "create_category";
  name: string;
  parentId: string | null;
  /** The parent's qualified name. */
  parentName: string | null;
  categoryType: CategoryType;
  description: string | null;
  color: string | null;
  icon: string | null;
  autoSign: boolean | null;
  categoryGroupId: string | null;
  groupName: string | null;
  budgetMark: BudgetMark | null;
  abbreviation: string | null;
  taxInclude: boolean;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxLines: CategoryTaxLineRef[];
  /** `taxLines` by name, in the same order. */
  taxLineNames: CategoryTaxLinePreview[];
}

/** A category edit: only the fields it changes are present. */
export interface UpdateCategoryPreview {
  type: "update_category";
  categoryId: string;
  /** The category's qualified name now. */
  currentName: string;
  currentParentName: string | null;
  /** The parent and the category's own name now (for the batch's name check). */
  currentParentId: string | null;
  currentLeafName: string;
  currentType: CategoryType;
  /** Subcategories that take the new type with it, when the type changes. */
  subcategoriesRetyped?: number;
  /** Those subcategories, for the batch's repeat check; never signed or shown. */
  retypedDescendantIds?: string[];
  name?: string;
  parentId?: string | null;
  parentName?: string | null;
  categoryType?: CategoryType;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  autoSign?: boolean | null;
  categoryGroupId?: string | null;
  groupName?: string | null;
  budgetMark?: BudgetMark | null;
  abbreviation?: string | null;
  taxInclude?: boolean;
  taxTreatment?: TaxTreatment | null;
  taxPercentage?: number | null;
  /** The whole list after the edit, present when it changes. */
  taxLines?: CategoryTaxLineRef[];
  /** The list the preview read, which confirm requires to be unchanged. */
  expectedTaxLines?: CategoryTaxLineRef[];
  taxLineNames?: CategoryTaxLinePreview[];
  addedTaxLines?: CategoryTaxLinePreview[];
  removedTaxLines?: CategoryTaxLinePreview[];
  applyTaxToDescendants?: true;
}

export interface DeleteCategoryPreview {
  type: "delete_category";
  categoryId: string;
  /** The category's qualified name. */
  name: string;
  /** Records the delete moves to `reassignTo` (0 without one). */
  usageCount: number;
  /** A category id, or `uncategorized`; absent on a delete of an unused category. */
  reassignTo?: string;
  /** The target's qualified name; null for Uncategorized. */
  reassignToName?: string | null;
}

export type CategoryPreview =
  CreateCategoryPreview | UpdateCategoryPreview | DeleteCategoryPreview;

/** `preview` without the fields named in `keys` that it does not carry. */
function present<T extends object, K extends keyof T>(
  preview: T,
  keys: readonly K[],
): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (preview[key] !== undefined) out[key] = preview[key];
  }
  return out;
}

const UPDATE_COMMIT_FIELDS = [
  "name",
  "parentId",
  "categoryType",
  "description",
  "color",
  "icon",
  "autoSign",
  "categoryGroupId",
  "abbreviation",
  "taxInclude",
  "taxTreatment",
  "taxPercentage",
  "taxLines",
  "expectedTaxLines",
  "applyTaxToDescendants",
] as const;

/**
 * What a card commits for a preview, without the envelope: the single card's
 * descriptor is this plus `type`, and a `batch_actions` row is this as it is.
 * An edit of the tax form lines signs the list it read, so a list changed by
 * someone else before confirm is refused rather than overwritten.
 */
export function categoryCommitRow(preview: CategoryPreview): BatchCategoryRow {
  switch (preview.type) {
    case "create_category":
      return {
        name: preview.name,
        parentId: preview.parentId,
        categoryType: preview.categoryType,
        description: preview.description,
        color: preview.color,
        icon: preview.icon,
        autoSign: preview.autoSign,
        categoryGroupId: preview.categoryGroupId,
        markAs: preview.budgetMark,
        abbreviation: preview.abbreviation,
        taxInclude: preview.taxInclude,
        taxTreatment: preview.taxTreatment,
        taxPercentage: preview.taxPercentage,
        taxLines: preview.taxLines,
      };
    case "update_category":
      return {
        categoryId: preview.categoryId,
        ...present(preview, UPDATE_COMMIT_FIELDS),
        ...(preview.budgetMark !== undefined
          ? { markAs: preview.budgetMark }
          : {}),
      };
    case "delete_category":
      return {
        categoryId: preview.categoryId,
        ...(preview.reassignTo !== undefined
          ? { reassignTo: preview.reassignTo }
          : {}),
      };
  }
}

/** The card row for a category action (single card fields and bulk rows alike). */
export function categoryPreviewRow(
  preview: CategoryPreview,
): AiActionPreviewRow {
  switch (preview.type) {
    case "create_category":
      return {
        status: "ok",
        name: preview.name,
        categoryParent: preview.parentName,
        categoryType: preview.categoryType,
        ...(preview.description !== null
          ? { categoryDescription: preview.description }
          : {}),
        ...(preview.color !== null ? { categoryColor: preview.color } : {}),
        ...(preview.icon !== null ? { categoryIcon: preview.icon } : {}),
        ...(preview.autoSign !== null
          ? { categoryAutoSign: preview.autoSign }
          : {}),
        ...(preview.groupName !== null
          ? { categoryGroup: preview.groupName }
          : {}),
        ...(preview.budgetMark !== null
          ? { categoryBudgetMark: preview.budgetMark }
          : {}),
        ...(preview.abbreviation !== null
          ? { categoryAbbreviation: preview.abbreviation }
          : {}),
        ...(preview.taxInclude ? { categoryTaxInclude: true } : {}),
        ...(preview.taxTreatment !== null
          ? { categoryTaxTreatment: preview.taxTreatment }
          : {}),
        ...(preview.taxPercentage !== null
          ? { categoryTaxPercentage: preview.taxPercentage }
          : {}),
        ...(preview.taxLineNames.length > 0
          ? { categoryTaxLines: preview.taxLineNames }
          : {}),
      };
    case "update_category": {
      const renamed = preview.name !== undefined;
      const moved = preview.parentId !== undefined;
      // A cleared group or mark takes the parent's; a top-level category,
      // with no parent, then has none.
      const hasParent =
        (moved ? preview.parentId : preview.currentParentId) !== null;
      return {
        status: "ok",
        name: renamed ? (preview.name as string) : preview.currentName,
        ...(renamed ? { previousName: preview.currentName } : {}),
        ...(moved
          ? {
              categoryParent: preview.parentName ?? null,
              previousCategoryParent: preview.currentParentName,
            }
          : {}),
        ...(preview.categoryType !== undefined
          ? {
              categoryType: preview.categoryType,
              previousCategoryType: preview.currentType,
            }
          : {}),
        ...(preview.description !== undefined
          ? { categoryDescription: preview.description }
          : {}),
        ...(preview.color !== undefined
          ? { categoryColor: preview.color }
          : {}),
        ...(preview.icon !== undefined ? { categoryIcon: preview.icon } : {}),
        ...(preview.autoSign !== undefined
          ? { categoryAutoSign: preview.autoSign }
          : {}),
        ...(preview.categoryGroupId !== undefined
          ? {
              categoryGroup: preview.groupName ?? null,
              ...(preview.categoryGroupId === null && hasParent
                ? { categoryGroupInherited: true }
                : {}),
            }
          : {}),
        ...(preview.subcategoriesRetyped !== undefined
          ? { categorySubtreeRetyped: preview.subcategoriesRetyped }
          : {}),
        ...(preview.budgetMark !== undefined
          ? {
              categoryBudgetMark: preview.budgetMark,
              ...(preview.budgetMark === null && hasParent
                ? { categoryBudgetMarkInherited: true }
                : {}),
            }
          : {}),
        ...(preview.abbreviation !== undefined
          ? { categoryAbbreviation: preview.abbreviation }
          : {}),
        ...(preview.taxInclude !== undefined
          ? { categoryTaxInclude: preview.taxInclude }
          : {}),
        ...(preview.taxTreatment !== undefined
          ? { categoryTaxTreatment: preview.taxTreatment }
          : {}),
        ...(preview.taxPercentage !== undefined
          ? { categoryTaxPercentage: preview.taxPercentage }
          : {}),
        ...(preview.taxLineNames !== undefined
          ? { categoryTaxLines: preview.taxLineNames }
          : {}),
        ...(preview.addedTaxLines?.length
          ? { addedCategoryTaxLines: preview.addedTaxLines }
          : {}),
        ...(preview.removedTaxLines?.length
          ? { removedCategoryTaxLines: preview.removedTaxLines }
          : {}),
        ...(preview.applyTaxToDescendants
          ? { categoryTaxToDescendants: true }
          : {}),
      };
    }
    case "delete_category":
      return {
        status: "ok",
        name: preview.name,
        categoryUsageCount: preview.usageCount,
        ...(preview.reassignTo !== undefined
          ? { categoryReassignTo: preview.reassignToName ?? null }
          : {}),
      };
  }
}

/** The action type an operation proposes. */
export function categoryActionType(
  operation: ManageCategoryOperation,
): CategoryActionType {
  return `${operation}_category`;
}

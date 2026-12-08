import { EntityManager } from "typeorm";
import { Category } from "./entities/category.entity";
import { categoryFits, type InvestmentCategoryHolder } from "./category-fit";
import {
  type CategoryType,
  categoryTypeOf,
  isTransferCategory,
} from "./category-type.util";

/**
 * Where a stored setting is applied to a category row, a Transfer category is
 * skipped as if the setting were empty: the row is written uncategorized and
 * nothing is refused (`docs/specs/transfer-categories.md` section 3). A setting
 * can hold one only when a pod of the previous release wrote it during a
 * rollout; this release refuses it at the write (`category-fit.ts`).
 *
 * One lookup per category per manager, so an import of thousands of rows asks
 * the database once for each distinct default.
 */
const gates = new WeakMap<
  EntityManager,
  Map<string, Promise<CategoryType | null>>
>();

/**
 * What a category row may make of `categoryId`: `fits` (the person's Income
 * or Expense category), `transfer` (the person's Transfer category, which
 * goes only on a transfer), or `none` (no category, or one that is not the
 * person's or is gone).
 */
export type CategoryRowFit = "fits" | "transfer" | "none";

/**
 * The type of the person's category `categoryId`, or `null` when it is not
 * theirs or is gone. Cached per manager and category.
 */
function categoryTypeIn(
  manager: EntityManager,
  userId: string,
  categoryId: string,
): Promise<CategoryType | null> {
  let cache = gates.get(manager);
  if (!cache) {
    cache = new Map();
    gates.set(manager, cache);
  }
  let type = cache.get(categoryId);
  if (type === undefined) {
    type = (async () => {
      const category = await manager.findOne(Category, {
        where: { id: categoryId, userId },
      });
      return category == null ? null : categoryTypeOf(category);
    })();
    cache.set(categoryId, type);
  }
  return type;
}

export async function categoryRowFit(
  manager: EntityManager,
  userId: string,
  categoryId: string | null | undefined,
): Promise<CategoryRowFit> {
  if (!categoryId) return "none";
  const type = await categoryTypeIn(manager, userId, categoryId);
  if (type === null) return "none";
  return isTransferCategory({ categoryType: type }) ? "transfer" : "fits";
}

/**
 * `categoryId` when an investment row's `holder` may hold it: the person's
 * category of the one type that holder takes (an Income category for a
 * distribution's income category, an Expense one for a charge line,
 * INV-CHARGE-004). Otherwise `null`, never a refusal: an import leaves a
 * category of another type off rather than failing the row.
 *
 * The caller holds the category owner's shared lock (`lockCategoryOwnerShared`)
 * from before its first row lock, as the import does when its transaction
 * opens, so a type change cannot slip between this read and the write.
 */
export async function categoryIdForInvestmentHolder(
  manager: EntityManager,
  userId: string,
  categoryId: string | null | undefined,
  holder: InvestmentCategoryHolder,
): Promise<string | null> {
  if (!categoryId) return null;
  const type = await categoryTypeIn(manager, userId, categoryId);
  return type !== null && categoryFits({ categoryType: type }, holder)
    ? categoryId
    : null;
}

/**
 * `categoryId` when a category row may hold it, otherwise `null`: no category,
 * a category that is not the person's, or a Transfer category.
 */
export async function categoryIdForCategoryRow(
  manager: EntityManager,
  userId: string,
  categoryId: string | null | undefined,
): Promise<string | null> {
  return (await categoryRowFit(manager, userId, categoryId)) === "fits"
    ? (categoryId as string)
    : null;
}

import { EntityManager } from "typeorm";
import {
  categoryFits,
  type CategoryHolder,
  type InvestmentCategoryHolder,
} from "../../../categories/category-fit";
import {
  isCategoryType,
  type CategoryType,
} from "../../../categories/category-type.util";

/** The category maps a Money writer reads a row's category from. */
export interface MnyCategoryInput {
  /** Money `hcat` -> Monize category id. */
  readonly categoryIdByHandle: ReadonlyMap<number, string>;
  /**
   * The ids among `categoryIdByHandle` that are Transfer categories. Money
   * has no Transfer type and the importer creates none, but a file's
   * category is merged into an existing one of the same name and parent,
   * which a person may have made a Transfer category.
   */
  readonly transferCategoryIds?: ReadonlySet<string>;
  /**
   * The type of every id among `categoryIdByHandle`, read after the import's
   * categories are written (`categoryTypesAmong`): an investment row's
   * categories take one exact type (INV-CHARGE-004), which a file category
   * merged into an existing one may not have.
   */
  readonly categoryTypeById?: ReadonlyMap<string, CategoryType>;
}

/**
 * The category a Money row or line is written with (INV-CATEGORY-001): the
 * file's, when it fits what holds it. A transfer takes one of any type; a
 * category row or line that would land on a Transfer category is written
 * uncategorized, so the import is never refused whole by the database's
 * backstop for a merge the person did not choose row by row.
 */
export function fitMnyCategory(
  input: MnyCategoryInput,
  handle: number | null,
  holder: CategoryHolder,
): string | null {
  if (handle === null) return null;
  const id = input.categoryIdByHandle.get(handle) ?? null;
  if (id === null) return null;
  const categoryType = input.transferCategoryIds?.has(id)
    ? "transfer"
    : "expense";
  return categoryFits({ categoryType }, holder) ? id : null;
}

/**
 * Whether the file named a category for `holder` that `fitMnyCategory` left
 * off (a Transfer category on a category row or line), for the import's
 * notice. A category the file names but the import did not map is not.
 */
export function mnyCategoryLeftOff(
  input: MnyCategoryInput,
  handle: number | null,
  holder: CategoryHolder,
): boolean {
  return (
    handle !== null &&
    input.categoryIdByHandle.has(handle) &&
    fitMnyCategory(input, handle, holder) === null
  );
}

/**
 * The category an investment row's income or charge line is written with: the
 * file's, when it is of the one type that holder takes (an Income category for
 * a distribution, an Expense one for a fee or a tax, INV-CHARGE-004). A
 * category of another type, or of a type the import did not read, is left off
 * and reported, never refused: the database's trigger would roll the whole
 * import back for a merge the person did not choose row by row.
 */
export function fitMnyInvestmentCategory(
  input: MnyCategoryInput,
  handle: number | null,
  holder: InvestmentCategoryHolder,
): { readonly id: string | null; readonly leftOff: boolean } {
  if (handle === null) return { id: null, leftOff: false };
  const id = input.categoryIdByHandle.get(handle) ?? null;
  // A category the import did not map is not the file's to report.
  if (id === null) return { id: null, leftOff: false };
  const categoryType = input.categoryTypeById?.get(id);
  return categoryType !== undefined && categoryFits({ categoryType }, holder)
    ? { id, leftOff: false }
    : { id: null, leftOff: true };
}

/** The type of each of the ids a Money or KMyMoney import will write. */
export async function categoryTypesAmong(
  manager: EntityManager,
  userId: string,
  categoryIdByHandle: ReadonlyMap<number, string>,
): Promise<ReadonlyMap<string, CategoryType>> {
  const ids = [...new Set(categoryIdByHandle.values())];
  if (ids.length === 0) return new Map();
  const rows = (await manager.query(
    `SELECT id, category_type FROM categories
      WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, ids],
  )) as { id: string; category_type: string }[];
  return new Map(
    rows
      .filter((row) => isCategoryType(row.category_type))
      .map((row) => [row.id, row.category_type as CategoryType]),
  );
}

/** The Transfer categories among the ids a Money import will write. */
export async function transferCategoryIdsAmong(
  manager: EntityManager,
  userId: string,
  categoryIdByHandle: ReadonlyMap<number, string>,
): Promise<ReadonlySet<string>> {
  const ids = [...new Set(categoryIdByHandle.values())];
  if (ids.length === 0) return new Set();
  const rows = (await manager.query(
    `SELECT id FROM categories
      WHERE user_id = $1 AND category_type = 'transfer' AND id = ANY($2::uuid[])`,
    [userId, ids],
  )) as { id: string }[];
  return new Set(rows.map((row) => row.id));
}

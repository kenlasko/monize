import type { CategoriesService } from "../../categories/categories.service";
import { CreateCategoryDto } from "../../categories/dto/create-category.dto";
import { UpdateCategoryDto } from "../../categories/dto/update-category.dto";
import type {
  BatchCategoryRow,
  CategoryActionType,
  CreateCategoryDescriptor,
  DeleteCategoryDescriptor,
  UpdateCategoryDescriptor,
} from "./ai-action.types";
import type { ValidateDto } from "./tax-form-commit";

export interface CategoryCommitDeps {
  categories: CategoriesService;
  validate: ValidateDto;
}

/** The update DTO fields a signed edit carries, under their DTO names. */
const UPDATE_DTO_FIELDS = [
  "name",
  "parentId",
  "description",
  "color",
  "icon",
  "autoSign",
  "categoryGroupId",
  "budgetMark",
  "abbreviation",
  "taxInclude",
  "taxTreatment",
  "taxPercentage",
  "taxLines",
  "applyTaxToDescendants",
] as const;

/**
 * Commit one signed category write, a single card or a batch row, through
 * `CategoriesService` with the REST DTOs' validation. The service checks
 * ownership, the type rules, the group, the abbreviation, the tax fields and
 * a delete's references inside its own transaction, so a card gone stale is
 * refused before anything is written. Returns the category's id.
 */
export async function commitCategoryRow(
  deps: CategoryCommitDeps,
  userId: string,
  type: CategoryActionType,
  row: BatchCategoryRow,
): Promise<string> {
  const { categories, validate } = deps;
  switch (type) {
    case "create_category": {
      const r = row as BatchCategoryRow<CreateCategoryDescriptor>;
      const dto = await validate(CreateCategoryDto, {
        name: r.name,
        type: r.categoryType,
        ...(r.parentId !== null ? { parentId: r.parentId } : {}),
        ...(r.description !== null ? { description: r.description } : {}),
        ...(r.color !== null ? { color: r.color } : {}),
        ...(r.icon !== null ? { icon: r.icon } : {}),
        ...(r.autoSign !== null ? { autoSign: r.autoSign } : {}),
        ...(r.categoryGroupId !== null
          ? { categoryGroupId: r.categoryGroupId }
          : {}),
        ...(r.budgetMark !== null ? { budgetMark: r.budgetMark } : {}),
        ...(r.abbreviation !== null ? { abbreviation: r.abbreviation } : {}),
        taxInclude: r.taxInclude,
        ...(r.taxTreatment !== null ? { taxTreatment: r.taxTreatment } : {}),
        ...(r.taxPercentage !== null ? { taxPercentage: r.taxPercentage } : {}),
        taxLines: r.taxLines,
      });
      return (await categories.create(userId, dto)).id;
    }
    case "update_category": {
      const r = row as BatchCategoryRow<UpdateCategoryDescriptor>;
      const plain: Record<string, unknown> = {};
      for (const key of UPDATE_DTO_FIELDS) {
        if (r[key] !== undefined) plain[key] = r[key];
      }
      if (r.categoryType !== undefined) plain.type = r.categoryType;
      const dto = await validate(UpdateCategoryDto, plain);
      const saved = await categories.update(
        userId,
        r.categoryId,
        dto,
        r.expectedTaxLines ? { expectedTaxLines: r.expectedTaxLines } : {},
      );
      return saved.id;
    }
    case "delete_category": {
      const r = row as BatchCategoryRow<DeleteCategoryDescriptor>;
      await categories.remove(userId, r.categoryId, r.reassignTo);
      return r.categoryId;
    }
  }
}

import type { CategoriesService } from "./categories.service";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";
import type {
  BatchCategoryRow,
  CategoryActionType,
  CreateCategoryDescriptor,
  DeleteCategoryDescriptor,
  UpdateCategoryDescriptor,
} from "../ai/actions/ai-action.types";
import type { ValidateDto } from "../ai/actions/tax-form-commit";

export interface CategoryCommitDeps {
  categories: CategoriesService;
  validate: ValidateDto;
}

/** A signed field and the DTO field it is sent as. */
const DTO_FIELDS = [
  ["name", "name"],
  ["parentId", "parentId"],
  ["categoryType", "type"],
  ["description", "description"],
  ["color", "color"],
  ["icon", "icon"],
  ["autoSign", "autoSign"],
  ["categoryGroupId", "categoryGroupId"],
  ["markAs", "budgetMark"],
  ["abbreviation", "abbreviation"],
  ["taxInclude", "taxInclude"],
  ["taxTreatment", "taxTreatment"],
  ["taxPercentage", "taxPercentage"],
  ["taxLines", "taxLines"],
  ["applyTaxToDescendants", "applyTaxToDescendants"],
] as const;

/**
 * The DTO body for a signed row: each field it carries under its DTO name.
 * `keepNull` false (a create) leaves a null out, so the DTO's default stands;
 * true (an edit) sends it, which clears the stored value.
 */
function dtoBody(
  row: Record<string, unknown>,
  keepNull: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [signed, dto] of DTO_FIELDS) {
    const value = row[signed];
    if (value === undefined || (value === null && !keepNull)) continue;
    body[dto] = value;
  }
  return body;
}

/**
 * Commit one signed category write, a single card or a batch row, through
 * `CategoriesService` with the REST DTOs' validation. The service checks
 * ownership, the type rules, the group, the mark, the abbreviation, the tax
 * fields and a delete's references inside its own transaction, so a card gone
 * stale is refused before anything is written. Returns the category's id.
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
      const dto = await validate(CreateCategoryDto, dtoBody(r, false));
      return (await categories.create(userId, dto)).id;
    }
    case "update_category": {
      const r = row as BatchCategoryRow<UpdateCategoryDescriptor>;
      const dto = await validate(UpdateCategoryDto, dtoBody(r, true));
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
      // A plain delete was shown unused: a holder that appeared since refuses
      // it rather than being cleared.
      await categories.remove(userId, r.categoryId, r.reassignTo, {
        refuseInvestmentHolders: r.reassignTo === undefined,
      });
      return r.categoryId;
    }
  }
}

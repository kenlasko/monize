import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { withScopedDb } from "../common/db/scoped-db";
import { didYouMean, formatDidYouMean } from "../common/name-suggestions.util";
import { BulkCreateSkip, bulkSkipReason } from "../common/bulk-create.types";
import type {
  AiActionPreviewRow,
  BatchCategoryRow,
} from "../ai/actions/ai-action.types";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import { CategoriesService } from "./categories.service";
import { CategoryType, categoryTypeOf } from "./category-type.util";
import {
  qualifiedNamesById,
  resolveCategoryNamePaths,
  suggestQualifiedCategoryNames,
} from "./category-name.util";
import {
  EMPTY_TAX_FIELDS,
  assertAbbreviationFree,
  assertBudgetMarkFits,
  resolveCategoryTaxFields,
} from "./category-classification";
import { budgetMarkFits } from "./category-tax.types";
import { copyTaxLines } from "./category-tax-line.types";
import {
  appendTaxLines,
  applyTaxEdit,
  clean,
  cleanOptional,
  requestTaxLines,
  resolveTaxLines,
} from "./category-tool-tax-lines";
import {
  CATEGORY_NAME_MAX,
  CategoryPreview,
  CreateCategoryPreview,
  DeleteCategoryPreview,
  ManageCategoryOperation,
  ManageCategoryRow,
  REASSIGN_UNCATEGORIZED,
  UpdateCategoryPreview,
  categoryCommitRow,
  categoryPreviewRow,
} from "./category-tool.types";

export interface PrepareCategoriesResult {
  okPreviews: CategoryPreview[];
  okRows: BatchCategoryRow[];
  previewRows: AiActionPreviewRow[];
  okIndex: number[];
  skipped: BulkCreateSkip[];
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/**
 * Whether a batch row's claim collides with an earlier row's: the same
 * category acted on (`id:`, a type change claiming its whole subtree), the
 * same sibling name given (`name:`), or a category one row acts on that
 * another row depends on (`ref:`: the target a delete moves records to, the
 * parent a move takes the type of; any number of rows may share one).
 */
function conflicts(claimed: ReadonlySet<string>, key: string): boolean {
  if (key.startsWith("ref:")) return claimed.has(`id:${key.slice(4)}`);
  if (claimed.has(key)) return true;
  return key.startsWith("id:") && claimed.has(`ref:${key.slice(3)}`);
}

/** A sibling-name key: the parent and the name, ignoring case. */
function siblingKey(parentId: string | null, name: string): string {
  return `name:${parentId ?? ""}:${name.toLowerCase()}`;
}

/** The user's categories and the tax form names a card shows, read once per item. */
interface Snapshot {
  categories: Category[];
  qualified: Map<string, string>;
  byId: Map<string, Category>;
}

/**
 * Name resolution and previews for `manage_categories`, shared by the
 * assistant's executor and the MCP tool so the two surfaces refuse and propose
 * alike. A category is named, never addressed by id: by its name, its
 * "Parent: Child" name or its abbreviation, refused when it names more than
 * one (`resolveCategoryNamePaths`). Groups and tax forms are named too. The
 * tax fields are worked out by `resolveCategoryTaxFields`, the code the write
 * runs, and every check here is repeated by `CategoriesService` inside the
 * write's transaction, so a card that went stale is refused at confirm, never
 * half-applied.
 */
@Injectable()
export class CategoryToolPrepService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly categoriesService: CategoriesService,
  ) {}

  prepareOne(
    userId: string,
    operation: ManageCategoryOperation,
    row: ManageCategoryRow,
  ): Promise<CategoryPreview> {
    if (operation === "delete") return this.prepareDelete(userId, row);
    return withScopedDb(this.dataSource, async (m) => {
      const snapshot = await this.snapshot(m, userId);
      return operation === "create"
        ? this.prepareCreate(m, userId, snapshot, row)
        : this.prepareUpdate(m, userId, snapshot, row);
    });
  }

  /**
   * Every row of a batch, best-effort: a row that cannot be prepared is
   * skipped with its reason, and so is a row acting on a category an earlier
   * row already acts on, or creating or renaming to a name an earlier row
   * gives a sibling (the second write would act on what the first changed).
   */
  async prepareMany(
    userId: string,
    operation: ManageCategoryOperation,
    rows: ManageCategoryRow[],
  ): Promise<PrepareCategoriesResult> {
    const result: PrepareCategoriesResult = {
      okPreviews: [],
      okRows: [],
      previewRows: [],
      okIndex: [],
      skipped: [],
    };
    const claimed = new Set<string>();
    for (const [index, row] of rows.entries()) {
      try {
        const preview = await this.prepareOne(userId, operation, row);
        const keys = this.claimedKeys(preview);
        if (keys.some((key) => conflicts(claimed, key))) {
          throw new BadRequestException(
            tr(
              "errors.categories.repeatedInBatch",
              "Another item in this request already names this category.",
            ),
          );
        }
        keys.forEach((key) => claimed.add(key));
        result.okPreviews.push(preview);
        result.okRows.push(categoryCommitRow(preview));
        result.okIndex.push(index);
        result.previewRows.push(categoryPreviewRow(preview));
      } catch (err) {
        const reason = bulkSkipReason(err);
        result.skipped.push({ index, reason });
        result.previewRows.push({
          status: "error",
          name: row.category ?? null,
          error: reason,
        });
      }
    }
    return result;
  }

  private async prepareCreate(
    m: EntityManager,
    userId: string,
    snapshot: Snapshot,
    row: ManageCategoryRow,
  ): Promise<CreateCategoryPreview> {
    const name = this.cleanName(row.category);
    const parent =
      row.parent !== undefined && clean(row.parent) !== ""
        ? this.resolve(snapshot, row.parent)
        : null;
    let categoryType: CategoryType = row.type ?? "expense";
    if (parent) {
      categoryType = this.childType(row.type, parent);
    }
    this.assertNameFree(snapshot, parent?.id ?? null, name);
    const group = await this.resolveGroup(m, userId, row.group);
    const budgetMark = row.markAs ? row.markAs : null;
    if (budgetMark) assertBudgetMarkFits(budgetMark, categoryType);
    const abbreviation = cleanOptional(row.abbreviation) ?? null;
    if (abbreviation !== null) {
      await assertAbbreviationFree(m, userId, abbreviation);
    }
    const added = await resolveTaxLines(m, userId, row.addTaxLines ?? []);
    const lines = appendTaxLines([], added, name);
    const tax = await resolveCategoryTaxFields(
      m,
      userId,
      EMPTY_TAX_FIELDS,
      {
        taxInclude: row.taxInclude,
        taxTreatment: row.taxTreatment === "" ? null : row.taxTreatment,
        taxPercentage: row.taxPercentage,
        ...(row.addTaxLines !== undefined
          ? { taxLines: requestTaxLines(lines, added) }
          : {}),
      },
      categoryType,
    );
    return {
      type: "create_category",
      name,
      parentId: parent?.id ?? null,
      parentName: parent ? (snapshot.qualified.get(parent.id) ?? null) : null,
      categoryType,
      description: cleanOptional(row.description) ?? null,
      color: this.cleanColor(row.color) ?? null,
      icon: cleanOptional(row.icon) ?? null,
      autoSign: row.autoSign ?? null,
      categoryGroupId: group?.id ?? null,
      groupName: group?.name ?? null,
      budgetMark,
      abbreviation,
      taxInclude: tax.taxInclude,
      taxTreatment: tax.taxTreatment,
      taxPercentage: tax.taxPercentage,
      taxLines: copyTaxLines(tax.taxLines),
      taxLineNames: added.map((line) => line.view),
    };
  }

  private async prepareUpdate(
    m: EntityManager,
    userId: string,
    snapshot: Snapshot,
    row: ManageCategoryRow,
  ): Promise<UpdateCategoryPreview> {
    const category = this.resolve(snapshot, row.category);
    const currentName = snapshot.qualified.get(category.id) ?? category.name;
    const currentType = categoryTypeOf(category);
    const currentParent = category.parentId
      ? (snapshot.byId.get(category.parentId) ?? null)
      : null;
    const preview: UpdateCategoryPreview = {
      type: "update_category",
      categoryId: category.id,
      currentName,
      currentParentName: currentParent
        ? (snapshot.qualified.get(currentParent.id) ?? currentParent.name)
        : null,
      currentParentId: category.parentId,
      currentLeafName: category.name,
      currentType,
    };

    // Where the category ends up, and so its type and its siblings.
    let parent = currentParent;
    if (row.parent !== undefined) {
      parent =
        clean(row.parent) === "" ? null : this.resolve(snapshot, row.parent);
      if (parent) this.assertNotInSubtree(snapshot, category, parent);
      if ((parent?.id ?? null) !== category.parentId) {
        preview.parentId = parent?.id ?? null;
        preview.parentName = parent
          ? (snapshot.qualified.get(parent.id) ?? parent.name)
          : null;
      }
    }
    const moved = preview.parentId !== undefined;
    let finalType = currentType;
    if (parent) {
      // A subcategory has its parent's type: a moved one takes it, and one
      // that stays keeps its own (the write's rule, INV-CATEGORY-003).
      const parentType = this.childType(row.type, parent);
      if (moved) finalType = parentType;
    } else if (row.type !== undefined) {
      finalType = row.type;
    }
    if (finalType !== currentType) {
      preview.categoryType = finalType;
      // The whole subtree takes the new type (INV-CATEGORY-003), and loses a
      // mark or treatment that type does not take: the card says how many.
      const below = this.descendantIds(snapshot, category.id);
      if (below.length > 0) {
        preview.subcategoriesRetyped = below.length;
        preview.retypedDescendantIds = below;
      }
    }
    const retypedOrMoved = moved || finalType !== currentType;

    if (row.newName !== undefined) {
      const name = this.cleanName(row.newName);
      if (name !== category.name) preview.name = name;
    }
    const finalName = preview.name ?? category.name;
    if (
      moved ||
      (preview.name !== undefined &&
        preview.name.toLowerCase() !== category.name.toLowerCase())
    ) {
      this.assertNameFree(snapshot, parent?.id ?? null, finalName, category.id);
    }

    const description = cleanOptional(row.description);
    if (description !== undefined && description !== category.description) {
      preview.description = description;
    }
    const color = this.cleanColor(row.color);
    if (
      color !== undefined &&
      color?.toLowerCase() !== category.color?.toLowerCase()
    ) {
      preview.color = color;
    }
    const icon = cleanOptional(row.icon);
    if (icon !== undefined && icon !== category.icon) preview.icon = icon;
    if (row.autoSign !== undefined && row.autoSign !== category.autoSign) {
      preview.autoSign = row.autoSign;
    }
    if (row.group !== undefined) {
      const group = await this.resolveGroup(m, userId, row.group);
      if ((group?.id ?? null) !== category.categoryGroupId) {
        preview.categoryGroupId = group?.id ?? null;
        preview.groupName = group?.name ?? null;
      }
    }
    this.applyBudgetMark(preview, category, row, finalType, retypedOrMoved);
    const abbreviation = cleanOptional(row.abbreviation);
    if (abbreviation !== undefined && abbreviation !== category.abbreviation) {
      if (abbreviation !== null) {
        await assertAbbreviationFree(m, userId, abbreviation, category.id);
      }
      preview.abbreviation = abbreviation;
    }
    await applyTaxEdit(m, userId, preview, category, row, finalType, {
      retypedOrMoved,
      name: currentName,
    });
    if (row.applyTaxToDescendants) preview.applyTaxToDescendants = true;

    const changed = Object.keys(preview).some(
      (key) =>
        ![
          "type",
          "categoryId",
          "currentName",
          "currentParentName",
          "currentParentId",
          "currentLeafName",
          "retypedDescendantIds",
          "currentType",
        ].includes(key),
    );
    if (!changed) {
      throw new BadRequestException(
        tr(
          "errors.categories.noChange",
          `The category "${currentName}" already has these values: give a change that differs.`,
          { name: currentName },
        ),
      );
    }
    return preview;
  }

  /**
   * The budget mark the edit leaves (CT-1): one the final type does not
   * take is refused, and a stored one a move or a type change leaves unfit is
   * shown cleared, as the write clears it.
   */
  private applyBudgetMark(
    preview: UpdateCategoryPreview,
    category: Category,
    row: ManageCategoryRow,
    finalType: CategoryType,
    retypedOrMoved: boolean,
  ): void {
    if (row.markAs !== undefined) {
      const mark = row.markAs === "" ? null : row.markAs;
      if (mark) assertBudgetMarkFits(mark, finalType);
      if (mark !== category.budgetMark) preview.budgetMark = mark;
      return;
    }
    if (
      retypedOrMoved &&
      category.budgetMark &&
      !budgetMarkFits(category.budgetMark, finalType)
    ) {
      preview.budgetMark = null;
    }
  }

  private async prepareDelete(
    userId: string,
    row: ManageCategoryRow,
  ): Promise<DeleteCategoryPreview> {
    const { category, name, target, targetName } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const snapshot = await this.snapshot(m, userId);
        const found = this.resolve(snapshot, row.category);
        const children = await m
          .getRepository(Category)
          .count({ where: { userId, parentId: found.id } });
        if (children > 0) {
          throw new BadRequestException(
            tr(
              "errors.categories.hasSubcategories",
              "Cannot delete category with subcategories. Delete or reassign subcategories first.",
            ),
          );
        }
        let to: string | null | undefined;
        let toName: string | null = null;
        if (row.reassignTo !== undefined) {
          const reassign = this.resolveReassignTarget(snapshot, row.reassignTo);
          if (reassign && reassign.id === found.id) {
            throw new BadRequestException(
              tr(
                "errors.categories.reassignToSelf",
                "Cannot reassign a category's rows to the category being deleted",
              ),
            );
          }
          to = reassign?.id ?? null;
          toName = reassign
            ? (snapshot.qualified.get(reassign.id) ?? reassign.name)
            : null;
        }
        return {
          category: found,
          name: snapshot.qualified.get(found.id) ?? found.name,
          target: to,
          targetName: toName,
        };
      },
    );
    const usage = await this.categoriesService.getUsage(userId, category.id);
    // Records no reassign moves (a budget, a rule, a saved report) refuse the
    // delete whatever the target, so they are named first: asking for a
    // reassignTo that cannot help would cost the model a round.
    if (usage.count > usage.movableCount) {
      const count = usage.count - usage.movableCount;
      throw new ConflictException(
        tr(
          "errors.categories.deleteUsedBeyondReassign",
          `"${name}" is still used by ${count} record(s) a reassign does not move, such as a budget, a rule or a saved report. Remove those first.`,
          { name, count },
        ),
      );
    }
    if (target === undefined) {
      // A plain delete refuses while it would move anything, the investment
      // charges and distributions it would clear included: the card asks
      // where they go rather than clearing them unseen.
      if (usage.movableCount > 0) {
        throw new BadRequestException(
          tr(
            "errors.categories.deleteNeedsReassign",
            `"${name}" is used by ${usage.movableCount} record(s). Give reassignTo (another category, or "Uncategorized") to move them, then delete.`,
            { name, count: usage.movableCount },
          ),
        );
      }
      return {
        type: "delete_category",
        categoryId: category.id,
        name,
        usageCount: 0,
      };
    }
    await this.categoriesService.assertReassignTargetFitsFor(
      userId,
      category.id,
      target,
    );
    return {
      type: "delete_category",
      categoryId: category.id,
      name,
      usageCount: usage.movableCount,
      reassignTo: target ?? REASSIGN_UNCATEGORIZED,
      reassignToName: targetName,
    };
  }

  /** What a preview creates or acts on, for the batch's repeat check. */
  private claimedKeys(preview: CategoryPreview): string[] {
    switch (preview.type) {
      case "create_category":
        return [siblingKey(preview.parentId, preview.name)];
      case "update_category": {
        // A type change re-types every descendant and clears what that type
        // does not take, so it acts on each of them too; a move depends on
        // its new parent's type, which no other row may change meanwhile.
        const keys = [
          `id:${preview.categoryId}`,
          ...(preview.retypedDescendantIds ?? []).map((id) => `id:${id}`),
          ...(preview.parentId ? [`ref:${preview.parentId}`] : []),
        ];
        if (preview.name !== undefined || preview.parentId !== undefined) {
          keys.push(
            siblingKey(
              preview.parentId !== undefined
                ? preview.parentId
                : preview.currentParentId,
              preview.name ?? preview.currentLeafName,
            ),
          );
        }
        return keys;
      }
      case "delete_category":
        return [
          `id:${preview.categoryId}`,
          ...(preview.reassignTo &&
          preview.reassignTo !== REASSIGN_UNCATEGORIZED
            ? [`ref:${preview.reassignTo}`]
            : []),
        ];
    }
  }

  private async snapshot(m: EntityManager, userId: string): Promise<Snapshot> {
    // System categories are not the user's to edit, and are never named.
    const categories = await m
      .getRepository(Category)
      .find({ where: { userId, isSystem: false } });
    return {
      categories,
      qualified: qualifiedNamesById(categories),
      byId: new Map(categories.map((c) => [c.id, c])),
    };
  }

  /** The one category a name names, or a refusal with the candidates. */
  private resolve(snapshot: Snapshot, raw: string): Category {
    const input = raw.trim();
    const [match] = resolveCategoryNamePaths(snapshot.categories, [input]);
    const found = match?.id ? snapshot.byId.get(match.id) : undefined;
    if (found) return found;
    if (match?.failure === "ambiguous") {
      const list = match.candidates.join(", ");
      throw new BadRequestException(
        tr(
          "errors.categories.nameAmbiguous",
          `"${input}" matches several of your categories: ${list}. Use the full name, as "Parent: Child".`,
          { name: input, list },
        ),
      );
    }
    const suggestion = formatDidYouMean(
      suggestQualifiedCategoryNames(snapshot.categories, input),
    );
    throw new NotFoundException(
      tr(
        "errors.categories.unknownName",
        `You have no category named "${input}".${suggestion}`,
        { name: input, suggestion },
      ),
    );
  }

  /** A delete's target: a category, or null for Uncategorized. */
  private resolveReassignTarget(
    snapshot: Snapshot,
    raw: string,
  ): Category | null {
    const text = raw.trim();
    const [match] = resolveCategoryNamePaths(snapshot.categories, [text]);
    if (!match?.id && text.toLowerCase() === REASSIGN_UNCATEGORIZED) {
      return null;
    }
    return this.resolve(snapshot, text);
  }

  /** A subcategory's type is its parent's; a request naming another is refused. */
  private childType(
    requested: CategoryType | undefined,
    parent: Category,
  ): CategoryType {
    const parentType = categoryTypeOf(parent);
    if (requested !== undefined && requested !== parentType) {
      throw new BadRequestException(
        tr(
          "errors.categories.childTypeMismatch",
          "A subcategory has the type of its parent, {{ parent }} ({{ type }})",
          { parent: parent.name, type: parentType },
        ),
      );
    }
    return parentType;
  }

  /** The categories below `id`, at any depth. */
  private descendantIds(snapshot: Snapshot, id: string): string[] {
    const below = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const c of snapshot.categories) {
        if (c.parentId && below.has(c.parentId) && !below.has(c.id)) {
          below.add(c.id);
          grew = true;
        }
      }
    }
    below.delete(id);
    return [...below];
  }

  /** A category cannot move under itself or one of its own subcategories. */
  private assertNotInSubtree(
    snapshot: Snapshot,
    category: Category,
    parent: Category,
  ): void {
    let current: Category | undefined = parent;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      if (current.id === category.id) {
        throw new BadRequestException(
          parent.id === category.id
            ? tr(
                "errors.categories.selfParent",
                "Category cannot be its own parent",
              )
            : tr(
                "errors.categories.circularParent",
                "Circular parent reference detected",
              ),
        );
      }
      seen.add(current.id);
      current = current.parentId
        ? snapshot.byId.get(current.parentId)
        : undefined;
    }
  }

  /**
   * No sibling already has the name, ignoring case: two would share one
   * "Parent: Child" name, which no tool could tell apart again.
   */
  private assertNameFree(
    snapshot: Snapshot,
    parentId: string | null,
    name: string,
    exceptId?: string,
  ): void {
    const taken = snapshot.categories.some(
      (c) =>
        c.id !== exceptId &&
        (c.parentId ?? null) === parentId &&
        c.name.toLowerCase() === name.toLowerCase(),
    );
    if (!taken) return;
    if (parentId === null) {
      throw new ConflictException(
        tr(
          "errors.categories.nameTaken",
          `A top-level category named "${name}" already exists.`,
          { name },
        ),
      );
    }
    const parent = snapshot.qualified.get(parentId) ?? "";
    throw new ConflictException(
      tr(
        "errors.categories.nameTakenUnderParent",
        `${parent} already has a subcategory named "${name}".`,
        { name, parent },
      ),
    );
  }

  /** undefined: not given; null: an empty string; else the user's group of that name. */
  private async resolveGroup(
    m: EntityManager,
    userId: string,
    raw: string | undefined,
  ): Promise<CategoryGroup | null | undefined> {
    if (raw === undefined) return undefined;
    const name = clean(raw);
    if (name === "") return null;
    const groups = await m
      .getRepository(CategoryGroup)
      .find({ where: { userId } });
    const found = groups.find(
      (g) => g.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (found) return found;
    const suggestion = didYouMean(
      name,
      groups.map((g) => g.name),
    );
    throw new NotFoundException(
      tr(
        "errors.categoryGroups.unknownToolName",
        `You have no category group named "${name}".${suggestion}`,
        { name, suggestion },
      ),
    );
  }

  private cleanName(raw: string): string {
    const name = clean(raw);
    if (!name) {
      throw new BadRequestException(
        tr("errors.categories.nameRequired", "A category needs a name."),
      );
    }
    // A name holding the separator would read as "Parent: Child" and could
    // never be told from a real subcategory again; a parent is `parent`.
    if (name.includes(":")) {
      throw new BadRequestException(
        tr(
          "errors.categories.nameHasSeparator",
          `A category name cannot contain ":". To put "${name}" under another category, give the new name alone and the parent in parent.`,
          { name },
        ),
      );
    }
    if (name.length > CATEGORY_NAME_MAX) {
      throw new BadRequestException(
        tr(
          "errors.categories.nameTooLong",
          `A category name is at most ${CATEGORY_NAME_MAX} characters.`,
          { max: CATEGORY_NAME_MAX },
        ),
      );
    }
    return name;
  }

  /** undefined: not given; null: cleared; else a validated #RRGGBB. */
  private cleanColor(raw: string | undefined): string | null | undefined {
    if (raw === undefined) return undefined;
    const color = raw.trim();
    if (color === "") return null;
    if (!HEX_COLOR.test(color)) {
      throw new BadRequestException(
        tr(
          "errors.categories.invalidColor",
          `"${color}" is not a colour: use #RRGGBB, for example #FF5733.`,
          { color },
        ),
      );
    }
    return color;
  }
}

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { tr } from "../i18n/translate";
import { withScopedDb } from "../common/db/scoped-db";
import { sanitizeHtmlString } from "../common/decorators/sanitize-html.decorator";
import { didYouMean, formatDidYouMean } from "../common/name-suggestions.util";
import { BulkCreateSkip, bulkSkipReason } from "../common/bulk-create.types";
import type {
  AiActionPreviewRow,
  BatchCategoryRow,
  CategoryTaxLinePreview,
} from "../ai/actions/ai-action.types";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  resolveTaxFormByName,
  resolveTaxFormLine,
  taxFormLinesOf,
} from "../tax-forms/tax-form-name-resolution";
import { taxLineLabel } from "../tax-forms/tax-form-tool.types";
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
  CategoryTaxFields,
  EMPTY_TAX_FIELDS,
  assertAbbreviationFree,
  assertBudgetMarkFits,
  normalizeOptionalText,
  resolveCategoryTaxFields,
  withoutUnfitTreatment,
} from "./category-classification";
import { budgetMarkFits } from "./category-tax.types";
import {
  CategoryTaxLineRef,
  MAX_CATEGORY_TAX_LINES,
  copyTaxLines,
  sameTaxLines,
  taxLineKey,
} from "./category-tax-line.types";
import { loadCategoryTaxLines } from "./category-tax-lines";
import {
  CATEGORY_NAME_MAX,
  CategoryPreview,
  CreateCategoryPreview,
  DeleteCategoryPreview,
  ManageCategoryOperation,
  ManageCategoryRow,
  ManageCategoryTaxLineInput,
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

/** Text as the REST DTOs store it: angle brackets stripped, trimmed. */
function clean(raw: string): string {
  return sanitizeHtmlString(raw).trim();
}

/**
 * As the DTOs store optional text: markup stripped, trimmed, and an empty
 * string is null (a clear); undefined is "not given".
 */
function cleanOptional(raw: string | undefined): string | null | undefined {
  return raw === undefined
    ? undefined
    : normalizeOptionalText(sanitizeHtmlString(raw));
}

/**
 * Whether a batch row's claim collides with an earlier row's: the same
 * category acted on (`id:`), the same sibling name given (`name:`), or a
 * category one row acts on that another row's delete moves its records to
 * (`ref:`, which any number of deletes may share).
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

/** A tax form line resolved from a model's names. */
interface ResolvedTaxLine {
  ref: CategoryTaxLineRef;
  view: CategoryTaxLinePreview;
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
    const added = await this.resolveTaxLines(m, userId, row.addTaxLines ?? []);
    const lines = this.appendTaxLines([], added, name);
    const tax = await resolveCategoryTaxFields(
      m,
      userId,
      EMPTY_TAX_FIELDS,
      {
        taxInclude: row.taxInclude,
        taxTreatment: row.taxTreatment === "" ? null : row.taxTreatment,
        taxPercentage: row.taxPercentage,
        ...(row.addTaxLines !== undefined ? { taxLines: lines } : {}),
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
      const below = this.descendantCount(snapshot, category.id);
      if (below > 0) preview.subcategoriesRetyped = below;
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
    await this.applyTax(m, userId, preview, category, row, finalType, {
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

  /**
   * The tax fields after the edit, worked out by the write's own
   * `resolveCategoryTaxFields` from the stored ones, with the tax form lines
   * added and removed. Only what changes is set on the preview; an edit of
   * the lines signs the list it read.
   */
  private async applyTax(
    m: EntityManager,
    userId: string,
    preview: UpdateCategoryPreview,
    category: Category,
    row: ManageCategoryRow,
    finalType: CategoryType,
    context: { retypedOrMoved: boolean; name: string },
  ): Promise<void> {
    const stored =
      (await loadCategoryTaxLines(m, userId, [category.id])).get(category.id) ??
      [];
    const current: CategoryTaxFields = {
      taxInclude: category.taxInclude,
      taxTreatment: category.taxTreatment,
      taxPercentage: category.taxPercentage,
      taxLines: copyTaxLines(stored),
    };
    const editsLines =
      row.addTaxLines !== undefined || row.removeTaxLines !== undefined;
    let lines = copyTaxLines(stored);
    const removed: CategoryTaxLinePreview[] = [];
    let added: ResolvedTaxLine[] = [];
    if (editsLines) {
      const names = await this.taxFormNames(m, userId);
      for (const input of row.removeTaxLines ?? []) {
        const match = await this.matchTaxLines(m, userId, input);
        const kept = lines.filter((line) => !match(line));
        if (kept.length === lines.length) {
          throw new BadRequestException(
            tr(
              "errors.categories.taxLineNotOnCategory",
              `"${context.name}" is not reported on ${this.describeInput(input)}.`,
              { name: context.name, line: this.describeInput(input) },
            ),
          );
        }
        removed.push(
          ...lines.filter(match).map((line) => this.viewOf(line, names)),
        );
        lines = kept;
      }
      added = await this.resolveTaxLines(m, userId, row.addTaxLines ?? []);
      lines = this.appendTaxLines(lines, added, context.name);
    }
    const resolved = await resolveCategoryTaxFields(
      m,
      userId,
      current,
      {
        taxInclude: row.taxInclude,
        taxTreatment: row.taxTreatment === "" ? null : row.taxTreatment,
        taxPercentage: row.taxPercentage,
        ...(editsLines ? { taxLines: lines } : {}),
      },
      finalType,
      { retypedOrMoved: context.retypedOrMoved },
    );
    // A stored treatment a move or a type change leaves unfit is cleared by
    // the write, with its percentage (`clearUnfitTaxTreatments`).
    const next = withoutUnfitTreatment(resolved, finalType);
    if (next.taxInclude !== current.taxInclude) {
      preview.taxInclude = next.taxInclude;
    }
    if (next.taxTreatment !== current.taxTreatment) {
      preview.taxTreatment = next.taxTreatment;
    }
    if (next.taxPercentage !== current.taxPercentage) {
      preview.taxPercentage = next.taxPercentage;
    }
    if (!sameTaxLines(next.taxLines, current.taxLines)) {
      const names = await this.taxFormNames(m, userId);
      preview.taxLines = copyTaxLines(next.taxLines);
      preview.expectedTaxLines = copyTaxLines(current.taxLines);
      preview.taxLineNames = next.taxLines.map((line) =>
        this.viewOf(line, names),
      );
      if (added.length > 0) preview.addedTaxLines = added.map((l) => l.view);
      if (removed.length > 0) preview.removedTaxLines = removed;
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
    if (target === undefined) {
      // A plain delete refuses while anything uses the category, except the
      // investment charges and distributions it would clear: the card asks
      // where they go rather than clearing them unseen.
      if (usage.count > 0) {
        throw new BadRequestException(
          tr(
            "errors.categories.deleteNeedsReassign",
            `"${name}" is used by ${usage.count} record(s). Give reassignTo (another category, or "Uncategorized") to move them, then delete.`,
            { name, count: usage.count },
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
        const keys = [`id:${preview.categoryId}`];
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

  /** How many categories sit below `id`, at any depth. */
  private descendantCount(snapshot: Snapshot, id: string): number {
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
    return below.size - 1;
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

  /** Each line a model named, resolved to the user's form and line. */
  private async resolveTaxLines(
    m: EntityManager,
    userId: string,
    inputs: readonly ManageCategoryTaxLineInput[],
  ): Promise<ResolvedTaxLine[]> {
    const resolved: ResolvedTaxLine[] = [];
    for (const input of inputs) {
      const form = await resolveTaxFormByName(m, userId, input.form);
      const line =
        input.line !== undefined && clean(input.line) !== ""
          ? resolveTaxFormLine(form, await taxFormLinesOf(m, form), input.line)
          : null;
      const copy = cleanOptional(input.copy) ?? null;
      resolved.push({
        ref: {
          taxFormId: form.id,
          taxFormLineId: line?.id ?? null,
          taxFormCopy: copy,
        },
        view: {
          form: form.name,
          line: line ? taxLineLabel(line.lineNumber, line.name) : null,
          copy,
        },
      });
    }
    return resolved;
  }

  /**
   * Which stored links a remove entry names: its form, and its line and copy
   * when given (a form alone names every link to the form).
   */
  private async matchTaxLines(
    m: EntityManager,
    userId: string,
    input: ManageCategoryTaxLineInput,
  ): Promise<(line: CategoryTaxLineRef) => boolean> {
    const form = await resolveTaxFormByName(m, userId, input.form);
    const line =
      input.line !== undefined && clean(input.line) !== ""
        ? resolveTaxFormLine(form, await taxFormLinesOf(m, form), input.line)
        : null;
    const copy = cleanOptional(input.copy);
    return (stored) =>
      stored.taxFormId === form.id &&
      (line === null || stored.taxFormLineId === line.id) &&
      (copy === undefined || stored.taxFormCopy === copy);
  }

  /** `lines` with `added` after them, refusing a link already there and too many. */
  private appendTaxLines(
    lines: readonly CategoryTaxLineRef[],
    added: readonly ResolvedTaxLine[],
    name: string,
  ): CategoryTaxLineRef[] {
    const next = copyTaxLines(lines);
    const keys = new Set(next.map(taxLineKey));
    for (const { ref, view } of added) {
      const key = taxLineKey(ref);
      if (keys.has(key)) {
        const line = this.describeView(view);
        throw new BadRequestException(
          tr(
            "errors.categories.taxLineAlreadyOnCategory",
            `"${name}" is already reported on ${line}.`,
            { name, line },
          ),
        );
      }
      keys.add(key);
      next.push({ ...ref });
    }
    if (next.length > MAX_CATEGORY_TAX_LINES) {
      throw new BadRequestException(
        tr(
          "errors.categories.tooManyTaxLines",
          `A category is reported on at most ${MAX_CATEGORY_TAX_LINES} tax form lines.`,
          { max: MAX_CATEGORY_TAX_LINES },
        ),
      );
    }
    return next;
  }

  /** The user's form names and line labels by id, for the card. */
  private async taxFormNames(
    m: EntityManager,
    userId: string,
  ): Promise<{ forms: Map<string, string>; lines: Map<string, string> }> {
    const forms = await m.getRepository(TaxForm).find({ where: { userId } });
    const lines = await m
      .getRepository(TaxFormLine)
      .find({ where: { userId } });
    return {
      forms: new Map(forms.map((f) => [f.id, f.name])),
      lines: new Map(
        lines.map((l) => [l.id, taxLineLabel(l.lineNumber, l.name)]),
      ),
    };
  }

  private viewOf(
    line: CategoryTaxLineRef,
    names: { forms: Map<string, string>; lines: Map<string, string> },
  ): CategoryTaxLinePreview {
    return {
      form: names.forms.get(line.taxFormId) ?? "",
      line: line.taxFormLineId
        ? (names.lines.get(line.taxFormLineId) ?? null)
        : null,
      copy: line.taxFormCopy,
    };
  }

  /** A line as an error message names it, in the words the model used. */
  private describeInput(input: ManageCategoryTaxLineInput): string {
    return this.describeView({
      form: clean(input.form),
      line: input.line ? clean(input.line) : null,
      copy: input.copy ? clean(input.copy) : null,
    });
  }

  private describeView(view: CategoryTaxLinePreview): string {
    const where = view.line ? `${view.form} ${view.line}` : view.form;
    return view.copy ? `${where} (${view.copy})` : where;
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

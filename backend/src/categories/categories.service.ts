import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from "@nestjs/common";
import { I18nService } from "nestjs-i18n";
import { tr, translateInLocale } from "../i18n/translate";
import {
  type ClearedDescendantValue,
  categoryAttributeSnapshot,
} from "./category-undo-snapshot";
import { resolveUserEmailLocale } from "../i18n/resolve-user-email-locale";
import { IsNull, DataSource, EntityManager } from "typeorm";
import { Category } from "./entities/category.entity";
import { CategoryGroup } from "./entities/category-group.entity";
import {
  NO_CATEGORY_GROUP,
  NO_CATEGORY_GROUP_LABEL,
} from "../reports/category-group-scope";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import { Tag } from "../tags/entities/tag.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  defaultCategoryNameKey,
  defaultSubcategoryNameKey,
} from "./default-category-i18n";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Payee } from "../payees/entities/payee.entity";
import { CreateCategoryDto } from "./dto/create-category.dto";
import { UpdateCategoryDto } from "./dto/update-category.dto";
import { ActionHistoryService } from "../action-history/action-history.service";
import { toCountMap } from "../common/count-map.util";
import { getDefaultCategories } from "./country-category-additions";
import { isSupportedLocale } from "../i18n/config";
import { ImportDefaultsDto } from "./dto/import-defaults.dto";
import { withScopedDb } from "../common/db/scoped-db";
import { returnedRows } from "../common/db/query-result";
import { assertReconciledRowsMatchingMutable } from "../transactions/reconciled-lock.util";
import {
  hasMovedRows,
  MovedCategoryRows,
  moveDeletedCategoryPlanKinds,
  noMovedRows,
  targetTakesPlanKinds,
} from "./category-moved-rows";
import { refuseDelegateDeleteOfPlanReference } from "../retirement-plans/retirement-plan-delegate-deletes";
import {
  investmentCategoryHolders,
  moveInvestmentCategories,
} from "../securities/investment-charge-lines";
import {
  recordInUseException,
  recordInUseSummary,
} from "../common/helpers/record-in-use";
import { UNCATEGORIZED } from "./dto/remove-category-query.dto";
import {
  countCategoryUsage,
  findCategoryReferences,
} from "./category-references";
import { qualifiedCategoryName } from "./category-name.util";
import { searchIncludes } from "../common/helpers/search-match";
import {
  lockAbbreviationNamespace,
  lockCategoryOwnerExclusive,
  lockCategoryOwnerShared,
} from "../common/db/locks";
import {
  categoryFits,
  fitCategory,
  transferCategoryRefusal,
} from "./category-fit";
import {
  CategoryType,
  categoryTypeOf,
  isExpenseCategory,
  isIncomeCategory,
  isTransferCategory,
} from "./category-type.util";
import {
  ABBREVIATION_UNIQUE_INDEX,
  CATEGORY_ABBREVIATION_TAKEN,
  ClearedCategoryValue,
  type ClearedCategoryValueRecord,
  publicClearedValues,
  withClearedLinkTreatments,
  abbreviationConflict,
  assertAbbreviationFree,
  assertBudgetMarkFits,
  assertCategoryGroupOwned,
  clearUnfitBudgetMarks,
  clearUnfitTaxTreatments,
  applyTaxToDescendants,
  resolveCategoryTaxFields,
  keepStoredLinkFields,
  EMPTY_TAX_FIELDS,
  type CategoryTaxFields,
  type DescendantTaxFields,
  type TaxAppliedToDescendants,
  isUniqueViolationOf,
  normalizeAbbreviation,
} from "./category-classification";
import {
  type CategoryTaxLineInput,
  type CategoryTaxLineRef,
  copyTaxLines,
  normalizeTaxLines,
  sameTaxLines,
} from "./category-tax-line.types";
import {
  linkedPayeeNames,
  loadCategoryTaxLines,
  replaceCategoryTaxLines,
} from "./category-tax-lines";
import {
  EffectiveCategoryValues,
  loadCategoryAncestry,
  loadCategoryEffectiveSources,
  loadCategoryGroupNames,
  resolveEffectiveCategoryValues,
} from "./category-effective.util";
import {
  budgetMarkFits,
  type BudgetMark,
  type TaxTreatment,
} from "./category-tax.types";
import {
  abbreviationTaken,
  isAbbreviationNamespaceViolation,
} from "../common/abbreviation-namespace";

/** A category as the single-category read answers it. */
export type CategoryWithInherited = Category & {
  effectiveColor: string | null;
  effectiveIcon: string | null;
  effectiveAutoSign: boolean;
};

/** The tax fields of a stored category, its tax form lines included. */
function taxFieldsOf(category: Category): CategoryTaxFields {
  return {
    taxInclude: category.taxInclude,
    taxTreatment: category.taxTreatment,
    taxPercentage: category.taxPercentage,
    taxLines: copyTaxLines(category.taxLines),
  };
}

/**
 * The tax columns a create sets: those that differ from a category with
 * none. The tax form lines are rows of their own, written after the INSERT.
 */
function changedTaxColumns(
  tax: CategoryTaxFields,
): Partial<Pick<Category, "taxInclude" | "taxTreatment" | "taxPercentage">> {
  return {
    ...(tax.taxInclude !== EMPTY_TAX_FIELDS.taxInclude && {
      taxInclude: tax.taxInclude,
    }),
    ...(tax.taxTreatment !== null && { taxTreatment: tax.taxTreatment }),
    ...(tax.taxPercentage !== null && { taxPercentage: tax.taxPercentage }),
  };
}

/** One tax form line of a category as the LLM tools read it: names, never ids. */
export interface LlmCategoryTaxLine {
  form: string | null;
  /** "<line number> <line name>", or the name when the line has no number. */
  line: string | null;
  copy: string | null;
  /**
   * The tags the line requires (issue #3021): the category counts on it only
   * for a transaction or split line carrying any of them; empty counts every
   * row.
   */
  requiredTags: string[];
}

/** A category's tax reporting as the LLM tools read it: names, never ids. */
export interface LlmCategoryTax {
  include: boolean;
  treatment: TaxTreatment | null;
  percentage: number | null;
  /** Every tax form line the category is reported on, in order (issue #3016). */
  lines: LlmCategoryTaxLine[];
}

@Injectable()
export class CategoriesService {
  constructor(
    private dataSource: DataSource,
    private actionHistoryService: ActionHistoryService,
    private readonly i18n: I18nService,
  ) {}

  /** A subcategory has its parent's type; a request naming another is refused. */
  private assertChildTypeMatches(
    requested: CategoryType | undefined,
    parentType: CategoryType,
    parentName: string,
  ): void {
    if (requested !== undefined && requested !== parentType) {
      throw new BadRequestException(
        tr(
          "errors.categories.childTypeMismatch",
          "A subcategory has the type of its parent, {{ parent }} ({{ type }})",
          { parent: parentName, type: parentType },
        ),
      );
    }
  }

  /**
   * `options.beforeWrite` runs on the write's own manager before the INSERT:
   * a caller that authorized the create in another transaction (the joint
   * grantee path) re-asserts that authority there, so a revoke that committed
   * in between refuses the create instead of landing it (INV-DELEGATION-001).
   * The parent is read after it, in the same transaction, so a caller whose
   * authority is gone learns nothing about the parent it named.
   */
  async create(
    userId: string,
    createCategoryDto: CreateCategoryDto,
    options?: { beforeWrite?: (m: EntityManager) => Promise<void> },
  ): Promise<Category> {
    const {
      type: requestedType,
      categoryGroupId,
      budgetMark,
      abbreviation: requestedAbbreviation,
      taxInclude,
      taxTreatment,
      taxPercentage,
      taxLines,
      ...rest
    } = createCategoryDto;
    const abbreviation = normalizeAbbreviation(requestedAbbreviation) ?? null;

    const saved = await withScopedDb(this.dataSource, async (m) => {
      // Before any other lock: the namespace trigger takes it too (PAYEE-ABBR-1).
      if (abbreviation !== null) await lockAbbreviationNamespace(m, userId);
      if (options?.beforeWrite) await options.beforeWrite(m);
      let type: CategoryType = requestedType ?? "expense";
      if (createCategoryDto.parentId) {
        // Joins this transaction: the nested withScopedDb is joined.
        const parent = await this.findOneRow(
          userId,
          createCategoryDto.parentId,
        );
        const parentType = categoryTypeOf(parent);
        this.assertChildTypeMatches(requestedType, parentType, parent.name);
        type = parentType;
      }
      // Group, mark and abbreviation are refused here, before the INSERT
      // (CT-1, CT-5); the composite foreign key and the unique index hold
      // the same rules against a race.
      if (categoryGroupId) {
        await assertCategoryGroupOwned(m, userId, categoryGroupId);
      }
      if (budgetMark) assertBudgetMarkFits(budgetMark, type);
      if (abbreviation !== null) {
        await assertAbbreviationFree(m, userId, abbreviation);
      }
      // The tax fields are checked against the type this create gives the
      // category (CT-1 to CT-3); each line must belong to its form (CT-2).
      const tax = await resolveCategoryTaxFields(
        m,
        userId,
        EMPTY_TAX_FIELDS,
        { taxInclude, taxTreatment, taxPercentage, taxLines },
        type,
      );
      const repo = m.getRepository(Category);
      const category = repo.create({
        ...rest,
        ...changedTaxColumns(tax),
        ...(categoryGroupId && { categoryGroupId }),
        ...(budgetMark && { budgetMark }),
        ...(abbreviation !== null && { abbreviation }),
        categoryType: type,
        userId,
      });
      const created = await this.saveCategory(
        () => repo.save(category),
        abbreviation,
      );
      await replaceCategoryTaxLines(m, userId, [
        { categoryId: created.id, lines: tax.taxLines },
      ]);
      created.taxLines = tax.taxLines;
      return created;
    });

    this.actionHistoryService.record(userId, {
      entityType: "category",
      entityId: saved.id,
      action: "create",
      afterData: {
        id: saved.id,
        name: saved.name,
        description: saved.description,
        icon: saved.icon,
        color: saved.color,
        categoryType: saved.categoryType,
        autoSign: saved.autoSign,
        parentId: saved.parentId,
        isSystem: saved.isSystem,
        ...categoryAttributeSnapshot(saved),
      },
      description: `Created category "${saved.name}"`,
      descriptionKey: "createdCategory",
      descriptionParams: { name: saved.name },
    });
    return saved;
  }

  /**
   * Save a category on the write's manager; a concurrent write of the same
   * abbreviation loses on the partial unique index (CT-5) and is answered
   * with the same 409 the pre-check gives.
   */
  private async saveCategory<T>(
    save: () => Promise<T>,
    abbreviation: string | null,
  ): Promise<T> {
    try {
      return await save();
    } catch (error) {
      if (
        abbreviation !== null &&
        isUniqueViolationOf(error, ABBREVIATION_UNIQUE_INDEX)
      ) {
        throw abbreviationConflict(abbreviation);
      }
      // A payee took the code between the pre-check and the write
      // (PAYEE-ABBR-1): the namespace trigger refused it.
      if (abbreviation !== null && isAbbreviationNamespaceViolation(error)) {
        throw abbreviationTaken(
          CATEGORY_ABBREVIATION_TAKEN,
          abbreviation,
          null,
        );
      }
      throw error;
    }
  }

  /**
   * Resolve the attributes a category inherits from its ancestors. Colour and
   * icon follow the same rule -- a category's own value wins, otherwise the
   * nearest ancestor that sets one -- so they are resolved in one traversal
   * rather than in two that could disagree about what "nearest" means.
   */
  private resolveInheritedAttributes<
    T extends {
      id: string;
      parentId: string | null;
      color: string | null;
      icon: string | null;
    },
  >(
    categories: T[],
  ): (T & { effectiveColor: string | null; effectiveIcon: string | null })[] {
    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const resolved = new Map<string, string | null>();

    /** Nearest set value of `attribute`, walking up from `cat`. */
    const inherit = (cat: T, attribute: "color" | "icon"): string | null => {
      const key = `${attribute}:${cat.id}`;
      if (resolved.has(key)) {
        return resolved.get(key)!;
      }
      const own = cat[attribute];
      if (own !== null) {
        resolved.set(key, own);
        return own;
      }
      if (cat.parentId) {
        const parent = categoryMap.get(cat.parentId);
        if (parent) {
          const inherited = inherit(parent, attribute);
          resolved.set(key, inherited);
          return inherited;
        }
      }
      resolved.set(key, null);
      return null;
    };

    return categories.map((cat) => ({
      ...cat,
      effectiveColor: inherit(cat, "color"),
      effectiveIcon: inherit(cat, "icon"),
    }));
  }

  /**
   * Effective auto-sign per category: a category's own explicit value wins;
   * otherwise the nearest ancestor's explicit value; a root with none behaves
   * as on. Unlike the type, a category's own `autoSign` is never rewritten to
   * match an ancestor -- only this computed value is inherited.
   */
  private resolveEffectiveAutoSign<
    T extends { id: string; parentId: string | null; autoSign: boolean | null },
  >(categories: T[]): (T & { effectiveAutoSign: boolean })[] {
    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const resolved = new Map<string, boolean>();

    const resolve = (cat: T): boolean => {
      if (resolved.has(cat.id)) return resolved.get(cat.id)!;
      if (cat.autoSign !== null) {
        resolved.set(cat.id, cat.autoSign);
        return cat.autoSign;
      }
      if (cat.parentId) {
        const parent = categoryMap.get(cat.parentId);
        if (parent) {
          const value = resolve(parent);
          resolved.set(cat.id, value);
          return value;
        }
      }
      resolved.set(cat.id, true);
      return true;
    };

    return categories.map((cat) => ({
      ...cat,
      effectiveAutoSign: resolve(cat),
    }));
  }

  async findAll(
    userId: string,
    includeSystem = false,
    // The usage counts cost a query per reference kind; only the list pages
    // that show them ask (`GET /categories?usage=true`).
    options: { withUsage?: boolean } = {},
  ): Promise<
    (Category &
      EffectiveCategoryValues & {
        taxLines: CategoryTaxLineRef[];
        transactionCount: number;
        usageCount?: number;
      })[]
  > {
    const categoriesWithCounts = await withScopedDb(
      this.dataSource,
      async (m) => {
        const queryBuilder = m
          .getRepository(Category)
          .createQueryBuilder("category")
          .where("category.userId = :userId", { userId })
          .orderBy("category.name", "ASC");

        if (!includeSystem) {
          queryBuilder.andWhere("category.isSystem = :isSystem", {
            isSystem: false,
          });
        }

        const categories = await queryBuilder.getMany();

        if (categories.length === 0) {
          return [];
        }

        const categoryIds = categories.map((c) => c.id);

        const directCounts = await m
          .getRepository(Transaction)
          .createQueryBuilder("t")
          .select("t.category_id", "categoryId")
          .addSelect("COUNT(t.id)", "count")
          .where("t.user_id = :userId", { userId })
          .andWhere("t.category_id IN (:...categoryIds)", { categoryIds })
          .groupBy("t.category_id")
          .getRawMany();
        const splitCounts = await m
          .getRepository(TransactionSplit)
          .createQueryBuilder("s")
          .innerJoin("s.transaction", "t")
          .select("s.category_id", "categoryId")
          .addSelect("COUNT(s.id)", "count")
          .where("t.user_id = :userId", { userId })
          .andWhere("s.category_id IN (:...categoryIds)", { categoryIds })
          .groupBy("s.category_id")
          .getRawMany();

        const countMap = toCountMap(directCounts, { keyField: "categoryId" });
        toCountMap(splitCounts, { keyField: "categoryId", into: countMap });

        // What the delete refuses for, so the list never reads 0 on a 409.
        const usageMap = options.withUsage
          ? await countCategoryUsage(m, userId)
          : undefined;

        // Effective group and mark: one walk over the list, and one query
        // for the group names only when a category has a group of its own.
        const groupNames = await loadCategoryGroupNames(m, userId, categories);
        const effective = resolveEffectiveCategoryValues(
          categories,
          groupNames,
        );

        const taxLines = await loadCategoryTaxLines(m, userId, categoryIds);

        return categories.map((category) => ({
          ...category,
          taxLines: taxLines.get(category.id) ?? [],
          ...(effective.get(category.id) as EffectiveCategoryValues),
          transactionCount: countMap.get(category.id) || 0,
          ...(usageMap && { usageCount: usageMap.get(category.id) || 0 }),
        }));
      },
    );

    return this.resolveEffectiveAutoSign(
      this.resolveInheritedAttributes(categoriesWithCounts),
    );
  }

  async getTree(
    userId: string,
  ): Promise<(Category & { transactionCount: number })[]> {
    const allCategories = await this.findAll(userId, false);

    const categoryMap = new Map<
      string,
      Category & { children: Category[]; transactionCount: number }
    >();
    const rootCategories: (Category & {
      children: Category[];
      transactionCount: number;
    })[] = [];

    allCategories.forEach((cat) => {
      categoryMap.set(cat.id, { ...cat, children: [] });
    });

    allCategories.forEach((cat) => {
      const category = categoryMap.get(cat.id)!;
      if (cat.parentId) {
        const parent = categoryMap.get(cat.parentId);
        if (parent) {
          parent.children.push(category);
        } else {
          rootCategories.push(category);
        }
      } else {
        rootCategories.push(category);
      }
    });

    return rootCategories;
  }

  /** The income (`true`) or expense (`false`) categories of the person. */
  findByType(userId: string, isIncome: boolean) {
    return this.findByCategoryType(userId, isIncome ? "income" : "expense");
  }

  async findByCategoryType(
    userId: string,
    type: CategoryType,
  ): Promise<
    (Category &
      EffectiveCategoryValues & {
        effectiveColor: string | null;
        effectiveIcon: string | null;
      })[]
  > {
    const { categories, ancestry, groupNames } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const ofType = await m.getRepository(Category).find({
          where: { userId, categoryType: type },
          order: { name: "ASC" },
        });
        // An ancestor may be of another type (a child keeps its type until it
        // or an ancestor moves), so the walk reads the whole tree: one query.
        const tree =
          ofType.length === 0
            ? { sources: [], groupNames: new Map<string, string>() }
            : await loadCategoryEffectiveSources(m, userId);
        return {
          categories: ofType,
          ancestry: tree.sources,
          groupNames: tree.groupNames,
        };
      },
    );
    const effective = resolveEffectiveCategoryValues(ancestry, groupNames);
    return this.resolveInheritedAttributes(categories).map((c) => ({
      ...c,
      ...(effective.get(c.id) as EffectiveCategoryValues),
    }));
  }

  /**
   * LLM-friendly category listing: returns a flat list with parent names so
   * the model can understand hierarchy without parsing nested JSON. Used by
   * both the AI Assistant and the MCP server to keep response shapes in sync.
   *
   * - `type` narrows to income, expense or transfer categories; 'all'
   *   (default) returns every type.
   * - `search` is a case- and punctuation-insensitive substring match on
   *   category name. If the matching category is a subcategory, its parent is
   *   included so the LLM sees the hierarchy context.
   */
  async getLlmCategories(
    userId: string,
    options: {
      type?: CategoryType | "all";
      search?: string;
    } = {},
  ): Promise<{
    categories: Array<{
      id: string;
      name: string;
      parentName: string | null;
      /**
       * The name to use when referring to this category anywhere else --
       * "Business: Cell Phone". A leaf name is not unique (the same chart of
       * accounts commonly has "Cell Phone" under both "Bills" and "Business"),
       * so a tool given `name` alone cannot tell which was meant and now
       * refuses rather than guessing.
       */
      qualifiedName: string;
      /** income, expense or transfer: a Transfer category goes only on a transfer. */
      type: CategoryType;
      transactionCount: number;
      /** The effective group's name (the category's own, else its nearest ancestor's). */
      group: string | null;
      /** True when `group` is an ancestor's, not this category's own. */
      groupInherited: boolean;
      /** The effective budget mark (own, else inherited). */
      budgetMark: BudgetMark | null;
      abbreviation: string | null;
      /** Present only for a category with tax reporting on or a treatment kept. */
      tax?: LlmCategoryTax;
    }>;
    totalCount: number;
  }> {
    const type = options.type ?? "all";
    const search = options.search?.trim();

    const all = await this.findAll(userId, false);
    const byId = new Map(all.map((c) => [c.id, c]));

    let filtered = all;
    if (type !== "all") {
      filtered = filtered.filter((c) => categoryTypeOf(c) === type);
    }

    if (search) {
      const matchIds = new Set(
        filtered.filter((c) => searchIncludes(c.name, search)).map((c) => c.id),
      );
      // Include parents of matched subcategories so hierarchy stays intact.
      for (const id of Array.from(matchIds)) {
        const cat = byId.get(id);
        if (cat?.parentId) matchIds.add(cat.parentId);
      }
      filtered = filtered.filter((c) => matchIds.has(c.id));
    }

    const taxNames = filtered.some((c) => c.taxLines.length > 0)
      ? await this.loadTaxFormNames(
          userId,
          filtered.map((c) => c.taxLines),
        )
      : {
          forms: new Map<string, string>(),
          lines: new Map<string, string>(),
          tags: new Map<string, string>(),
          payees: new Map<string, string>(),
        };

    const categories = filtered
      .map((c) => {
        const parentName = c.parentId
          ? (byId.get(c.parentId)?.name ?? null)
          : null;
        return {
          id: c.id,
          name: c.name,
          parentName,
          qualifiedName: qualifiedCategoryName(c.name, parentName),
          type: categoryTypeOf(c),
          transactionCount: c.transactionCount,
          group: c.effectiveCategoryGroupName,
          groupInherited:
            c.categoryGroupId === null && c.effectiveCategoryGroupId !== null,
          budgetMark: c.effectiveBudgetMark,
          abbreviation: c.abbreviation,
          ...(c.taxInclude || c.taxTreatment || c.taxLines.length > 0
            ? {
                tax: {
                  include: c.taxInclude,
                  treatment: c.taxTreatment,
                  percentage: c.taxPercentage,
                  lines: c.taxLines.map((link) => ({
                    form: taxNames.forms.get(link.taxFormId) ?? null,
                    line: link.taxFormLineId
                      ? (taxNames.lines.get(link.taxFormLineId) ?? null)
                      : null,
                    copy: link.taxFormCopy,
                    requiredTags: link.requiredTagIds
                      .map((tagId) => taxNames.tags.get(tagId))
                      .filter((name): name is string => name !== undefined),
                    // The treatment the line reports under: its own, or the
                    // category's when it holds none (issue #3047).
                    treatment: link.taxTreatment ?? c.taxTreatment,
                    percentage: link.taxTreatment
                      ? link.taxPercentage
                      : c.taxPercentage,
                    ...(link.payeeMode !== "any"
                      ? {
                          payeeMode: link.payeeMode,
                          payees: link.payeeIds
                            .map((payeeId) => taxNames.payees.get(payeeId))
                            .filter(
                              (name): name is string => name !== undefined,
                            ),
                        }
                      : {}),
                  })),
                },
              }
            : {}),
        };
      })
      .sort((a, b) => {
        // Parents first, then children, both alphabetized
        const aKey = a.parentName ?? a.name;
        const bKey = b.parentName ?? b.name;
        if (aKey !== bKey) return aKey.localeCompare(bKey);
        if (a.parentName === null && b.parentName !== null) return -1;
        if (a.parentName !== null && b.parentName === null) return 1;
        return a.name.localeCompare(b.name);
      });

    return {
      categories,
      totalCount: categories.length,
    };
  }

  /**
   * The ids of the category groups a tool names, matched case-insensitively
   * against the user's own (tools take names, never ids). "No group" is the
   * report filter's `none` key, unless the user has a group of that name. An
   * unknown name is refused with that name only: the message lists none of
   * the user's other groups.
   */
  async resolveCategoryGroupNames(
    userId: string,
    names: readonly string[],
  ): Promise<string[]> {
    const groups = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(CategoryGroup).find({ where: { userId } }),
    );
    const byName = new Map(
      groups.map((g) => [g.name.trim().toLowerCase(), g.id]),
    );
    const ids = new Set<string>();
    for (const raw of names) {
      const key = raw.trim().toLowerCase();
      const id =
        byName.get(key) ??
        (key === NO_CATEGORY_GROUP_LABEL.toLowerCase() ||
        key === NO_CATEGORY_GROUP
          ? NO_CATEGORY_GROUP
          : undefined);
      if (!id) {
        const name = raw.trim().slice(0, 100);
        throw new BadRequestException(
          tr(
            "errors.categoryGroups.unknownName",
            `No category group named "${name}". Use a group name list_categories returns, or "No group".`,
            { name },
          ),
        );
      }
      ids.add(id);
    }
    return [...ids];
  }

  /** Form names by id and line labels ("3 Rent") by id, for the LLM shape. */
  private async loadTaxFormNames(
    userId: string,
    links: readonly (readonly CategoryTaxLineRef[])[],
  ): Promise<{
    forms: Map<string, string>;
    lines: Map<string, string>;
    tags: Map<string, string>;
    payees: Map<string, string>;
  }> {
    return withScopedDb(this.dataSource, async (m) => {
      const forms = await m.getRepository(TaxForm).find({ where: { userId } });
      const lines = await m
        .getRepository(TaxFormLine)
        .find({ where: { userId } });
      const tags = await m.getRepository(Tag).find({ where: { userId } });
      const payees = await linkedPayeeNames(m, userId, links);
      return {
        forms: new Map(forms.map((f) => [f.id, f.name])),
        tags: new Map(tags.map((t) => [t.id, t.name])),
        payees,
        lines: new Map(
          lines.map((l) => [
            l.id,
            l.lineNumber ? `${l.lineNumber} ${l.name}` : l.name,
          ]),
        ),
      };
    });
  }

  /**
   * One category with its inherited colour, icon and auto-sign, and its
   * effective group and budget mark (one ancestry query).
   */
  async findOne(
    userId: string,
    id: string,
  ): Promise<CategoryWithInherited & EffectiveCategoryValues> {
    return withScopedDb(this.dataSource, async (m) => {
      const category = await this.findOneRow(userId, id);
      category.taxLines = await this.storedTaxLines(m, userId, id);
      const { chain, groupNames } = await loadCategoryAncestry(m, userId, id);
      const effective = resolveEffectiveCategoryValues(
        chain.length > 0 ? chain : [category],
        groupNames,
      );
      return {
        ...category,
        ...(effective.get(id) ?? {
          effectiveCategoryGroupId: category.categoryGroupId,
          effectiveCategoryGroupName: null,
          effectiveBudgetMark: category.budgetMark,
        }),
      };
    });
  }

  /** The tax form lines one category is reported on, in order. */
  private async storedTaxLines(
    m: EntityManager,
    userId: string,
    id: string,
  ): Promise<CategoryTaxLineRef[]> {
    return (await loadCategoryTaxLines(m, userId, [id])).get(id) ?? [];
  }

  /**
   * One category with its inherited colour, icon and auto-sign: what the
   * service's own writes read (the category and a parent), without the
   * effective-value query.
   */
  private async findOneRow(
    userId: string,
    id: string,
  ): Promise<CategoryWithInherited> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(Category);
      const category = await repo.findOne({
        where: { id, userId },
        relations: ["children"],
      });

      if (!category) {
        throw new NotFoundException(
          tr("errors.categories.notFound", `Category with ID ${id} not found`, {
            id,
          }),
        );
      }

      // Colour and icon are inherited by the same rule, so one walk up the
      // ancestry resolves both: each stops at the nearest ancestor that sets
      // it, and the walk ends once neither is still outstanding.
      let effectiveColor = category.color;
      let effectiveIcon = category.icon;
      let effectiveAutoSign: boolean | null = category.autoSign;
      let currentParentId: string | null = category.parentId;
      while (
        currentParentId !== null &&
        (effectiveColor === null ||
          effectiveIcon === null ||
          effectiveAutoSign === null)
      ) {
        const parent: Category | null = await repo.findOne({
          where: { id: currentParentId, userId },
          select: ["id", "color", "icon", "autoSign", "parentId"],
        });
        if (!parent) {
          break;
        }
        effectiveColor = effectiveColor ?? parent.color;
        effectiveIcon = effectiveIcon ?? parent.icon;
        effectiveAutoSign = effectiveAutoSign ?? parent.autoSign;
        currentParentId = parent.parentId;
      }

      return {
        ...category,
        effectiveColor,
        effectiveIcon,
        effectiveAutoSign: effectiveAutoSign ?? true,
      };
    });
  }

  /**
   * `options.expectedTaxLines` (an AI card's), or the request's own
   * `expectedTaxLines` (issue #3021): the tax form lines the caller read. The update refuses (409) before writing when the stored list
   * differs, so a card's add or remove never overwrites a change made since.
   */
  async update(
    userId: string,
    id: string,
    updateCategoryDto: UpdateCategoryDto,
    options: { expectedTaxLines?: readonly CategoryTaxLineInput[] } = {},
  ): Promise<
    Category & {
      clearedValues: ClearedCategoryValue[];
      taxAppliedToDescendants?: TaxAppliedToDescendants;
    }
  > {
    // A type change or a move takes the category-owner lock exclusive as the
    // first statement of its transaction, before any row lock, so a write that
    // sets a category on a row either finished before the holders are counted
    // or waits for this commit (INV-CATEGORY-001, `docs/concurrency-and-idempotency.md`
    // section 5). The nested `withScopedDb` calls below join this transaction.
    const mayRetype =
      updateCategoryDto.type !== undefined ||
      updateCategoryDto.parentId !== undefined;
    const {
      saved,
      beforeData,
      clearedValues,
      taxAppliedToDescendants,
      descendantTaxIds,
    } = await withScopedDb(this.dataSource, async (m) => {
      // A new abbreviation takes the namespace lock before the owner lock and
      // every row lock, the order the namespace trigger needs (PAYEE-ABBR-1).
      if (normalizeAbbreviation(updateCategoryDto.abbreviation)) {
        await lockAbbreviationNamespace(m, userId);
      }
      if (mayRetype) await lockCategoryOwnerExclusive(m, userId);
      // The expected lines come from an AI card (`options`) or from a screen
      // that resends a category's lines after reading them (the request's
      // `expectedTaxLines`, issue #3021).
      const expectedTaxLines =
        options.expectedTaxLines ?? updateCategoryDto.expectedTaxLines;
      return this.updateUnderLock(userId, id, updateCategoryDto, m, {
        expectedTaxLines,
      });
    });

    // A redo writes the category's new tax fields to the same descendants
    // again: the undo path reads `descendantTax` from whichever side it
    // replays.
    const savedTax = taxFieldsOf(saved);
    this.actionHistoryService.record(userId, {
      entityType: "category",
      entityId: id,
      action: "update",
      beforeData,
      afterData: {
        name: saved.name,
        description: saved.description,
        icon: saved.icon,
        color: saved.color,
        categoryType: saved.categoryType,
        autoSign: saved.autoSign,
        parentId: saved.parentId,
        ...categoryAttributeSnapshot(saved),
        ...(descendantTaxIds.length > 0 && {
          descendantTax: descendantTaxIds.map((descendantId) => ({
            id: descendantId,
            ...savedTax,
          })),
        }),
      },
      description: `Updated category "${saved.name}"`,
      descriptionKey: "updatedCategory",
      descriptionParams: { name: saved.name },
    });
    return {
      ...saved,
      clearedValues,
      ...(taxAppliedToDescendants && { taxAppliedToDescendants }),
    };
  }

  private async updateUnderLock(
    userId: string,
    id: string,
    updateCategoryDto: UpdateCategoryDto,
    m: EntityManager,
    options: { expectedTaxLines?: readonly CategoryTaxLineInput[] } = {},
  ): Promise<{
    saved: Category;
    beforeData: Record<string, unknown>;
    clearedValues: ClearedCategoryValue[];
    taxAppliedToDescendants?: TaxAppliedToDescendants;
    descendantTaxIds: string[];
  }> {
    if (options.expectedTaxLines) {
      // Locked first, so the stored list cannot change between this check
      // and the write.
      await m.getRepository(Category).findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
    }
    const category = await this.findOneRow(userId, id);
    category.taxLines = await this.storedTaxLines(m, userId, id);
    if (
      options.expectedTaxLines &&
      !sameTaxLines(
        category.taxLines,
        // An expected link that does not say how it is treated (a client or
        // a card from before issue #3047) is compared on the rest.
        normalizeTaxLines(
          keepStoredLinkFields(options.expectedTaxLines, category.taxLines, {
            taxTreatment: null,
            taxPercentage: null,
          }),
        ),
      )
    ) {
      throw new ConflictException(
        tr(
          "errors.categories.taxLinesChanged",
          `The tax form lines of "${category.name}" changed after this change was prepared. Ask again to see them as they are now.`,
          { name: category.name },
        ),
      );
    }
    const beforeType = categoryTypeOf(category);
    const beforeData = {
      name: category.name,
      description: category.description,
      icon: category.icon,
      color: category.color,
      categoryType: beforeType,
      autoSign: category.autoSign,
      parentId: category.parentId,
      ...categoryAttributeSnapshot(category),
    };

    if (category.isSystem) {
      throw new BadRequestException(
        tr(
          "errors.categories.cannotModifySystem",
          "Cannot modify system categories",
        ),
      );
    }

    if (updateCategoryDto.parentId) {
      if (updateCategoryDto.parentId === id) {
        throw new BadRequestException(
          tr(
            "errors.categories.selfParent",
            "Category cannot be its own parent",
          ),
        );
      }
      await this.findOneRow(userId, updateCategoryDto.parentId);

      // H16: Check for circular parent reference through the hierarchy
      const allCategories = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Category).find({
          where: { userId },
          select: ["id", "parentId"],
        }),
      );
      const categoryMap = new Map(allCategories.map((c) => [c.id, c.parentId]));
      categoryMap.set(id, updateCategoryDto.parentId);
      let current: string | null | undefined = updateCategoryDto.parentId;
      const visited = new Set<string>([id]);
      while (current) {
        if (visited.has(current)) {
          throw new BadRequestException(
            tr(
              "errors.categories.circularParent",
              "Circular parent reference detected",
            ),
          );
        }
        visited.add(current);
        current = categoryMap.get(current) ?? null;
      }
    }

    // SECURITY: Explicit property mapping instead of Object.assign to prevent mass assignment
    if (updateCategoryDto.name !== undefined)
      category.name = updateCategoryDto.name;
    if (updateCategoryDto.description !== undefined)
      category.description = updateCategoryDto.description;
    if (updateCategoryDto.icon !== undefined)
      category.icon = updateCategoryDto.icon;
    if (updateCategoryDto.color !== undefined)
      category.color = updateCategoryDto.color;
    if (updateCategoryDto.autoSign !== undefined)
      category.autoSign = updateCategoryDto.autoSign;
    const moved =
      updateCategoryDto.parentId !== undefined &&
      updateCategoryDto.parentId !== category.parentId;
    if (updateCategoryDto.parentId !== undefined)
      category.parentId = updateCategoryDto.parentId;
    const abbreviation = await this.applyGroupAndAbbreviation(
      userId,
      category,
      updateCategoryDto,
      m,
    );

    // A moved category takes its new parent's type, and so does its whole
    // subtree (INV-CATEGORY-003). One that stays where it is keeps its own
    // type: an existing child whose type differs from its parent's stays as it
    // is until it, or an ancestor, is moved or re-typed. A top-level category
    // takes the type the request names.
    let newType: CategoryType = beforeType;
    if (category.parentId) {
      if (moved) {
        const parent = await this.findOneRow(userId, category.parentId);
        newType = categoryTypeOf(parent);
        this.assertChildTypeMatches(
          updateCategoryDto.type,
          newType,
          parent.name,
        );
      } else if (updateCategoryDto.type !== undefined) {
        const parent = await this.findOneRow(userId, category.parentId);
        this.assertChildTypeMatches(
          updateCategoryDto.type,
          categoryTypeOf(parent),
          parent.name,
        );
      }
    } else {
      newType = updateCategoryDto.type ?? beforeType;
    }
    category.categoryType = newType;

    const retyped = newType !== beforeType;
    this.applyBudgetMark(category, updateCategoryDto.budgetMark, newType, {
      retypedOrMoved: retyped || moved,
    });
    const taxBefore = taxFieldsOf(category);
    Object.assign(
      category,
      await resolveCategoryTaxFields(
        m,
        userId,
        taxBefore,
        {
          taxInclude: updateCategoryDto.taxInclude,
          taxTreatment: updateCategoryDto.taxTreatment,
          taxPercentage: updateCategoryDto.taxPercentage,
          taxLines: updateCategoryDto.taxLines,
        },
        newType,
        { retypedOrMoved: retyped || moved },
      ),
    );
    if (newType === "transfer" && (retyped || moved)) {
      await this.assertSubtreeNotHeld(userId, category, m);
    }
    if (retyped || moved) {
      await this.assertSubtreeFitsInvestmentHolders(
        userId,
        category,
        newType,
        m,
      );
    }

    // Save the category and cascade any type change to all descendant
    // subcategories atomically, so a partial failure cannot leave children
    // with a type that disagrees with their parent.
    // Pass the explicit entity target: findOne returns a plain object
    // (spread with effectiveColor), not a Category instance, so the
    // single-arg form would throw CannotDetermineEntityError.
    const savedCategory = await this.saveCategory(
      () => m.save(Category, category),
      abbreviation,
    );
    // The tax form lines are rows of their own; a list equal to the stored
    // one is no change and is not rewritten.
    const taxLines = copyTaxLines(category.taxLines);
    if (!sameTaxLines(taxLines, taxBefore.taxLines)) {
      await replaceCategoryTaxLines(m, userId, [
        { categoryId: id, lines: taxLines },
      ]);
    }
    savedCategory.taxLines = taxLines;
    let clearedValues: ClearedCategoryValueRecord[] = [];
    if (retyped || moved) {
      await this.updateDescendantTypes(userId, id, newType, m);
      // A mark the new type does not take, on the category or a descendant,
      // is cleared in this transaction and reported (CT-1).
      clearedValues = [
        ...(await clearUnfitBudgetMarks(m, userId, id)),
        ...(await clearUnfitTaxTreatments(m, userId, id)),
      ];
      for (const cleared of clearedValues) {
        if (cleared.categoryId !== id) continue;
        if (cleared.field === "budgetMark") savedCategory.budgetMark = null;
        else if (cleared.field === "taxTreatment") {
          savedCategory.taxTreatment = null;
          savedCategory.taxPercentage = null;
        }
      }
      // The category's own lines as the clear left them (issue #3047), so
      // the response, the undo's after side and an "Apply to subcategories"
      // copy read what is stored.
      savedCategory.taxLines = withClearedLinkTreatments(
        savedCategory.taxLines,
        id,
        clearedValues,
      );
    }

    let taxAppliedToDescendants: TaxAppliedToDescendants | undefined;
    let descendantTax: DescendantTaxFields[] = [];
    if (updateCategoryDto.applyTaxToDescendants) {
      const change = await applyTaxToDescendants(
        m,
        userId,
        id,
        taxFieldsOf(savedCategory),
      );
      taxAppliedToDescendants = change.applied;
      descendantTax = change.previous;
    }

    // The category's own cleared values are in `beforeData` already; its
    // descendants' are listed, so an undo of the move or type change writes
    // them back once the type is restored (`restoreClearedDescendants`).
    const clearedDescendants: ClearedDescendantValue[] = clearedValues
      .filter((cleared) => cleared.categoryId !== id)
      .map((cleared) => ({
        id: cleared.categoryId,
        field: cleared.field,
        previous: cleared.previous,
        ...(cleared.field !== "budgetMark" && {
          previousPercentage: cleared.previousPercentage ?? null,
        }),
        ...(cleared.taxLine && { taxLine: { ...cleared.taxLine } }),
      }));

    return {
      saved: savedCategory,
      // The descendants the copy rewrote ride in the undo entry beside the
      // category's own columns, as a delete's `movedRows` does, so an undo
      // restores them too (`restoreDescendantTax`).
      beforeData: {
        ...beforeData,
        ...(descendantTax.length > 0 && { descendantTax }),
        ...(clearedDescendants.length > 0 && { clearedDescendants }),
      },
      clearedValues: publicClearedValues(clearedValues),
      taxAppliedToDescendants,
      descendantTaxIds: descendantTax.map((entry) => entry.id),
    };
  }

  /**
   * Apply a requested group and abbreviation to `category`, refusing before
   * any write a group that is not the caller's and an abbreviation another
   * category holds (CT-5). Returns the abbreviation the save writes, for its
   * conflict message. A value equal to the stored one is no change and is
   * not looked up again.
   */
  private async applyGroupAndAbbreviation(
    userId: string,
    category: Category,
    dto: UpdateCategoryDto,
    m: EntityManager,
  ): Promise<string | null> {
    if (
      dto.categoryGroupId !== undefined &&
      (dto.categoryGroupId ?? null) !== category.categoryGroupId
    ) {
      if (dto.categoryGroupId) {
        await assertCategoryGroupOwned(m, userId, dto.categoryGroupId);
      }
      category.categoryGroupId = dto.categoryGroupId ?? null;
    }
    const abbreviation = normalizeAbbreviation(dto.abbreviation);
    if (abbreviation !== undefined && abbreviation !== category.abbreviation) {
      if (abbreviation !== null) {
        await assertAbbreviationFree(m, userId, abbreviation, category.id);
      }
      category.abbreviation = abbreviation;
    }
    return category.abbreviation;
  }

  /**
   * Apply a requested budget mark against the type the category will have
   * (CT-1). A mark the type does not take is refused, except the stored mark
   * resent unchanged by a form beside a move or a type change: that one is
   * left for `clearUnfitBudgetMarks`, which clears it and reports it.
   */
  private applyBudgetMark(
    category: Category,
    requested: UpdateCategoryDto["budgetMark"],
    newType: CategoryType,
    options: { retypedOrMoved: boolean },
  ): void {
    if (requested === undefined) return;
    if (requested !== null && !budgetMarkFits(requested, newType)) {
      const resent = requested === category.budgetMark;
      if (!(resent && options.retypedOrMoved)) {
        assertBudgetMarkFits(requested, newType);
      }
    }
    category.budgetMark = requested;
  }

  /**
   * Refuse turning a category, or a subtree, into Transfer categories while a
   * category row holds one of them (`category_held_by_category_row`: an
   * ordinary row, a split's category line, a scheduled category row, an
   * override that can still post, a payee default, an asset category, a
   * payroll rule, a loan's interest or fee category). A Transfer category
   * becoming Income or Expense is always allowed: every holder is a transfer
   * row and a transfer takes any type.
   */
  private async assertSubtreeNotHeld(
    userId: string,
    category: { id: string; name: string },
    m: EntityManager,
  ): Promise<void> {
    const all =
      (await m.getRepository(Category).find({
        where: { userId },
        select: ["id", "parentId", "name", "categoryType"],
      })) ?? [];
    const childrenOf = new Map<string, Category[]>();
    for (const c of all) {
      if (c.parentId) {
        childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c]);
      }
    }
    const subtree: { id: string; name: string }[] = [category];
    for (let i = 0; i < subtree.length; i++) {
      for (const child of childrenOf.get(subtree[i].id) ?? []) {
        subtree.push(child);
      }
    }
    const held = (await m.query(
      `SELECT id FROM unnest($1::uuid[]) AS id WHERE category_held_by_category_row(id)`,
      [subtree.map((c) => c.id)],
    )) as { id: string }[] | undefined;
    if (held && held.length > 0) {
      const names = new Map(subtree.map((c) => [c.id, c.name]));
      throw new BadRequestException(
        tr(
          "errors.categories.typeChangeHeld",
          "{{ name }} cannot become a Transfer category: a transaction, a schedule or a setting that takes only an Income or Expense category uses it. Reassign them first.",
          { name: names.get(held[0].id) ?? category.name },
        ),
      );
    }
  }

  /**
   * Refuse a type change, of a category or of a subtree, that would strand an
   * investment transaction's category (INV-CHARGE-004): one a charge line
   * holds stays an Expense category, and one a distribution holds as its
   * income category stays an Income one. The database's own type trigger
   * refuses the same change (`category_type_held`); this names the category.
   */
  private async assertSubtreeFitsInvestmentHolders(
    userId: string,
    category: { id: string; name: string },
    newType: CategoryType,
    m: EntityManager,
  ): Promise<void> {
    const all =
      (await m.getRepository(Category).find({
        where: { userId },
        select: ["id", "parentId", "name", "categoryType"],
      })) ?? [];
    const childrenOf = new Map<string, Category[]>();
    for (const c of all) {
      if (c.parentId) {
        childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c]);
      }
    }
    const subtree: { id: string; name: string }[] = [category];
    for (let i = 0; i < subtree.length; i++) {
      for (const child of childrenOf.get(subtree[i].id) ?? []) {
        subtree.push(child);
      }
    }
    const ids = subtree.map((c) => c.id);
    const names = new Map(subtree.map((c) => [c.id, c.name]));
    const heldBy = async (fn: string): Promise<string | null> => {
      const held = (await m.query(
        `SELECT id FROM unnest($1::uuid[]) AS id WHERE ${fn}(id)`,
        [ids],
      )) as { id: string }[] | undefined;
      return held && held.length > 0
        ? (names.get(held[0].id) ?? category.name)
        : null;
    };
    if (newType !== "expense") {
      const name = await heldBy("category_held_as_investment_charge");
      if (name !== null) {
        throw new BadRequestException(
          tr(
            "errors.categories.typeChangeHeldByInvestmentCharge",
            "{{ name }} must stay an Expense category: a fee or a tax on an investment transaction uses it. Reassign those charges first.",
            { name },
          ),
        );
      }
    }
    if (newType !== "income") {
      const name = await heldBy("category_held_as_investment_income");
      if (name !== null) {
        throw new BadRequestException(
          tr(
            "errors.categories.typeChangeHeldByInvestmentIncome",
            "{{ name }} must stay an Income category: an investment distribution reports its income under it. Reassign those distributions first.",
            { name },
          ),
        );
      }
    }
  }

  private async updateDescendantTypes(
    userId: string,
    parentId: string,
    type: CategoryType,
    manager: EntityManager,
  ): Promise<void> {
    const children = await manager.find(Category, {
      where: { userId, parentId },
      select: ["id"],
    });

    if (children.length === 0) {
      return;
    }

    for (const child of children) {
      await manager.update(
        Category,
        { id: child.id, userId },
        { categoryType: type },
      );
      await this.updateDescendantTypes(userId, child.id, type, manager);
    }
  }

  /**
   * Delete a category. With `reassignTo` (a category id or `uncategorized`) its
   * rows are moved first, in the same transaction as the in-use check, so a
   * refusal rolls the move back and a refused delete has moved nothing.
   * `options.refuseInvestmentHolders` (an AI card's plain delete, which showed
   * the category unused): a charge line or distribution holding it refuses
   * the delete, under its row lock, instead of being cleared unseen.
   * `options.byDelegate` (an acting delegate's request): a category any
   * retirement plan kind names is refused (403) under the same row lock,
   * before anything moves, since plans are owner-only
   * (docs/specs/retirement-accounts.md decision 13).
   */
  async remove(
    userId: string,
    id: string,
    reassignTo?: string,
    options: { refuseInvestmentHolders?: boolean; byDelegate?: boolean } = {},
  ): Promise<void> {
    const category = await this.findOneRow(userId, id);

    if (category.isSystem) {
      throw new BadRequestException(
        tr(
          "errors.categories.cannotDeleteSystem",
          "Cannot delete system categories",
        ),
      );
    }

    const childCount = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Category).count({
        where: { parentId: id, userId },
      }),
    );

    if (childCount > 0) {
      throw new BadRequestException(
        tr(
          "errors.categories.hasSubcategories",
          "Cannot delete category with subcategories. Delete or reassign subcategories first.",
        ),
      );
    }

    const beforeData: Record<string, unknown> = {
      id: category.id,
      name: category.name,
      description: category.description,
      icon: category.icon,
      color: category.color,
      categoryType: categoryTypeOf(category),
      parentId: category.parentId,
      isSystem: category.isSystem,
      ...categoryAttributeSnapshot(category),
    };

    // Lock, count and delete in one transaction: a reference committed while
    // this waits for the lock is counted, and a refusal has written nothing.
    // The payees' default-category reference is cleared with the delete, so a
    // failure cannot leave a payee pointing at a category that is gone.
    let movedRows: MovedCategoryRows | undefined;
    await withScopedDb(this.dataSource, async (m) => {
      // Rows moved onto a category are fitted under the shared category-owner
      // lock, taken before any row lock (`common/db/locks.ts`).
      const targetId = reassignTo?.toLowerCase();
      if (targetId && targetId !== UNCATEGORIZED) {
        await lockCategoryOwnerShared(m, userId);
      }
      // Both rows are locked in id order, so two deletes that each move rows
      // into the other cannot deadlock; the target's lookup below re-takes it.
      if (
        targetId &&
        targetId !== UNCATEGORIZED &&
        targetId < id.toLowerCase()
      ) {
        await m.getRepository(Category).findOne({
          where: { id: targetId, userId },
          lock: { mode: "pessimistic_read" },
        });
      }
      const locked = await m.getRepository(Category).findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!locked) {
        throw new NotFoundException(
          tr("errors.categories.notFound", `Category with ID ${id} not found`, {
            id,
          }),
        );
      }
      await refuseDelegateDeleteOfPlanReference(
        m,
        userId,
        "category_id",
        id,
        options.byDelegate === true,
      );
      // For the undo entry, read under the row lock that the delete holds: a
      // link written before it is in the list, and the cascade deletes no
      // link the entry does not name.
      beforeData.taxLines = await this.storedTaxLines(m, userId, id);
      if (reassignTo !== undefined) {
        let target: string | null = null;
        // A UUID is valid in either case; stored JSON ids are lowercase.
        reassignTo = reassignTo.toLowerCase();
        if (reassignTo !== UNCATEGORIZED) {
          if (reassignTo === id.toLowerCase()) {
            throw new BadRequestException(
              tr(
                "errors.categories.reassignToSelf",
                "Cannot reassign a category's rows to the category being deleted",
              ),
            );
          }
          // Locked FOR SHARE: a concurrent delete of the target waits.
          const found = await m.getRepository(Category).findOne({
            where: { id: reassignTo, userId },
            lock: { mode: "pessimistic_read" },
          });
          if (!found) {
            throw new NotFoundException(
              tr(
                "errors.categories.notFound",
                `Category with ID ${reassignTo} not found`,
                { id: reassignTo },
              ),
            );
          }
          target = reassignTo;
        }
        // A Transfer target takes no category row (INV-CATEGORY-001): the
        // delete is refused with nothing moved, as the reassign route is.
        await this.assertReassignTargetFits(m, userId, id, target);
        // A retirement plan kind's category matcher counts the category and
        // its descendants, so it follows the rows only to a target with no
        // subcategory but this one and no row of its own, read here before
        // the rows move: there it keeps counting exactly what it counted (the
        // rows that moved, and the deleted category had no subcategory).
        // Onto any other target it would count the target's rows too, so it
        // is cleared ("Not tracked"), as `uncategorized` and a plain delete
        // clear it (docs/specs/retirement-accounts.md 6.4).
        const targetTakesKinds =
          target !== null &&
          (await targetTakesPlanKinds(m, userId, target, id));
        const result = await this.reassignCategoryRows(m, userId, id, target);
        // The ids are recorded, moved and cleared apart, so the undo puts
        // each kind back on the restored category.
        const moved: MovedCategoryRows = {
          ...result.moved,
          ...(await moveDeletedCategoryPlanKinds(
            m,
            userId,
            id,
            target,
            targetTakesKinds,
          )),
        };
        if (hasMovedRows(moved)) movedRows = moved;
        // A KMyMoney sync's mapping follows the category it was merged into,
        // as a payee merge's does, so the next sync does not re-create the
        // deleted one by name (docs/specs/kmymoney-sync.md 6.4). Left on a
        // plain delete, where the mapping goes with the category.
        if (target !== null) {
          await m.query(
            `UPDATE kmy_sync_entities SET category_id = $1
              WHERE user_id = $2 AND category_id = $3`,
            [target, userId, id],
          );
        }
      } else {
        if (options.refuseInvestmentHolders) {
          const held = await investmentCategoryHolders(m, userId, id);
          const count = held.charges + held.income;
          if (count > 0) {
            throw new ConflictException(
              tr(
                "errors.categories.deleteNeedsReassign",
                `"${locked.name}" is used by ${count} record(s). Give reassignTo (another category, or "Uncategorized") to move them, then delete.`,
                { name: locked.name, count },
              ),
            );
          }
        }
        // A plain delete clears the investment charge lines and distributions
        // that hold the category (spec section 8). Cleared here rather than
        // by the foreign key's ON DELETE SET NULL, so the ids are recorded and
        // the undo puts them back with the category.
        const cleared = await moveInvestmentCategories(m, userId, id, null);
        // A retirement plan kind's matcher is cleared here too, rather than
        // by ON DELETE SET NULL, for the same reason: the undo restores it.
        const clearedRows: MovedCategoryRows = {
          ...noMovedRows(null),
          investmentCharges: cleared.charges,
          investmentIncome: cleared.income,
          ...(await moveDeletedCategoryPlanKinds(m, userId, id, null, false)),
        };
        if (hasMovedRows(clearedRows)) movedRows = clearedRows;
      }
      const references = await findCategoryReferences(m, userId, id);
      if (references.length > 0) {
        const summary = recordInUseSummary(references);
        throw recordInUseException(
          tr(
            "errors.categories.inUse",
            `Category "${locked.name}" cannot be deleted: it is still used by ${summary}. Reassign or remove these first.`,
            { name: locked.name, summary },
          ),
          references,
        );
      }
      await m.update(
        Payee,
        { userId, defaultCategoryId: id },
        { defaultCategoryId: null },
      );
      await m.remove(Category, locked);
    });

    this.actionHistoryService.record(userId, {
      entityType: "category",
      entityId: id,
      action: "delete",
      // The moved ids let the undo move them back; an entry over the history's
      // size limit is not recorded at all, which is safer than a wrong undo.
      beforeData: movedRows ? { ...beforeData, movedRows } : beforeData,
      description: `Deleted category "${category.name}"`,
      descriptionKey: "deletedCategory",
      descriptionParams: { name: category.name },
    });
  }

  /**
   * How many records use the category, as the delete guard counts them
   * (`findCategoryReferences`: transactions, schedules and their changed
   * occurrences, budgets, rules and the rest), so the delete dialog and the
   * 409 agree. Its subcategories are refused on their own and not counted.
   * `movableCount` is the part a reassign moves (`reassignCategoryRows`:
   * transactions, splits, schedules and their lines and overrides, and the
   * charge lines and distributions of investment transactions, which a plain
   * delete clears rather than refusing for); the other
   * kinds stay and make the delete refuse, so no reassign target helps them.
   */
  async getUsage(
    userId: string,
    categoryId: string,
  ): Promise<{ count: number; movableCount: number }> {
    await this.findOneRow(userId, categoryId);

    return withScopedDb(this.dataSource, async (m) => {
      const used = (await findCategoryReferences(m, userId, categoryId)).filter(
        (r) => r.kind !== "subcategories",
      );
      const total = (kinds?: string[]) =>
        used
          .filter((r) => !kinds || kinds.includes(r.kind))
          .reduce((n, r) => n + r.count, 0);
      // Charge lines and distributions never refuse a delete: a plain delete
      // clears them and a reassign moves them (spec section 8), so they are
      // counted with what a reassign moves and offered a target.
      const investment = await investmentCategoryHolders(m, userId, categoryId);
      const investmentCount = investment.charges + investment.income;
      return {
        count: total() + investmentCount,
        movableCount:
          total(["transactions", "scheduledTransactions"]) + investmentCount,
      };
    });
  }

  async reassignTransactions(
    userId: string,
    fromCategoryId: string,
    toCategoryId: string | null,
  ): Promise<{
    transactionsUpdated: number;
    splitsUpdated: number;
    scheduledUpdated: number;
    /** Investment charge lines and distributions moved (spec section 8). */
    investmentChargesUpdated: number;
    investmentIncomeUpdated: number;
  }> {
    await this.findOneRow(userId, fromCategoryId);

    // M22: All UPDATE operations run in a single transaction.
    return withScopedDb(this.dataSource, async (m) => {
      // The target is the person's, read under the shared owner lock (taken
      // first, before any row lock), and fits the rows the reassign moves
      // (INV-CATEGORY-001). Decided before the first write.
      if (toCategoryId) await lockCategoryOwnerShared(m, userId);
      await this.assertReassignTargetFits(
        m,
        userId,
        fromCategoryId,
        toCategoryId,
      );
      const r = await this.reassignCategoryRows(
        m,
        userId,
        fromCategoryId,
        toCategoryId,
      );
      return {
        transactionsUpdated: r.transactionsUpdated,
        splitsUpdated: r.splitsUpdated,
        scheduledUpdated: r.scheduledUpdated,
        investmentChargesUpdated: r.moved.investmentCharges?.length ?? 0,
        investmentIncomeUpdated: r.moved.investmentIncome?.length ?? 0,
      };
    });
  }

  /**
   * Whether a row a reassign moves is a category row holding the category:
   * an ordinary transaction, a split's category line, a scheduled ordinary
   * transaction or a scheduled split's category line.
   */
  private async categoryRowsHold(
    m: EntityManager,
    userId: string,
    categoryId: string,
  ): Promise<boolean> {
    const [row] = await m.query(
      `SELECT EXISTS (
         SELECT 1 FROM transactions
          WHERE user_id = $1 AND category_id = $2 AND is_transfer IS NOT TRUE
         UNION ALL SELECT 1 FROM transaction_splits s
           JOIN transactions t ON t.id = s.transaction_id
          WHERE t.user_id = $1 AND s.category_id = $2
            AND s.transfer_account_id IS NULL
         UNION ALL SELECT 1 FROM scheduled_transactions
          WHERE user_id = $1 AND category_id = $2 AND is_transfer IS NOT TRUE
         UNION ALL SELECT 1 FROM scheduled_transaction_splits ss
           JOIN scheduled_transactions st ON st.id = ss.scheduled_transaction_id
          WHERE st.user_id = $1 AND ss.category_id = $2
            AND ss.transfer_account_id IS NULL
       ) AS held`,
      [userId, categoryId],
    );
    return row?.held === true;
  }

  /**
   * The check a delete's reassign runs on its target, on its own: what an AI
   * card asks before it offers the delete, so it does not offer one confirm
   * would refuse. `toCategoryId` null is Uncategorized.
   */
  async assertReassignTargetFitsFor(
    userId: string,
    fromCategoryId: string,
    toCategoryId: string | null,
  ): Promise<void> {
    await withScopedDb(this.dataSource, (m) =>
      this.assertReassignTargetFits(m, userId, fromCategoryId, toCategoryId),
    );
  }

  /**
   * A reassign's target fits the rows it moves (INV-CATEGORY-001): the
   * person's category, and a Transfer category only while no category row
   * holds `fromCategoryId` (a transfer takes any type). A refusal moves
   * nothing. The caller holds the shared category-owner lock.
   */
  private async assertReassignTargetFits(
    m: EntityManager,
    userId: string,
    fromCategoryId: string,
    toCategoryId: string | null,
  ): Promise<void> {
    const target = await fitCategory(m, userId, toCategoryId, "transfer", {
      notFound: () =>
        new NotFoundException(
          tr(
            "errors.categories.notFound",
            `Category with ID ${toCategoryId} not found`,
            { id: toCategoryId },
          ),
        ),
    });
    if (
      target &&
      !categoryFits(target, "category") &&
      (await this.categoryRowsHold(m, userId, fromCategoryId))
    ) {
      throw transferCategoryRefusal(target.name);
    }
    if (!target) return;
    // A charge line takes an Expense category and a distribution an Income
    // one (INV-CHARGE-004): a target of another type moves neither, and the
    // reassign is refused before anything moved.
    const held = await investmentCategoryHolders(m, userId, fromCategoryId);
    if (held.charges > 0 && !categoryFits(target, "investmentCharge")) {
      throw new BadRequestException(
        tr(
          "errors.categories.reassignChargesNeedExpense",
          "Cannot move to {{ name }}: a fee or a tax on an investment transaction uses this category, and it takes only an Expense category.",
          { name: target.name },
        ),
      );
    }
    if (held.income > 0 && !categoryFits(target, "investmentIncome")) {
      throw new BadRequestException(
        tr(
          "errors.categories.reassignIncomeNeedsIncome",
          "Cannot move to {{ name }}: an investment distribution reports its income under this category, and it takes only an Income category.",
          { name: target.name },
        ),
      );
    }
  }

  /**
   * Point every row of `fromCategoryId` at `toCategoryId` (null clears it) on
   * the caller's manager, so a delete can run it in its own transaction.
   */
  private async reassignCategoryRows(
    m: EntityManager,
    userId: string,
    fromCategoryId: string,
    toCategoryId: string | null,
  ): Promise<{
    transactionsUpdated: number;
    splitsUpdated: number;
    scheduledUpdated: number;
    moved: MovedCategoryRows;
  }> {
    fromCategoryId = fromCategoryId.toLowerCase();
    toCategoryId = toCategoryId?.toLowerCase() ?? null;
    // The rewrite changes reconciled rows too (the row's own category and a
    // split line's parent): refused under the strict lock, before any UPDATE.
    await assertReconciledRowsMatchingMutable(
      m,
      userId,
      `category_id = $2 OR id IN (
         SELECT transaction_id FROM transaction_splits WHERE category_id = $2)`,
      [fromCategoryId],
    );
    const ids = async (sql: string) =>
      returnedRows<{ id: string }>(
        await m.query(sql, [toCategoryId, userId, fromCategoryId]),
      ).map((r) => r.id);
    // Each UPDATE returns the ids it moved, for the delete's undo. The two
    // entity tables keep the `updated_at` the entity update used to stamp.
    const transactions = await ids(
      // category-fit-ok: the caller fitted the target (assertReassignTargetFits)
      `UPDATE transactions SET category_id = $1, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $2 AND category_id = $3 RETURNING id`,
    );
    // Joins, not an id list: a user's ids can exceed the 65535 bind limit.
    const transactionSplits = await ids(
      // category-fit-ok: the caller fitted the target (assertReassignTargetFits)
      `UPDATE transaction_splits s SET category_id = $1
           FROM transactions t
          WHERE t.id = s.transaction_id AND t.user_id = $2
            AND s.category_id = $3 RETURNING s.id`,
    );
    const scheduled = await ids(
      // category-fit-ok: the caller fitted the target (assertReassignTargetFits)
      `UPDATE scheduled_transactions SET category_id = $1, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = $2 AND category_id = $3 RETURNING id`,
    );
    const scheduledSplits = await ids(
      // category-fit-ok: the caller fitted the target (assertReassignTargetFits)
      `UPDATE scheduled_transaction_splits s SET category_id = $1
           FROM scheduled_transactions t
          WHERE t.id = s.scheduled_transaction_id AND t.user_id = $2
            AND s.category_id = $3 RETURNING s.id`,
    );

    // Overrides keep a category of their own and, in `splits` JSON, one per
    // split line; neither is reached by the updates above.
    const overrides = await ids(
      // category-fit-ok: the caller fitted the target (assertReassignTargetFits)
      `UPDATE scheduled_transaction_overrides o SET category_id = $1
           FROM scheduled_transactions t
          WHERE t.id = o.scheduled_transaction_id AND t.user_id = $2
            AND o.category_id = $3 RETURNING o.id`,
    );
    // shortcut: a text replace of the quoted UUID in the JSON; exact for
    // UUIDs, which are unique and appear only as category ids in a split.
    // The CTE locks the rows and keeps the value read, so `before` is the one
    // the rewrite replaced.
    const overrideSplits = returnedRows<{
      id: string;
      before: unknown;
      after: unknown;
    }>(
      await m.query(
        `WITH old AS (
           SELECT o.id, o.splits FROM scheduled_transaction_overrides o
             JOIN scheduled_transactions t ON t.id = o.scheduled_transaction_id
            WHERE t.user_id = $2 AND o.splits::text LIKE '%' || $3::text || '%'
              FOR UPDATE OF o)
         UPDATE scheduled_transaction_overrides o
            SET splits = replace(old.splits::text, '"' || $3::text || '"', $1::text)::jsonb
           FROM old
          WHERE o.id = old.id
      RETURNING o.id, old.splits AS before, o.splits AS after`,
        [
          toCategoryId ? JSON.stringify(toCategoryId) : "null",
          userId,
          fromCategoryId,
        ],
      ),
    );

    // An investment transaction's charge lines and its distribution's income
    // category (`docs/specs/investment-charges.md` section 8): moved with the
    // rest, through the one writer of the lines table. The target was fitted
    // to each by `assertReassignTargetFits`.
    const investment = await moveInvestmentCategories(
      m,
      userId,
      fromCategoryId,
      toCategoryId,
    );

    return {
      transactionsUpdated: transactions.length,
      splitsUpdated: transactionSplits.length,
      scheduledUpdated: scheduled.length,
      moved: {
        to: toCategoryId,
        transactions,
        transactionSplits,
        scheduled,
        scheduledSplits,
        overrides,
        overrideSplits,
        investmentCharges: investment.charges,
        investmentIncome: investment.income,
      },
    };
  }

  async getStats(userId: string): Promise<{
    totalCategories: number;
    incomeCategories: number;
    expenseCategories: number;
    transferCategories: number;
    subcategories: number;
  }> {
    const categories = await this.findAll(userId, false);

    const incomeCategories = categories.filter(isIncomeCategory).length;
    const expenseCategories = categories.filter(isExpenseCategory).length;
    const transferCategories = categories.filter(isTransferCategory).length;
    const subcategories = categories.filter((c) => c.parentId !== null).length;

    return {
      totalCategories: categories.length,
      incomeCategories,
      expenseCategories,
      transferCategories,
      subcategories,
    };
  }

  async findByName(
    userId: string,
    name: string,
    parentName?: string,
  ): Promise<Category | null> {
    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(Category);
      if (parentName) {
        const parent = await repo.findOne({
          where: { userId, name: parentName, parentId: IsNull() },
        });

        if (!parent) {
          return null;
        }

        return repo.findOne({
          where: { userId, name, parentId: parent.id },
        });
      }

      return repo.findOne({
        where: { userId, name },
      });
    });
  }

  async importDefaults(
    userId: string,
    options: ImportDefaultsDto = {},
  ): Promise<{ categoriesCreated: number }> {
    const existingCount = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Category).count({
        where: { userId, isSystem: false },
      }),
    );

    if (existingCount > 0) {
      throw new BadRequestException(
        tr(
          "errors.categories.alreadyHasCategories",
          "Cannot import defaults: user already has categories. Delete existing categories first or start fresh.",
        ),
      );
    }

    // Seed the rows in the language the user picked for this import, falling
    // back to their own stored language rather than the request locale. The
    // names become user-owned, editable rows, so this localizes only what is
    // created now; already-imported categories are untouched. Missing catalog
    // keys fall back to the English source.
    const lang = isSupportedLocale(options.language)
      ? (options.language as string)
      : await withScopedDb(this.dataSource, (m) =>
          resolveUserEmailLocale(m.getRepository(UserPreference), userId),
        );
    const localizeCategory = (name: string): string =>
      translateInLocale(this.i18n, lang, defaultCategoryNameKey(name), name);
    const localizeSubcategory = (parentName: string, name: string): string =>
      translateInLocale(
        this.i18n,
        lang,
        defaultSubcategoryNameKey(parentName, name),
        name,
      );

    // Country-specific additions (tax lines, benefits, local charges) are
    // layered over the country-neutral baseline; an omitted or unknown country
    // yields the generic catalog.
    const { income, expense, transfer } = getDefaultCategories(options.country);

    return withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(Category);
      let categoryCount = 0;

      const branches: ReadonlyArray<readonly [CategoryType, typeof income]> = [
        ["income", income],
        ["expense", expense],
        ["transfer", transfer],
      ];
      for (const [type, definitions] of branches) {
        for (const cat of definitions) {
          const savedParent = await repo.save(
            repo.create({
              userId,
              name: localizeCategory(cat.name),
              categoryType: type,
            }),
          );
          categoryCount++;

          for (const subName of cat.subcategories) {
            await repo.save(
              repo.create({
                userId,
                parentId: savedParent.id,
                name: localizeSubcategory(cat.name, subName),
                categoryType: type,
              }),
            );
            categoryCount++;
          }
        }
      }

      return { categoriesCreated: categoryCount };
    });
  }
}

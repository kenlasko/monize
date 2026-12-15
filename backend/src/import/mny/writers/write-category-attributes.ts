import { EntityManager } from "typeorm";
import {
  findAbbreviationHolder,
  isAbbreviationNamespaceViolation,
} from "../../../common/abbreviation-namespace";
import { returnedRows } from "../../../common/db/query-result";
import { Category } from "../../../categories/entities/category.entity";
import { CategoryType } from "../../../categories/category-type.util";
import {
  BudgetMark,
  TaxTreatment,
  budgetMarkFits,
  defaultTaxTreatment,
  taxTreatmentFits,
} from "../../../categories/category-tax.types";
import {
  ABBREVIATION_UNIQUE_INDEX,
  isUniqueViolationOf,
  normalizeAbbreviation,
} from "../../../categories/category-classification";
import { distinctTaxLines } from "../../../categories/category-tax-line.types";
import { replaceCategoryTaxLines } from "../../../categories/category-tax-lines";
import {
  MappedCategoryAttributeSet,
  MappedCategoryAttributes,
  MappedCategoryTax,
  MappedTaxForm,
  MappedTaxLine,
} from "../map/map-category-attributes";
import { MnyCategoryAttributeCounts } from "../model/mny-import-job";
import { MnyWarning } from "../model/mny-warnings";
import {
  fold,
  resolveByName,
  resolveLines,
  taxFormsTable,
} from "../../category-tax-resolve";

/**
 * Writes the category dialog's other settings -- group, Mark as,
 * abbreviation, comment, Include on Tax Reports and the tax form, line and
 * copy -- onto the categories `writeCategories` just created or matched
 * (docs/specs/category-tax-groups.md section 10.2). Runs on the
 * import's own manager, so it commits or rolls back with the rest.
 *
 * **Fill blanks only.** A category may already have existed (a re-import, or
 * a name match on a category a person made), so the import never overwrites
 * a value: it sets a field only where the row holds none -- a null group,
 * mark, abbreviation or treatment, a null or blank description, a
 * `tax_include` of false -- and the tax lines (form, line and copy) only
 * where the category has none, all of the file's at once. A brand-new category has every field blank, so it takes
 * the file's values whole. `tax_percentage` is never set (Money has none).
 *
 * Groups, forms and lines are find-or-create, and only for a category that
 * will take them, so a category that keeps its own group creates none:
 * a group or form by case-insensitive name, a line by form, line number and
 * name, each as the unique index compares it. A concurrent insert of the
 * same name is adopted rather than aborting the import (INV-IMPORT-003, as
 * `insertCategoryIfAbsent`).
 *
 * A mark or treatment is checked against the category's stored type, which
 * for a matched category can differ from the file's (a Transfer category a
 * person made): a mark that does not fit is dropped with
 * `categoryMarkDropped`; a treatment that does not fit falls back to the
 * type's default, the mapper's own rule for a category whose type rules out
 * TAX_PAID.
 */

export interface WrittenCategoryAttributes extends MnyCategoryAttributeCounts {
  /** Refusals only the database shows: a taken abbreviation, a mark of another type. */
  readonly warnings: readonly MnyWarning[];
}

/** The fields this writer may fill, as stored. */
interface StoredCategory {
  readonly id: string;
  readonly name: string;
  readonly type: CategoryType;
  categoryGroupId: string | null;
  budgetMark: BudgetMark | null;
  abbreviation: string | null;
  description: string | null;
  taxInclude: boolean;
  taxTreatment: TaxTreatment | null;
  hasTaxLines: boolean;
}

/** What one category takes from the file, with keys still unresolved. */
interface CategoryPlan {
  readonly id: string;
  groupName?: string;
  budgetMark?: BudgetMark;
  abbreviation?: string;
  description?: string;
  taxInclude?: true;
  taxTreatment?: TaxTreatment;
  taxLines?: readonly MappedCategoryTax[];
}

async function readCategories(
  manager: EntityManager,
  userId: string,
  ids: readonly string[],
): Promise<Map<string, StoredCategory>> {
  const rows = returnedRows<{
    id: string;
    name: string;
    category_type: CategoryType;
    category_group_id: string | null;
    budget_mark: BudgetMark | null;
    abbreviation: string | null;
    description: string | null;
    tax_include: boolean;
    tax_treatment: TaxTreatment | null;
    has_tax_lines: boolean;
  }>(
    // Locked: the values are read to decide what to fill, and a person may
    // edit the same category while the import runs.
    await manager.query(
      `SELECT c.id, c.name, c.category_type, c.category_group_id,
              c.budget_mark, c.abbreviation, c.description, c.tax_include,
              c.tax_treatment,
              EXISTS (SELECT 1 FROM category_tax_lines l
                       WHERE l.category_id = c.id AND l.user_id = c.user_id)
                AS has_tax_lines
         FROM categories c
        WHERE c.user_id = $1 AND c.id = ANY($2::uuid[])
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, ids],
    ),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        type: row.category_type,
        categoryGroupId: row.category_group_id,
        budgetMark: row.budget_mark,
        abbreviation: row.abbreviation,
        description: row.description,
        taxInclude: row.tax_include,
        taxTreatment: row.tax_treatment,
        hasTaxLines: row.has_tax_lines,
      },
    ]),
  );
}

/**
 * Lower-cased abbreviation -> the category or payee holding it, across the
 * user's categories and payees: the two share one namespace (PAYEE-ABBR-1),
 * so a code a payee holds is skipped with the same warning as one another
 * category holds.
 */
async function readAbbreviationHolders(
  manager: EntityManager,
  userId: string,
): Promise<Map<string, { id: string; name: string }>> {
  const rows = returnedRows<{ id: string; name: string; abbreviation: string }>(
    await manager.query(
      `SELECT id, name, abbreviation FROM categories
        WHERE user_id = $1 AND abbreviation IS NOT NULL
       UNION ALL
       SELECT p.id, p.name, a AS abbreviation
         FROM payees p, unnest(p.abbreviations) AS a
        WHERE p.user_id = $1`,
      [userId],
    ),
  );
  return new Map(
    rows.map((row) => [fold(row.abbreviation), { id: row.id, name: row.name }]),
  );
}

/**
 * Decides, from the stored row (updated in place, so a second Money category
 * that maps to the same Monize one fills only what the first left), what one
 * category takes. Pure apart from the warnings it records.
 */
function planCategory(
  stored: StoredCategory,
  attributes: MappedCategoryAttributes,
  abbreviationHolders: Map<string, { id: string; name: string }>,
  warnings: MnyWarning[],
): { plan: CategoryPlan; taxSet: boolean | null } {
  const plan: CategoryPlan = { id: stored.id };
  const subject = attributes.fullName;

  if (attributes.groupName !== null && stored.categoryGroupId === null) {
    plan.groupName = attributes.groupName;
    // A name, not an id: the row is only read again for whether it is blank.
    stored.categoryGroupId = attributes.groupName;
  }

  if (attributes.budgetMark !== null && stored.budgetMark === null) {
    if (budgetMarkFits(attributes.budgetMark, stored.type)) {
      plan.budgetMark = attributes.budgetMark;
      stored.budgetMark = attributes.budgetMark;
    } else {
      warnings.push({
        code: "categoryMarkDropped",
        subject,
        detail: `mark=${attributes.budgetMark}, existing type=${stored.type}`,
      });
    }
  }

  const abbreviation = normalizeAbbreviation(attributes.abbreviation);
  if (abbreviation && stored.abbreviation === null) {
    const holder = abbreviationHolders.get(fold(abbreviation));
    if (holder && holder.id !== stored.id) {
      warnings.push({
        code: "duplicateCategoryAbbreviation",
        subject,
        detail: `szAls=${abbreviation}, kept on existing ${holder.name}`,
      });
    } else {
      plan.abbreviation = abbreviation;
      stored.abbreviation = abbreviation;
      abbreviationHolders.set(fold(abbreviation), {
        id: stored.id,
        name: stored.name,
      });
    }
  }

  const comment = attributes.comment?.trim();
  if (comment && !stored.description?.trim()) {
    plan.description = comment;
    stored.description = comment;
  }

  if (attributes.taxTreatment === null) {
    return { plan, taxSet: null };
  }
  let taxSet = false;
  if (attributes.taxInclude && !stored.taxInclude) {
    plan.taxInclude = true;
    stored.taxInclude = true;
    taxSet = true;
  }
  if (stored.taxTreatment === null) {
    const treatment = taxTreatmentFits(attributes.taxTreatment, stored.type)
      ? attributes.taxTreatment
      : defaultTaxTreatment(stored.type);
    plan.taxTreatment = treatment;
    stored.taxTreatment = treatment;
    taxSet = true;
  }
  if (attributes.taxLines.length > 0 && !stored.hasTaxLines) {
    plan.taxLines = attributes.taxLines;
    stored.hasTaxLines = true;
    taxSet = true;
  }
  return { plan, taxSet };
}

/** The savepoint each abbreviation write runs behind. */
const ABBREVIATION_SAVEPOINT = "mny_category_abbreviation";

/** The Money full name of the first file category written to `id`, for a warning. */
function attributesSubject(
  targets: readonly { entry: MappedCategoryAttributes; id: string }[],
  id: string,
): string {
  return targets.find((target) => target.id === id)?.entry.fullName ?? id;
}

/**
 * Write one abbreviation behind a savepoint. The holders read above are a
 * snapshot: a person may commit the same abbreviation on another category
 * while the import runs, and the unique index then refuses this write. That
 * refusal is the `duplicateCategoryAbbreviation` warning, as for a holder
 * seen up front, never an abort of the whole import; the category keeps the
 * other fields already written. Any other error is rethrown.
 */
async function writeAbbreviation(
  manager: EntityManager,
  userId: string,
  id: string,
  abbreviation: string,
  warnings: MnyWarning[],
  subject: () => string,
): Promise<boolean> {
  await manager.query(`SAVEPOINT ${ABBREVIATION_SAVEPOINT}`);
  try {
    await manager
      .getRepository(Category)
      .update({ id, userId }, { abbreviation });
    await manager.query(`RELEASE SAVEPOINT ${ABBREVIATION_SAVEPOINT}`);
    return true;
  } catch (error) {
    // ROLLBACK TO keeps the savepoint; release it too, so each refused
    // abbreviation does not leave one more savepoint on the transaction.
    await manager.query(`ROLLBACK TO SAVEPOINT ${ABBREVIATION_SAVEPOINT}`);
    await manager.query(`RELEASE SAVEPOINT ${ABBREVIATION_SAVEPOINT}`);
    // A payee holding the code is the namespace trigger's refusal
    // (PAYEE-ABBR-1), answered the same way.
    if (
      !isUniqueViolationOf(error, ABBREVIATION_UNIQUE_INDEX) &&
      !isAbbreviationNamespaceViolation(error)
    ) {
      throw error;
    }
    const holder = await findAbbreviationHolder(
      manager,
      userId,
      [abbreviation],
      { categoryId: id },
    );
    warnings.push({
      code: "duplicateCategoryAbbreviation",
      subject: subject(),
      detail: `szAls=${abbreviation}, kept on existing ${holder?.name ?? "category"}`,
    });
    return false;
  }
}

export async function writeCategoryAttributes(
  manager: EntityManager,
  userId: string,
  attributes: MappedCategoryAttributeSet,
  /** `MappedCategory.fullName` -> the Monize category it was written to. */
  categoryIdByFullName: ReadonlyMap<string, string>,
): Promise<WrittenCategoryAttributes> {
  const warnings: MnyWarning[] = [];
  const targets = [...attributes.byHandle.values()]
    .sort((a, b) => a.handle - b.handle)
    .map((entry) => ({
      entry,
      id: categoryIdByFullName.get(entry.fullName),
    }))
    .filter(
      (target): target is { entry: MappedCategoryAttributes; id: string } =>
        target.id !== undefined,
    );

  const stored = await readCategories(manager, userId, [
    ...new Set(targets.map((target) => target.id)),
  ]);
  const holders = await readAbbreviationHolders(manager, userId);

  const plans: CategoryPlan[] = [];
  let taxCategoriesSet = 0;
  let taxCategoriesKept = 0;
  for (const { entry, id } of targets) {
    const row = stored.get(id);
    if (!row) {
      continue;
    }
    const { plan, taxSet } = planCategory(row, entry, holders, warnings);
    if (taxSet === true) taxCategoriesSet += 1;
    if (taxSet === false) taxCategoriesKept += 1;
    if (Object.keys(plan).length > 1) {
      plans.push(plan);
    }
  }

  // Groups, then forms, then lines: only those a planned category takes.
  const groupsWanted = new Map<string, string>();
  const formsWanted = new Map<string, MappedTaxForm>();
  const linesWanted = new Map<string, MappedTaxLine>();
  const formByKey = new Map(attributes.forms.map((form) => [form.key, form]));
  const lineByKey = new Map(attributes.lines.map((line) => [line.key, line]));
  for (const plan of plans) {
    if (plan.groupName !== undefined) {
      groupsWanted.set(fold(plan.groupName), plan.groupName);
    }
    for (const taxLine of plan.taxLines ?? []) {
      formsWanted.set(
        taxLine.formKey,
        formByKey.get(taxLine.formKey) as MappedTaxForm,
      );
      if (taxLine.lineKey) {
        linesWanted.set(
          taxLine.lineKey,
          lineByKey.get(taxLine.lineKey) as MappedTaxLine,
        );
      }
    }
  }

  const groups = await resolveByName(manager, userId, groupsWanted, {
    label: "Category group",
    selectAll: `SELECT id, name FROM category_groups WHERE user_id = $1`,
    selectByName: `SELECT id FROM category_groups
                    WHERE user_id = $1 AND lower(name) = lower($2)`,
    nameOf: (name: string) => name,
    insert: async (name: string) =>
      returnedRows<{ id: string }>(
        await manager.query(
          `INSERT INTO category_groups (user_id, name) VALUES ($1, $2)
           ON CONFLICT DO NOTHING RETURNING id`,
          [userId, name],
        ),
      )[0]?.id,
  });
  const forms = await resolveByName(
    manager,
    userId,
    formsWanted,
    taxFormsTable(manager, userId),
  );
  const lines = await resolveLines(manager, userId, linesWanted, forms.idByKey);

  const repo = manager.getRepository(Category);
  let categoriesUpdated = 0;
  for (const plan of plans) {
    const fields = {
      ...(plan.groupName !== undefined
        ? { categoryGroupId: groups.idByKey.get(fold(plan.groupName)) }
        : {}),
      ...(plan.budgetMark !== undefined ? { budgetMark: plan.budgetMark } : {}),
      ...(plan.description !== undefined
        ? { description: plan.description }
        : {}),
      ...(plan.taxInclude !== undefined ? { taxInclude: true } : {}),
      ...(plan.taxTreatment !== undefined
        ? { taxTreatment: plan.taxTreatment }
        : {}),
    };
    const hasColumns = Object.keys(fields).length > 0;
    if (hasColumns) {
      await repo.update({ id: plan.id, userId }, fields);
    }
    // Only where the category had none (`hasTaxLines`, read under the row
    // lock), so the replace adds the file's lines and removes nothing.
    const taxLines = plan.taxLines ?? [];
    if (taxLines.length > 0) {
      await replaceCategoryTaxLines(manager, userId, [
        {
          categoryId: plan.id,
          lines: distinctTaxLines(
            taxLines.map((taxLine) => ({
              taxFormId: forms.idByKey.get(taxLine.formKey) as string,
              taxFormLineId: taxLine.lineKey
                ? (lines.idByKey.get(taxLine.lineKey) ?? null)
                : null,
              taxFormCopy: taxLine.copy,
              // Money has no tag requirement on a tax line (issue #3021).
              requiredTagIds: [],
              // The category's treatment, as the import set it; a category
              // the file left alone keeps its own, which the line follows
              // (null, issue #3047).
              taxTreatment: plan.taxTreatment ?? null,
              taxPercentage: null,
              payeeMode: "any",
              payeeIds: [],
            })),
          ),
        },
      ]);
    }
    const hasFields = hasColumns || taxLines.length > 0;
    const abbreviationSet =
      plan.abbreviation !== undefined &&
      (await writeAbbreviation(
        manager,
        userId,
        plan.id,
        plan.abbreviation,
        warnings,
        () => attributesSubject(targets, plan.id),
      ));
    if (hasFields || abbreviationSet) categoriesUpdated += 1;
  }

  return {
    groupsCreated: groups.created,
    groupsReused: groups.reused,
    taxFormsCreated: forms.created,
    taxFormsReused: forms.reused,
    taxFormLinesCreated: lines.created,
    taxFormLinesReused: lines.reused,
    categoriesUpdated,
    taxCategoriesSet,
    taxCategoriesKept,
    warnings,
  };
}

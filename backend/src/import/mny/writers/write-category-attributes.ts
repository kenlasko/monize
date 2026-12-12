import { EntityManager } from "typeorm";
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
import { normalizeAbbreviation } from "../../../categories/category-classification";
import {
  MappedCategoryAttributeSet,
  MappedCategoryAttributes,
  MappedTaxForm,
  MappedTaxLine,
} from "../map/map-category-attributes";
import { MnyCategoryAttributeCounts } from "../model/mny-import-job";
import { MnyWarning } from "../model/mny-warnings";

/**
 * Writes the category dialog's other settings -- group, Mark as,
 * abbreviation, comment, Include on Tax Reports and the tax form, line and
 * copy -- onto the categories `writeCategories` just created or matched
 * (docs/future-plans/category-tax-groups.md section 10.2). Runs on the
 * import's own manager, so it commits or rolls back with the rest.
 *
 * **Fill blanks only.** A category may already have existed (a re-import, or
 * a name match on a category a person made), so the import never overwrites
 * a value: it sets a field only where the row holds none -- a null group,
 * mark, abbreviation, treatment or copy, a null or blank description, a
 * `tax_include` of false -- and the form and line only as a pair, where the
 * row has no form. A brand-new category has every field blank, so it takes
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
  taxFormId: string | null;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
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
  taxFormKey?: string;
  taxFormLineKey?: string | null;
  taxFormCopy?: string;
}

const fold = (text: string): string => text.toLowerCase();

const lineMatchKey = (lineNumber: string | null, name: string): string =>
  `${fold(lineNumber ?? "")}|${fold(name)}`;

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
    tax_form_id: string | null;
    tax_form_line_id: string | null;
    tax_form_copy: string | null;
  }>(
    // Locked: the values are read to decide what to fill, and a person may
    // edit the same category while the import runs.
    await manager.query(
      `SELECT id, name, category_type, category_group_id, budget_mark,
              abbreviation, description, tax_include, tax_treatment,
              tax_form_id, tax_form_line_id, tax_form_copy
         FROM categories
        WHERE user_id = $1 AND id = ANY($2::uuid[])
        ORDER BY id
          FOR UPDATE`,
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
        taxFormId: row.tax_form_id,
        taxFormLineId: row.tax_form_line_id,
        taxFormCopy: row.tax_form_copy,
      },
    ]),
  );
}

/** Lower-cased abbreviation -> the category holding it, across the user's categories. */
async function readAbbreviationHolders(
  manager: EntityManager,
  userId: string,
): Promise<Map<string, { id: string; name: string }>> {
  const rows = returnedRows<{ id: string; name: string; abbreviation: string }>(
    await manager.query(
      `SELECT id, name, abbreviation FROM categories
        WHERE user_id = $1 AND abbreviation IS NOT NULL`,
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
  if (attributes.tax !== null && stored.taxFormId === null) {
    plan.taxFormKey = attributes.tax.formKey;
    plan.taxFormLineKey = attributes.tax.lineKey;
    // A key, not an id, as for the group above.
    stored.taxFormId = attributes.tax.formKey;
    taxSet = true;
    if (attributes.tax.copy !== null && stored.taxFormCopy === null) {
      plan.taxFormCopy = attributes.tax.copy;
      stored.taxFormCopy = attributes.tax.copy;
    }
  }
  return { plan, taxSet };
}

interface Resolved {
  readonly idByKey: Map<string, string>;
  created: number;
  reused: number;
}

/** The statements `resolveByName` runs for one table. */
interface NamedTable<T> {
  readonly label: string;
  /** `$1` user id: every row's id and name. */
  readonly selectAll: string;
  /** `$1` user id, `$2` name: the row that name matches, case-insensitively. */
  readonly selectByName: string;
  readonly nameOf: (item: T) => string;
  /** Inserts unless the name is taken; the new id, or undefined on a conflict. */
  readonly insert: (item: T) => Promise<string | undefined>;
}

/** Find-or-create by case-insensitive name: category groups and tax forms. */
async function resolveByName<T>(
  manager: EntityManager,
  userId: string,
  wanted: ReadonlyMap<string, T>,
  table: NamedTable<T>,
): Promise<Resolved> {
  const resolved: Resolved = { idByKey: new Map(), created: 0, reused: 0 };
  if (wanted.size === 0) {
    return resolved;
  }
  const existing = returnedRows<{ id: string; name: string }>(
    await manager.query(table.selectAll, [userId]),
  );
  const idByName = new Map(existing.map((row) => [fold(row.name), row.id]));
  for (const [key, item] of wanted) {
    const name = table.nameOf(item);
    const already = idByName.get(fold(name));
    if (already) {
      resolved.idByKey.set(key, already);
      resolved.reused += 1;
      continue;
    }
    const inserted = await table.insert(item);
    if (inserted) {
      resolved.created += 1;
      resolved.idByKey.set(key, inserted);
      idByName.set(fold(name), inserted);
      continue;
    }
    // Lost to a concurrent insert of the same name: adopt the winner.
    const winner = returnedRows<{ id: string }>(
      await manager.query(table.selectByName, [userId, name]),
    )[0];
    if (!winner) {
      throw new Error(
        `${table.label} insert for "${name}" conflicted but no row matches`,
      );
    }
    resolved.idByKey.set(key, winner.id);
    resolved.reused += 1;
  }
  return resolved;
}

async function resolveLines(
  manager: EntityManager,
  userId: string,
  wanted: ReadonlyMap<string, MappedTaxLine>,
  formIdByKey: ReadonlyMap<string, string>,
): Promise<Resolved> {
  const resolved: Resolved = { idByKey: new Map(), created: 0, reused: 0 };
  if (wanted.size === 0) {
    return resolved;
  }
  const formIds = [...new Set(formIdByKey.values())];
  const existing = returnedRows<{
    id: string;
    tax_form_id: string;
    line_number: string | null;
    name: string;
  }>(
    await manager.query(
      `SELECT id, tax_form_id, line_number, name FROM tax_form_lines
        WHERE user_id = $1 AND tax_form_id = ANY($2::uuid[])`,
      [userId, formIds],
    ),
  );
  const idByMatch = new Map(
    existing.map((row) => [
      `${row.tax_form_id}|${lineMatchKey(row.line_number, row.name)}`,
      row.id,
    ]),
  );
  for (const [key, line] of wanted) {
    const formId = formIdByKey.get(line.formKey) as string;
    const match = `${formId}|${lineMatchKey(line.lineNumber, line.name)}`;
    const already = idByMatch.get(match);
    if (already) {
      resolved.idByKey.set(key, already);
      resolved.reused += 1;
      continue;
    }
    const insertedId = returnedRows<{ id: string }>(
      await manager.query(
        `INSERT INTO tax_form_lines (user_id, tax_form_id, line_number, name, external_ref)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [userId, formId, line.lineNumber, line.name, line.externalRef],
      ),
    )[0]?.id;
    if (insertedId) {
      resolved.idByKey.set(key, insertedId);
      resolved.created += 1;
      idByMatch.set(match, insertedId);
      continue;
    }
    const winner = returnedRows<{ id: string }>(
      await manager.query(
        `SELECT id FROM tax_form_lines
          WHERE user_id = $1 AND tax_form_id = $2
            AND lower(coalesce(line_number, '')) = lower(coalesce($3::varchar, ''))
            AND lower(name) = lower($4)`,
        [userId, formId, line.lineNumber, line.name],
      ),
    )[0];
    if (!winner) {
      throw new Error(
        `Tax line insert for "${line.name}" conflicted but no row matches`,
      );
    }
    resolved.idByKey.set(key, winner.id);
    resolved.reused += 1;
  }
  return resolved;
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
    if (plan.taxFormKey !== undefined) {
      formsWanted.set(
        plan.taxFormKey,
        formByKey.get(plan.taxFormKey) as MappedTaxForm,
      );
    }
    if (plan.taxFormLineKey) {
      linesWanted.set(
        plan.taxFormLineKey,
        lineByKey.get(plan.taxFormLineKey) as MappedTaxLine,
      );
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
  const forms = await resolveByName(manager, userId, formsWanted, {
    label: "Tax form",
    selectAll: `SELECT id, name FROM tax_forms WHERE user_id = $1`,
    selectByName: `SELECT id FROM tax_forms
                    WHERE user_id = $1 AND lower(name) = lower($2)`,
    nameOf: (form: MappedTaxForm) => form.name,
    insert: async (form: MappedTaxForm) =>
      returnedRows<{ id: string }>(
        await manager.query(
          `INSERT INTO tax_forms (user_id, name, jurisdiction, external_ref)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING RETURNING id`,
          [userId, form.name, form.jurisdiction, form.externalRef],
        ),
      )[0]?.id,
  });
  const lines = await resolveLines(manager, userId, linesWanted, forms.idByKey);

  const repo = manager.getRepository(Category);
  for (const plan of plans) {
    await repo.update(
      { id: plan.id, userId },
      {
        ...(plan.groupName !== undefined
          ? { categoryGroupId: groups.idByKey.get(fold(plan.groupName)) }
          : {}),
        ...(plan.budgetMark !== undefined
          ? { budgetMark: plan.budgetMark }
          : {}),
        ...(plan.abbreviation !== undefined
          ? { abbreviation: plan.abbreviation }
          : {}),
        ...(plan.description !== undefined
          ? { description: plan.description }
          : {}),
        ...(plan.taxInclude !== undefined ? { taxInclude: true } : {}),
        ...(plan.taxTreatment !== undefined
          ? { taxTreatment: plan.taxTreatment }
          : {}),
        ...(plan.taxFormKey !== undefined
          ? {
              taxFormId: forms.idByKey.get(plan.taxFormKey),
              taxFormLineId: plan.taxFormLineKey
                ? lines.idByKey.get(plan.taxFormLineKey)
                : null,
            }
          : {}),
        ...(plan.taxFormCopy !== undefined
          ? { taxFormCopy: plan.taxFormCopy }
          : {}),
      },
    );
  }

  return {
    groupsCreated: groups.created,
    groupsReused: groups.reused,
    taxFormsCreated: forms.created,
    taxFormsReused: forms.reused,
    taxFormLinesCreated: lines.created,
    taxFormLinesReused: lines.reused,
    categoriesUpdated: plans.length,
    taxCategoriesSet,
    taxCategoriesKept,
    warnings,
  };
}

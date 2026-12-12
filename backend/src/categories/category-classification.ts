import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { EntityManager, QueryFailedError } from "typeorm";
import { tr } from "../i18n/translate";
import {
  abbreviationTaken,
  findAbbreviationHolder,
} from "../common/abbreviation-namespace";
import { returnedRows } from "../common/db/query-result";
import { CategoryGroup } from "./entities/category-group.entity";
import {
  taxFormLineNotFound,
  taxFormNotFound,
} from "../tax-forms/tax-form-errors";
import { CategoryType } from "./category-type.util";
import {
  BUDGET_MARKS_BY_CATEGORY_TYPE,
  BudgetMark,
  TAX_TREATMENTS_BY_CATEGORY_TYPE,
  TaxTreatment,
  budgetMarkFits,
  defaultTaxTreatment,
  taxTreatmentFits,
  treatmentTakesPercentage,
} from "./category-tax.types";

/**
 * The checks every write of a category's group, budget mark and abbreviation
 * goes through (docs/specs/category-tax-groups.md sections 6 and 7:
 * CT-1, CT-5). Each takes the write's own manager, so a refusal runs inside
 * the transaction that would have written and nothing is written before it.
 */

/** The partial unique index on `(user_id, lower(abbreviation))` (CT-5). */
export const ABBREVIATION_UNIQUE_INDEX = "uq_categories_user_abbreviation";

/** The stable code sent with a category save refused for a taken abbreviation. */
export const CATEGORY_ABBREVIATION_TAKEN = "CATEGORY_ABBREVIATION_TAKEN";

/** The case-insensitive unique index on a group's name. */
export const CATEGORY_GROUP_NAME_UNIQUE_INDEX = "uq_category_groups_user_name";

/** A value a type change or a move cleared because it no longer fit (CT-1). */
export interface ClearedCategoryValue {
  readonly categoryId: string;
  readonly name: string;
  readonly field: "budgetMark" | "taxTreatment";
  readonly previous: string;
}

/**
 * A cleared value as a move's undo entry keeps it: a tax treatment carries the
 * percentage cleared with it, so the undo can write both back. The response's
 * `clearedValues` omit it (`publicClearedValue`).
 */
export interface ClearedCategoryValueRecord extends ClearedCategoryValue {
  readonly previousPercentage?: number | null;
}

/** The response shape of a cleared value: the record without its percentage. */
export function publicClearedValue(
  value: ClearedCategoryValueRecord,
): ClearedCategoryValue {
  return {
    categoryId: value.categoryId,
    name: value.name,
    field: value.field,
    previous: value.previous,
  };
}

/**
 * Optional text as stored: trimmed, and null when nothing is left.
 * `undefined` (not in the request) stays `undefined`.
 */
export function normalizeOptionalText(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined || value === null) return value;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** An abbreviation as stored. */
export const normalizeAbbreviation = normalizeOptionalText;

/** Whether `error` is a unique violation of the named index. */
export function isUniqueViolationOf(error: unknown, index: string): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driver = error.driverError as
    { code?: string; constraint?: string } | undefined;
  return driver?.code === "23505" && driver.constraint === index;
}

export function categoryGroupNotFound(id: string): NotFoundException {
  return new NotFoundException(
    tr("errors.categoryGroups.notFound", `Category group ${id} not found`, {
      id,
    }),
  );
}

export function categoryGroupInReports(count: number): ConflictException {
  return new ConflictException(
    tr(
      "errors.categoryGroups.inReports",
      `${count} saved custom reports filter on this group; delete with clearReferences=true to remove it from their filters`,
      { count },
    ),
  );
}

export function categoryGroupNameConflict(name: string): ConflictException {
  return new ConflictException(
    tr(
      "errors.categoryGroups.nameConflict",
      `A category group named "${name}" already exists`,
      { name },
    ),
  );
}

export function abbreviationConflict(
  abbreviation: string,
  holderName?: string,
): ConflictException {
  // `errorCode` is stable across locales, so the category form can put the
  // refusal on the abbreviation field without reading the translated text.
  return new ConflictException({
    message: holderName
      ? tr(
          "errors.categories.abbreviationTaken",
          `The abbreviation "${abbreviation}" is already used by ${holderName}`,
          { abbreviation, name: holderName },
        )
      : tr(
          "errors.categories.abbreviationTakenGeneric",
          `The abbreviation "${abbreviation}" is already used by another category`,
          { abbreviation },
        ),
    errorCode: CATEGORY_ABBREVIATION_TAKEN,
  });
}

/**
 * The group is one of `userId`'s, read on the write's manager. The composite
 * foreign key refuses another owner's group too; this refuses it first, with
 * a 404 rather than a constraint error.
 */
export async function assertCategoryGroupOwned(
  m: EntityManager,
  userId: string,
  groupId: string,
): Promise<void> {
  const found = await m.getRepository(CategoryGroup).findOne({
    where: { id: groupId, userId },
    select: ["id"],
  });
  if (!found) throw categoryGroupNotFound(groupId);
}

/**
 * No other category of `userId` holds `abbreviation`, compared as the unique
 * index compares it (case-insensitively). The index still decides a race;
 * the write maps its violation to the same 409.
 */
export async function assertAbbreviationFree(
  m: EntityManager,
  userId: string,
  abbreviation: string,
  excludeCategoryId?: string,
): Promise<void> {
  // One namespace with payee abbreviations (PAYEE-ABBR-1).
  const holder = await findAbbreviationHolder(m, userId, [abbreviation], {
    categoryId: excludeCategoryId,
  });
  if (!holder) return;
  if (holder.kind === "category") {
    throw abbreviationConflict(abbreviation, holder.name);
  }
  throw abbreviationTaken(CATEGORY_ABBREVIATION_TAKEN, abbreviation, holder);
}

/** Refuses a budget mark the category's type does not take (CT-1). */
export function assertBudgetMarkFits(
  mark: BudgetMark,
  type: CategoryType,
): void {
  if (budgetMarkFits(mark, type)) return;
  throw new BadRequestException(
    tr(
      "errors.categories.budgetMarkMismatch",
      `${mark} is not a budget mark for a ${type} category; use one of ${BUDGET_MARKS_BY_CATEGORY_TYPE[type].join(", ")}`,
      {
        mark,
        type,
        allowed: BUDGET_MARKS_BY_CATEGORY_TYPE[type].join(", "),
      },
    ),
  );
}

/**
 * Clear, on `rootId` and every descendant, a budget mark its (possibly new)
 * type does not take, and return what was cleared (CT-1). Run after a move
 * or a type change has re-typed the subtree, in the same transaction, so the
 * stored marks never disagree with the types. The rows are locked before they
 * are read, and the clear is keyed on the mark that was read.
 */
export async function clearUnfitBudgetMarks(
  m: EntityManager,
  userId: string,
  rootId: string,
): Promise<ClearedCategoryValue[]> {
  const candidates = returnedRows<{
    id: string;
    name: string;
    category_type: CategoryType;
    budget_mark: BudgetMark;
  }>(
    await m.query(
      `WITH RECURSIVE sub AS (
         SELECT id, 0 AS depth FROM categories WHERE id = $2 AND user_id = $1
         UNION ALL
         SELECT c.id, sub.depth + 1 FROM categories c
           JOIN sub ON c.parent_id = sub.id
          WHERE c.user_id = $1 AND sub.depth < 64
       )
       SELECT c.id, c.name, c.category_type, c.budget_mark
         FROM categories c
        WHERE c.id IN (SELECT id FROM sub) AND c.budget_mark IS NOT NULL
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, rootId],
    ),
  );
  const unfit = candidates.filter(
    (row) =>
      row.budget_mark != null &&
      !budgetMarkFits(row.budget_mark, row.category_type),
  );
  for (const row of unfit) {
    await m.query(
      `UPDATE categories SET budget_mark = NULL
        WHERE id = $1 AND user_id = $2 AND budget_mark = $3`,
      [row.id, userId, row.budget_mark],
    );
  }
  return unfit.map((row) => ({
    categoryId: row.id,
    name: row.name,
    field: "budgetMark",
    previous: row.budget_mark,
  }));
}

/** Refuses a tax treatment the category's type does not take (CT-1). */
export function assertTaxTreatmentFits(
  treatment: TaxTreatment,
  type: CategoryType,
): void {
  if (taxTreatmentFits(treatment, type)) return;
  throw new BadRequestException(
    tr(
      "errors.categories.taxTreatmentMismatch",
      `${treatment} is not a tax treatment for a ${type} category; use one of ${TAX_TREATMENTS_BY_CATEGORY_TYPE[type].join(", ")}`,
      {
        treatment,
        type,
        allowed: TAX_TREATMENTS_BY_CATEGORY_TYPE[type].join(", "),
      },
    ),
  );
}

/** The six tax fields of a category (docs/specs/category-tax-groups.md section 5). */
export interface CategoryTaxFields {
  taxInclude: boolean;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxFormId: string | null;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
}

/** The tax fields of a category nothing has set. */
export const EMPTY_TAX_FIELDS: Readonly<CategoryTaxFields> = {
  taxInclude: false,
  taxTreatment: null,
  taxPercentage: null,
  taxFormId: null,
  taxFormLineId: null,
  taxFormCopy: null,
};

/** The tax fields a create or update request may carry; `undefined` is "not sent". */
export type CategoryTaxRequest = Partial<CategoryTaxFields>;

/** An empty or whitespace-only copy is no copy. */
export const normalizeTaxFormCopy = normalizeOptionalText;

/**
 * The tax fields a write leaves on a category of `type`, from the stored
 * ones (`current`) and the request, refusing before any write what the
 * rules forbid. Every read takes the write's own manager (CT-1 to CT-4,
 * docs/specs/category-tax-groups.md sections 3 and 6):
 *
 * - the treatment must fit the type, except the stored treatment resent
 *   unchanged beside a move or a type change, which `clearUnfitTaxTreatments`
 *   clears and reports instead;
 * - ticking `taxInclude` with no treatment sets the type's default;
 * - a percentage exists only with DEDUCTIBLE or CREDIT: sent with another
 *   treatment it is refused (the stored one resent beside a treatment change
 *   is dropped), and changing the treatment away clears it (CT-3);
 * - a line needs a form, belongs to it, and both are the caller's (CT-2),
 *   refused here before the foreign key would; changing the form without
 *   naming a line clears the line;
 * - unticking `taxInclude` clears nothing (CT-4).
 */
export async function resolveCategoryTaxFields(
  m: EntityManager,
  userId: string,
  current: CategoryTaxFields,
  request: CategoryTaxRequest,
  type: CategoryType,
  options: { retypedOrMoved?: boolean } = {},
): Promise<CategoryTaxFields> {
  const next: CategoryTaxFields = { ...current };
  if (request.taxInclude !== undefined) next.taxInclude = request.taxInclude;

  if (request.taxTreatment !== undefined) {
    const requested = request.taxTreatment;
    if (requested !== null && !taxTreatmentFits(requested, type)) {
      const resent = requested === current.taxTreatment;
      if (!(resent && options.retypedOrMoved)) {
        assertTaxTreatmentFits(requested, type);
      }
    }
    next.taxTreatment = requested;
  }
  if (request.taxInclude === true && next.taxTreatment === null) {
    next.taxTreatment = defaultTaxTreatment(type);
  }

  // Percentage (CT-3).
  const treatmentChanged = next.taxTreatment !== current.taxTreatment;
  if (request.taxPercentage !== undefined) {
    const resentStale =
      treatmentChanged && request.taxPercentage === current.taxPercentage;
    if (request.taxPercentage !== null && !resentStale) {
      if (!treatmentTakesPercentage(next.taxTreatment)) {
        throw new BadRequestException(
          tr(
            "errors.categories.taxPercentageNotAllowed",
            "A tax percentage applies only to a deductible or credit treatment",
          ),
        );
      }
      next.taxPercentage = request.taxPercentage;
    } else if (request.taxPercentage === null) {
      next.taxPercentage = null;
    }
  }
  if (!treatmentTakesPercentage(next.taxTreatment)) next.taxPercentage = null;

  // Form and line (CT-2).
  if (request.taxFormId !== undefined) {
    next.taxFormId = request.taxFormId;
    if (request.taxFormId !== current.taxFormId) next.taxFormLineId = null;
  }
  if (request.taxFormLineId !== undefined) {
    next.taxFormLineId = request.taxFormLineId;
  }
  if (next.taxFormId === null && next.taxFormLineId !== null) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxFormLineNeedsForm",
        "A tax form line needs its tax form",
      ),
    );
  }
  if (next.taxFormId !== null && next.taxFormId !== current.taxFormId) {
    await assertTaxFormOwned(m, userId, next.taxFormId);
  }
  if (
    next.taxFormLineId !== null &&
    (next.taxFormLineId !== current.taxFormLineId ||
      next.taxFormId !== current.taxFormId)
  ) {
    await assertTaxFormLineOfForm(
      m,
      userId,
      next.taxFormLineId,
      next.taxFormId as string,
    );
  }

  if (request.taxFormCopy !== undefined) {
    next.taxFormCopy = request.taxFormCopy;
  }
  return next;
}

/** The form is one of `userId`'s; a 404 rather than the foreign key's error. */
export async function assertTaxFormOwned(
  m: EntityManager,
  userId: string,
  formId: string,
): Promise<void> {
  const rows = returnedRows<{ id: string }>(
    await m.query(`SELECT id FROM tax_forms WHERE id = $1 AND user_id = $2`, [
      formId,
      userId,
    ]),
  );
  if (rows.length === 0) throw taxFormNotFound(formId);
}

/**
 * The line is one of `userId`'s and belongs to `formId` (CT-2): a missing or
 * foreign line is a 404, another form's own line a 400.
 */
export async function assertTaxFormLineOfForm(
  m: EntityManager,
  userId: string,
  lineId: string,
  formId: string,
): Promise<void> {
  const rows = returnedRows<{ tax_form_id: string }>(
    await m.query(
      `SELECT tax_form_id FROM tax_form_lines WHERE id = $1 AND user_id = $2`,
      [lineId, userId],
    ),
  );
  if (rows.length === 0) throw taxFormLineNotFound(lineId);
  if (rows[0].tax_form_id !== formId) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxFormLineMismatch",
        `Tax form line ${lineId} does not belong to the category's tax form`,
        { id: lineId },
      ),
    );
  }
}

/**
 * Clear, on `rootId` and every descendant, a tax treatment its (possibly
 * new) type does not take, with the percentage that went with it, and return
 * what was cleared (CT-1). The sibling of `clearUnfitBudgetMarks`, run beside
 * it in the same transaction; the form, line, copy and `taxInclude` stay
 * (CT-4). Rows are locked before they are read and the clear is keyed on the
 * treatment that was read.
 */
export async function clearUnfitTaxTreatments(
  m: EntityManager,
  userId: string,
  rootId: string,
): Promise<ClearedCategoryValueRecord[]> {
  const candidates = returnedRows<{
    id: string;
    name: string;
    category_type: CategoryType;
    tax_treatment: TaxTreatment;
    tax_percentage: string | number | null;
  }>(
    await m.query(
      `WITH RECURSIVE sub AS (
         SELECT id, 0 AS depth FROM categories WHERE id = $2 AND user_id = $1
         UNION ALL
         SELECT c.id, sub.depth + 1 FROM categories c
           JOIN sub ON c.parent_id = sub.id
          WHERE c.user_id = $1 AND sub.depth < 64
       )
       SELECT c.id, c.name, c.category_type, c.tax_treatment,
              c.tax_percentage
         FROM categories c
        WHERE c.id IN (SELECT id FROM sub) AND c.tax_treatment IS NOT NULL
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, rootId],
    ),
  );
  const unfit = candidates.filter(
    (row) =>
      row.tax_treatment != null &&
      !taxTreatmentFits(row.tax_treatment, row.category_type),
  );
  for (const row of unfit) {
    await m.query(
      `UPDATE categories SET tax_treatment = NULL, tax_percentage = NULL
        WHERE id = $1 AND user_id = $2 AND tax_treatment = $3`,
      [row.id, userId, row.tax_treatment],
    );
  }
  return unfit.map((row) => ({
    categoryId: row.id,
    name: row.name,
    field: "taxTreatment",
    previous: row.tax_treatment,
    previousPercentage:
      row.tax_percentage === null || row.tax_percentage === undefined
        ? null
        : Number(row.tax_percentage),
  }));
}

/** What `applyTaxToDescendants` did. */
export interface TaxAppliedToDescendants {
  /** Descendants whose tax fields changed. */
  changed: number;
  /** Descendants whose type the treatment does not fit; left as they were. */
  skippedCategoryIds: string[];
}

/** One descendant's six tax fields, as an undo entry keeps them. */
export interface DescendantTaxFields extends CategoryTaxFields {
  id: string;
}

/**
 * What `applyTaxToDescendants` reports, plus the fields each changed
 * descendant held before, for the edit's undo entry.
 */
export interface DescendantTaxChange {
  applied: TaxAppliedToDescendants;
  previous: DescendantTaxFields[];
}

/**
 * Copy the six tax fields of `source` to every descendant whose type its
 * treatment fits (CT-1, docs/specs/category-tax-groups.md section
 * 8.1); a descendant it does not fit is skipped and named. A source with no
 * treatment fits every type. The descendants are locked before they are
 * read, and a row already holding the values is not rewritten.
 */
export async function applyTaxToDescendants(
  m: EntityManager,
  userId: string,
  rootId: string,
  source: CategoryTaxFields,
): Promise<DescendantTaxChange> {
  const rows = returnedRows<{
    id: string;
    category_type: CategoryType;
    tax_include: boolean;
    tax_treatment: TaxTreatment | null;
    tax_percentage: string | null;
    tax_form_id: string | null;
    tax_form_line_id: string | null;
    tax_form_copy: string | null;
  }>(
    await m.query(
      `WITH RECURSIVE sub AS (
         SELECT id, 0 AS depth FROM categories WHERE id = $2 AND user_id = $1
         UNION ALL
         SELECT c.id, sub.depth + 1 FROM categories c
           JOIN sub ON c.parent_id = sub.id
          WHERE c.user_id = $1 AND sub.depth < 64
       )
       SELECT c.id, c.category_type, c.tax_include, c.tax_treatment,
              c.tax_percentage, c.tax_form_id, c.tax_form_line_id,
              c.tax_form_copy
         FROM categories c
        WHERE c.id IN (SELECT id FROM sub) AND c.id <> $2
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, rootId],
    ),
  );
  const skippedCategoryIds: string[] = [];
  const toChange: string[] = [];
  const previous: DescendantTaxFields[] = [];
  for (const row of rows) {
    if (
      source.taxTreatment !== null &&
      !taxTreatmentFits(source.taxTreatment, row.category_type)
    ) {
      skippedCategoryIds.push(row.id);
      continue;
    }
    const same =
      row.tax_include === source.taxInclude &&
      row.tax_treatment === source.taxTreatment &&
      (row.tax_percentage === null ? null : Number(row.tax_percentage)) ===
        source.taxPercentage &&
      row.tax_form_id === source.taxFormId &&
      row.tax_form_line_id === source.taxFormLineId &&
      row.tax_form_copy === source.taxFormCopy;
    if (same) continue;
    toChange.push(row.id);
    previous.push({
      id: row.id,
      taxInclude: row.tax_include,
      taxTreatment: row.tax_treatment,
      taxPercentage:
        row.tax_percentage === null ? null : Number(row.tax_percentage),
      taxFormId: row.tax_form_id,
      taxFormLineId: row.tax_form_line_id,
      taxFormCopy: row.tax_form_copy,
    });
  }
  if (toChange.length > 0) {
    await m.query(
      `UPDATE categories
          SET tax_include = $3, tax_treatment = $4, tax_percentage = $5,
              tax_form_id = $6, tax_form_line_id = $7, tax_form_copy = $8
        WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [
        userId,
        toChange,
        source.taxInclude,
        source.taxTreatment,
        source.taxPercentage,
        source.taxFormId,
        source.taxFormLineId,
        source.taxFormCopy,
      ],
    );
  }
  return {
    applied: { changed: toChange.length, skippedCategoryIds },
    previous,
  };
}

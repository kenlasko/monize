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
  CategoryTaxLineInput,
  CategoryTaxLineRef,
  copyTaxLines,
  normalizeTaxLine,
  normalizeTaxLines,
  sameTaxLines,
  taxLineKey,
} from "./category-tax-line.types";
import {
  assertTaxLinesValid,
  loadCategoryTaxLines,
  replaceCategoryTaxLines,
} from "./category-tax-lines";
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
  /** `taxLineTreatment`: the treatment of one or more of its tax form lines (issue #3047). */
  readonly field: "budgetMark" | "taxTreatment" | "taxLineTreatment";
  readonly previous: string;
}

/**
 * A cleared value as a move's undo entry keeps it: a tax treatment carries the
 * percentage cleared with it, so the undo can write both back, and a tax form
 * line's treatment (`taxLineTreatment`, issue #3047) names its line by form,
 * line and copy. The response's `clearedValues` omit the percentage and the
 * line treatments (`publicClearedValues`).
 */
export interface ClearedCategoryValueRecord {
  readonly categoryId: string;
  readonly name: string;
  readonly field: ClearedCategoryValue["field"];
  readonly previous: string;
  readonly previousPercentage?: number | null;
  readonly taxLine?: ClearedTaxLineKey;
}

/** The form, line and copy that name a tax form line whose treatment was cleared. */
export type ClearedTaxLineKey = Pick<
  CategoryTaxLineRef,
  "taxFormId" | "taxFormLineId" | "taxFormCopy"
>;

/**
 * The response shape of the cleared values, without the percentage: each
 * category's mark and treatment, and once per category whose tax form lines
 * lost a treatment (the first one cleared), which those lines now follow the
 * category's own for.
 */
export function publicClearedValues(
  values: readonly ClearedCategoryValueRecord[],
): ClearedCategoryValue[] {
  const listed = new Set<string>();
  return values.flatMap((value) => {
    const key = `${value.categoryId}|${value.field}`;
    if (listed.has(key)) return [];
    listed.add(key);
    return [
      {
        categoryId: value.categoryId,
        name: value.name,
        field: value.field,
        previous: value.previous,
      },
    ];
  });
}

/**
 * `lines` with the treatments `cleared` names for `categoryId` cleared, as
 * the write left them (`clearUnfitLinkTreatments`).
 */
export function withClearedLinkTreatments(
  lines: readonly CategoryTaxLineRef[],
  categoryId: string,
  cleared: readonly ClearedCategoryValueRecord[],
): CategoryTaxLineRef[] {
  const keys = new Set(
    cleared
      .filter(
        (value) =>
          value.categoryId === categoryId && value.field === "taxLineTreatment",
      )
      .flatMap((value) => (value.taxLine ? [taxLineKey(value.taxLine)] : [])),
  );
  return lines.map((line) =>
    keys.has(taxLineKey(line))
      ? { ...line, taxTreatment: null, taxPercentage: null }
      : { ...line },
  );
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

/**
 * The tax fields of a category (docs/specs/category-tax-groups.md section 5):
 * three columns of its row and the tax form lines it is reported on, the rows
 * of `category_tax_lines` (issue #3016).
 */
export interface CategoryTaxFields {
  taxInclude: boolean;
  taxTreatment: TaxTreatment | null;
  taxPercentage: number | null;
  taxLines: CategoryTaxLineRef[];
}

/** The tax fields of a category nothing has set. */
export const EMPTY_TAX_FIELDS: Readonly<CategoryTaxFields> = Object.freeze({
  taxInclude: false,
  taxTreatment: null,
  taxPercentage: null,
  taxLines: [],
});

/** The tax fields a create or update request may carry; `undefined` is "not sent". */
export type CategoryTaxRequest = Partial<
  Omit<CategoryTaxFields, "taxLines">
> & { taxLines?: readonly CategoryTaxLineInput[] };

/** Whether two sets of tax fields hold the same values. */
export function sameTaxFields(
  a: CategoryTaxFields,
  b: CategoryTaxFields,
): boolean {
  return (
    a.taxInclude === b.taxInclude &&
    a.taxTreatment === b.taxTreatment &&
    a.taxPercentage === b.taxPercentage &&
    sameTaxLines(a.taxLines, b.taxLines)
  );
}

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
 * - the tax form lines, when sent, replace the stored list; each names a
 *   form of the caller's and, optionally, a line of that form (CT-2), and no
 *   link is named twice, refused here before the foreign keys and the unique
 *   link constraint would. A list equal to the stored one is no change and
 *   is not looked up again;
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
  const next: CategoryTaxFields = {
    ...current,
    taxLines: copyTaxLines(current.taxLines),
  };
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

  // Form lines (CT-2), each with its treatment (CT-1, CT-3, issue #3047).
  if (request.taxLines !== undefined) {
    const lines = normalizeTaxLines(
      keepStoredLinkFields(
        keepStoredPayeeRules(
          keepStoredRequiredTags(request.taxLines, current.taxLines),
          current.taxLines,
        ),
        current.taxLines,
        // A line added beside a move or a type change starts from the
        // category's treatment as the clear leaves it.
        withoutUnfitTreatment(next, type),
      ),
    ).map((line, index) =>
      resolveLinkTreatment(
        line,
        request.taxLines?.[index],
        current.taxLines,
        type,
        options,
      ),
    );
    if (!sameTaxLines(lines, current.taxLines)) {
      await assertTaxLinesValid(m, userId, lines);
    }
    next.taxLines = lines;
  }
  return next;
}

/**
 * Refuse a tax form line's treatment the category's type does not take
 * (CT-1), or a percentage beside a treatment that takes none (CT-3): the
 * checks `resolveCategoryTaxFields` applies to a link, for a caller that
 * prepares one link before the write (an assistant card).
 */
export function assertLinkTreatmentValid(
  treatment: TaxTreatment | null,
  percentage: number | null,
  type: CategoryType,
): void {
  if (treatment !== null) assertTaxTreatmentFits(treatment, type);
  if (percentage !== null && !treatmentTakesPercentage(treatment)) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxPercentageNotAllowed",
        "A tax percentage applies only to a deductible or credit treatment",
      ),
    );
  }
}

/**
 * The request's links, each one that does not say how it is treated
 * (`taxTreatment` absent) given the treatment and percentage of the stored
 * link of the same form, line and copy, or, for a link not stored yet, the
 * category's own (`fallback`, as the write leaves it): a client that does not
 * know about per-line treatments (issue #3047) resending the list does not
 * clear them, and a line added without one starts with the category's. A
 * percentage sent without a treatment claims under the one the line keeps
 * (the category's, on a line that follows it). A
 * treatment sent without a percentage keeps the stored link's percentage,
 * which `resolveLinkTreatment` drops when the treatment takes none.
 */
export function keepStoredLinkFields(
  requested: readonly CategoryTaxLineInput[],
  stored: readonly CategoryTaxLineRef[],
  fallback: Pick<CategoryTaxFields, "taxTreatment" | "taxPercentage">,
): CategoryTaxLineInput[] {
  const storedByKey = new Map(stored.map((line) => [taxLineKey(line), line]));
  return requested.map((line) => {
    const held = storedByKey.get(taxLineKey(normalizeTaxLine(line)));
    if (line.taxTreatment === undefined) {
      const kept = held ?? fallback;
      // A percentage sent alone claims under the treatment the line keeps
      // (on a line following its category, the category's).
      const taxTreatment =
        kept.taxTreatment ?? (held ? fallback.taxTreatment : null);
      return line.taxPercentage !== undefined
        ? { ...line, taxTreatment, taxPercentage: line.taxPercentage }
        : {
            ...line,
            taxTreatment: kept.taxTreatment,
            taxPercentage: kept.taxPercentage,
          };
    }
    if (line.taxPercentage === undefined) {
      return { ...line, taxPercentage: held?.taxPercentage ?? null };
    }
    return line;
  });
}

/**
 * One link as the write stores it, refusing what the rules forbid: its
 * treatment must fit the category's type, except the stored treatment
 * resent unchanged beside a move or a type change, which
 * `clearUnfitTaxTreatments` clears instead (CT-1); a percentage sent with a
 * treatment that takes none is refused, and one carried over from the
 * stored link or the category is dropped (CT-3).
 */
function resolveLinkTreatment(
  line: CategoryTaxLineRef,
  sent: CategoryTaxLineInput | undefined,
  stored: readonly CategoryTaxLineRef[],
  type: CategoryType,
  options: { retypedOrMoved?: boolean },
): CategoryTaxLineRef {
  const held = stored.find((link) => taxLineKey(link) === taxLineKey(line));
  const treatment = line.taxTreatment;
  if (treatment !== null && !taxTreatmentFits(treatment, type)) {
    const resent =
      sent?.taxTreatment === undefined || held?.taxTreatment === treatment;
    if (!(resent && options.retypedOrMoved)) {
      assertTaxTreatmentFits(treatment, type);
    }
  }
  if (line.taxPercentage === null || treatmentTakesPercentage(treatment)) {
    return line;
  }
  const sentPercentage =
    sent?.taxPercentage !== undefined && sent.taxPercentage !== null;
  const resentStale =
    held !== undefined &&
    held.taxPercentage === line.taxPercentage &&
    held.taxTreatment !== treatment;
  if (sentPercentage && !resentStale) {
    throw new BadRequestException(
      tr(
        "errors.categories.taxPercentageNotAllowed",
        "A tax percentage applies only to a deductible or credit treatment",
      ),
    );
  }
  return { ...line, taxPercentage: null };
}

/**
 * `fields` as `clearUnfitTaxTreatments` leaves them on a category of `type`:
 * a treatment the type does not take, the category's or a tax form line's
 * (issue #3047), is cleared with its percentage, and everything else stays
 * (CT-1, CT-4). What a preview shows for a move or a type change, by the rule
 * the write's clear applies.
 */
export function withoutUnfitTreatment(
  fields: CategoryTaxFields,
  type: CategoryType,
): CategoryTaxFields {
  const unfit = (treatment: TaxTreatment | null) =>
    treatment !== null && !taxTreatmentFits(treatment, type);
  if (
    !unfit(fields.taxTreatment) &&
    !fields.taxLines.some((line) => unfit(line.taxTreatment))
  ) {
    return fields;
  }
  return {
    ...fields,
    ...(unfit(fields.taxTreatment) && {
      taxTreatment: null,
      taxPercentage: null,
    }),
    taxLines: fields.taxLines.map((line) =>
      unfit(line.taxTreatment)
        ? { ...line, taxTreatment: null, taxPercentage: null }
        : line,
    ),
  };
}

/**
 * The request's links, each one that does not say which tags it requires
 * (`requiredTagIds` absent) given the tags the stored link of the same form,
 * line and copy requires: a client that does not know about required tags
 * (issue #3021) resending the list does not clear them. An explicit empty
 * list clears them.
 */
export function keepStoredRequiredTags(
  requested: readonly CategoryTaxLineInput[],
  stored: readonly CategoryTaxLineRef[],
): CategoryTaxLineInput[] {
  const storedTags = new Map(
    stored.map((line) => [taxLineKey(line), line.requiredTagIds]),
  );
  return requested.map((line) =>
    line.requiredTagIds !== undefined
      ? line
      : {
          ...line,
          requiredTagIds:
            storedTags.get(taxLineKey(normalizeTaxLine(line))) ?? [],
        },
  );
}

/**
 * The request's links, each one that says nothing of its payees (neither
 * `payeeMode` nor `payeeIds`) given the payee rule of the stored link of the
 * same form, line and copy: a client that does not know about payee rules
 * (issue #3044) resending the list does not clear them. An explicit `any`
 * clears them. `payeeIds` without `payeeMode` is refused (400): whether the
 * ids are counted or left out is not something to guess, nor to drop.
 */
export function keepStoredPayeeRules(
  requested: readonly CategoryTaxLineInput[],
  stored: readonly CategoryTaxLineRef[],
): CategoryTaxLineInput[] {
  const storedRules = new Map(stored.map((line) => [taxLineKey(line), line]));
  return requested.map((line) => {
    if (line.payeeMode !== undefined && line.payeeMode !== null) return line;
    if (line.payeeIds !== undefined && line.payeeIds !== null) {
      throw new BadRequestException(
        tr(
          "errors.categories.taxLinePayeeIdsNeedMode",
          'A tax form line\'s payeeIds need a payeeMode: "only" to count just those payees, "except" to count every other one.',
        ),
      );
    }
    const kept = storedRules.get(taxLineKey(normalizeTaxLine(line)));
    return {
      ...line,
      payeeMode: kept?.payeeMode ?? "any",
      payeeIds: kept?.payeeIds ?? [],
    };
  });
}

/**
 * Clear, on `rootId` and every descendant, a tax treatment its (possibly
 * new) type does not take, with the percentage that went with it, and return
 * what was cleared (CT-1). The sibling of `clearUnfitBudgetMarks`, run beside
 * it in the same transaction; the tax form lines and `taxInclude` stay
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
  const clearedLinks = await clearUnfitLinkTreatments(m, userId, rootId);
  const clearedCategories = unfit.map((row): ClearedCategoryValueRecord => ({
    categoryId: row.id,
    name: row.name,
    field: "taxTreatment",
    previous: row.tax_treatment,
    previousPercentage:
      row.tax_percentage === null || row.tax_percentage === undefined
        ? null
        : Number(row.tax_percentage),
  }));
  return [...clearedCategories, ...clearedLinks];
}

/**
 * Clear, on the tax form lines of `rootId` and every descendant, a treatment
 * the category's (possibly new) type does not take, with its percentage
 * (CT-1, issue #3047), and return what was cleared, each line named by its
 * form, line and copy for the undo. The line then reports its category's own
 * treatment, which `clearUnfitTaxTreatments` has made fit. The links are
 * locked before they are read; the clear is keyed on the treatment read.
 */
async function clearUnfitLinkTreatments(
  m: EntityManager,
  userId: string,
  rootId: string,
): Promise<ClearedCategoryValueRecord[]> {
  const links = returnedRows<{
    id: string;
    category_id: string;
    name: string;
    category_type: CategoryType;
    tax_form_id: string;
    tax_form_line_id: string | null;
    tax_form_copy: string | null;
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
       SELECT l.id, l.category_id, c.name, c.category_type, l.tax_form_id,
              l.tax_form_line_id, l.tax_form_copy, l.tax_treatment,
              l.tax_percentage
         FROM category_tax_lines l
         JOIN categories c ON c.id = l.category_id AND c.user_id = l.user_id
        WHERE l.user_id = $1 AND c.id IN (SELECT id FROM sub)
          AND l.tax_treatment IS NOT NULL
        ORDER BY l.id
          FOR UPDATE OF l`,
      [userId, rootId],
    ),
  );
  const unfit = links.filter(
    (row) => !taxTreatmentFits(row.tax_treatment, row.category_type),
  );
  if (unfit.length === 0) return [];
  await m.query(
    `UPDATE category_tax_lines l
        SET tax_treatment = NULL, tax_percentage = NULL
       FROM unnest($2::uuid[], $3::text[]) AS v(id, tax_treatment)
      WHERE l.id = v.id AND l.user_id = $1 AND l.tax_treatment = v.tax_treatment`,
    [userId, unfit.map((row) => row.id), unfit.map((row) => row.tax_treatment)],
  );
  return unfit.map((row) => ({
    categoryId: row.category_id,
    name: row.name,
    field: "taxLineTreatment",
    previous: row.tax_treatment,
    previousPercentage:
      row.tax_percentage === null || row.tax_percentage === undefined
        ? null
        : Number(row.tax_percentage),
    taxLine: {
      taxFormId: row.tax_form_id,
      taxFormLineId: row.tax_form_line_id,
      taxFormCopy: row.tax_form_copy,
    },
  }));
}

/** What `applyTaxToDescendants` did. */
export interface TaxAppliedToDescendants {
  /** Descendants whose tax fields changed. */
  changed: number;
  /** Descendants whose type the treatment does not fit; left as they were. */
  skippedCategoryIds: string[];
}

/** One descendant's tax fields, as an undo entry keeps them. */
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
 * Copy the tax fields of `source`, its tax form lines included, to every
 * descendant whose type its treatment fits (CT-1,
 * docs/specs/category-tax-groups.md section 8.1); a descendant it does not
 * fit is skipped and named. A source with no treatment fits every type. The
 * descendants are locked before they are read, and a row already holding the
 * values is not rewritten.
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
              c.tax_percentage
         FROM categories c
        WHERE c.id IN (SELECT id FROM sub) AND c.id <> $2
        ORDER BY c.id
          FOR UPDATE OF c`,
      [userId, rootId],
    ),
  );
  const storedLines = await loadCategoryTaxLines(
    m,
    userId,
    rows.map((row) => row.id),
  );
  const skippedCategoryIds: string[] = [];
  const toChange: string[] = [];
  const previous: DescendantTaxFields[] = [];
  for (const row of rows) {
    if (
      [
        source.taxTreatment,
        ...source.taxLines.map((line) => line.taxTreatment),
      ].some(
        (treatment) =>
          treatment !== null && !taxTreatmentFits(treatment, row.category_type),
      )
    ) {
      skippedCategoryIds.push(row.id);
      continue;
    }
    const held: CategoryTaxFields = {
      taxInclude: row.tax_include,
      taxTreatment: row.tax_treatment,
      taxPercentage:
        row.tax_percentage === null ? null : Number(row.tax_percentage),
      taxLines: storedLines.get(row.id) ?? [],
    };
    if (sameTaxFields(held, source)) continue;
    toChange.push(row.id);
    previous.push({ id: row.id, ...held });
  }
  if (toChange.length > 0) {
    await m.query(
      `UPDATE categories
          SET tax_include = $3, tax_treatment = $4, tax_percentage = $5
        WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [
        userId,
        toChange,
        source.taxInclude,
        source.taxTreatment,
        source.taxPercentage,
      ],
    );
    await replaceCategoryTaxLines(
      m,
      userId,
      toChange.map((categoryId) => ({ categoryId, lines: source.taxLines })),
    );
  }
  return {
    applied: { changed: toChange.length, skippedCategoryIds },
    previous,
  };
}

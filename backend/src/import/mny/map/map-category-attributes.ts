import { CategoryType } from "../../../categories/category-type.util";
import {
  BudgetMark,
  TaxTreatment,
} from "../../../categories/category-tax.types";
import {
  ENGLISH_SOURCE,
  MoneyTextTranslator,
  isMoneyNoGroup,
  moneyCategoryGroup,
  moneyCategoryGroupName,
} from "../model/money-category-groups";
import {
  MoneyTaxCatalogue,
  MoneyTaxEdition,
  MoneyTaxForm,
  MoneyTaxLine,
  moneyTaxCatalogueFor,
} from "../model/money-tax-lines";
import { MappedCategories, MappedCategory } from "../model/mny-import-model";
import { MAX_CATEGORY_TAX_LINES } from "../../../categories/category-tax-line.types";
import { MnyCategory, MnyTaxSource } from "../model/mny-rows";
import { MnyWarning } from "../model/mny-warnings";
import { MnyReferenceData } from "../tables/read-reference";

/** `categories.abbreviation` is VARCHAR(20), as the category DTO caps it. */
const CATEGORY_ABBREVIATION_MAX_LENGTH = 20;

/**
 * The category dialog's other settings -- group, Mark as, abbreviation,
 * comment, Include on Tax Reports and the tax form, line and copy -- mapped
 * for every Money category that becomes a Monize category
 * (`docs/specs/category-tax-groups.md` section 10.2). Pure: the groups,
 * forms and lines to create come back as lists, keyed so a writer can
 * find-or-create each once and resolve the keys on the categories to ids.
 */

/** `CAT.lType` -> Mark as. Money has no Savings mark. */
const MARK_BY_LTYPE: ReadonlyMap<number, BudgetMark> = new Map([
  [0, "NEED"],
  [1, "WANT"],
  [2, "REGULAR_INCOME"],
  [3, "IRREGULAR_INCOME"],
]);

/** `lType` on Money's two roots, which carry no mark. */
const NO_MARK = -1;

/** The marks each category type allows (plan section 6). */
const MARKS_BY_TYPE: Readonly<Record<CategoryType, readonly BudgetMark[]>> = {
  expense: ["NEED", "WANT", "SAVING"],
  transfer: ["NEED", "WANT", "SAVING"],
  income: ["REGULAR_INCOME", "IRREGULAR_INCOME"],
};

/** `TXSRC.srct` for a row whose `lHsrc` is a category. */
const CATEGORY_SOURCE = 1;

/**
 * Forms whose expense lines are tax withheld (plan section 10.2). "W-2
 * (Spouse)" is Money's second copy of the W-2 for a spouse's employer, so its
 * withholding lines are the same kind of row.
 */
export const WITHHOLDING_FORMS: ReadonlySet<string> = new Set([
  "W-2",
  "W-2 (Spouse)",
  "1099-G",
  "1099R",
]);

/**
 * Groups whose categories are taxes paid whatever line they sit on: State Tax
 * Payments (2), Federal Taxes (4), Medicare Taxes (6) and Social Security
 * Taxes (7).
 */
const TAX_PAID_GROUPS: ReadonlySet<number> = new Set([2, 4, 6, 7]);

/**
 * `DHD.lcid` -> the locale tag a neutral form's jurisdiction is set to. Common
 * Windows locales only; any other id is written as `lcid:<n>`.
 */
const LOCALE_TAG_BY_LCID: ReadonlyMap<number, string> = new Map([
  [1028, "zh-TW"],
  [1030, "da-DK"],
  [1031, "de-DE"],
  [1033, "en-US"],
  [1034, "es-ES"],
  [1035, "fi-FI"],
  [1036, "fr-FR"],
  [1040, "it-IT"],
  [1041, "ja-JP"],
  [1042, "ko-KR"],
  [1043, "nl-NL"],
  [1044, "nb-NO"],
  [1046, "pt-BR"],
  [1053, "sv-SE"],
  [2052, "zh-CN"],
  [2055, "de-CH"],
  [2057, "en-GB"],
  [2058, "es-MX"],
  [2067, "nl-BE"],
  [2070, "pt-PT"],
  [3079, "de-AT"],
  [3081, "en-AU"],
  [3082, "es-ES"],
  [3084, "fr-CA"],
  [4105, "en-CA"],
  [5129, "en-NZ"],
]);

const NEUTRAL_FORM_NAME = "Microsoft Money tax lines";

export interface MappedCategoryTax {
  /** `MappedTaxForm.key`. */
  readonly formKey: string;
  /** `MappedTaxLine.key`, or null when the file names a form header and no line. */
  readonly lineKey: string | null;
  /** `tax_form_copy`: `txcpy` when above 1, else null (the default copy). */
  readonly copy: string | null;
}

export interface MappedCategoryAttributes {
  /** `CAT.hcat`. */
  readonly handle: number;
  /** `MappedCategory.fullName`, the writer's identity for the category. */
  readonly fullName: string;
  readonly categoryType: CategoryType;
  /** `CAT.lConcept`, or null for no group or an unknown one. */
  readonly groupId: number | null;
  /** The group's name in the importing user's language. */
  readonly groupName: string | null;
  readonly budgetMark: BudgetMark | null;
  readonly abbreviation: string | null;
  /** For `description`, where the category has none yet. */
  readonly comment: string | null;
  /** `CAT.fTax`. */
  readonly taxInclude: boolean;
  /**
   * Every tax line `TXSRC` links the category to, in `htxsrc` order, one per
   * form, line and copy (issue #3016); empty for none.
   */
  readonly taxLines: readonly MappedCategoryTax[];
  /** Set whenever `taxInclude` is on or a tax line is attached. */
  readonly taxTreatment: TaxTreatment | null;
}

export interface MappedCategoryGroup {
  /** `CAT.lConcept`. */
  readonly id: number;
  readonly name: string;
}

export interface MappedTaxForm {
  /** Unique in this import: the form's name, which is unique per user. */
  readonly key: string;
  readonly name: string;
  /** "US", "CA", or the file's locale tag for a neutral form. */
  readonly jurisdiction: string;
  readonly externalRef: string | null;
}

export interface MappedTaxLine {
  /** Unique in this import: the line's `externalRef`. */
  readonly key: string;
  readonly formKey: string;
  readonly lineNumber: string | null;
  readonly name: string;
  /** `TXF:<refnum>` (US), `MNY:<refnum>` (Canada), `MNY:<lcid>:<txn>` (neutral). */
  readonly externalRef: string;
}

export interface MappedCategoryAttributeSet {
  readonly byHandle: ReadonlyMap<number, MappedCategoryAttributes>;
  /** Distinct groups in use, in id order. */
  readonly groups: readonly MappedCategoryGroup[];
  /** Distinct forms in use, in order of first use. */
  readonly forms: readonly MappedTaxForm[];
  /** Distinct lines in use, in order of first use. */
  readonly lines: readonly MappedTaxLine[];
  /** The catalogue editions the file's lcid selected, or empty for none. */
  readonly editions: readonly MoneyTaxEdition[];
  readonly taxSources: {
    /** `srct` 1 rows attached to an imported category. */
    readonly linked: number;
    /** `srct` 1 rows whose category is not imported (or not in the file). */
    readonly unlinked: number;
    /** Rows of any other `srct`, which are not category links. */
    readonly otherSourceTypes: number;
  };
  readonly warnings: readonly MnyWarning[];
}

export interface CategoryAttributesInput {
  readonly reference: MnyReferenceData;
  readonly categories: MappedCategories;
  /**
   * The Monize type each mapped category will have. Defaults to its
   * `isIncome` flag; a writer that reuses an existing (say Transfer) category
   * passes the type it found.
   */
  readonly typeOf?: (category: MappedCategory) => CategoryType;
  /** Defaults to the English source text. */
  readonly translate?: MoneyTextTranslator;
}

function defaultTypeOf(mapped: MappedCategory): CategoryType {
  return mapped.isIncome ? "income" : "expense";
}

function localeTag(lcid: number | null): string {
  if (lcid === null) {
    return "lcid:unknown";
  }
  return LOCALE_TAG_BY_LCID.get(lcid) ?? `lcid:${lcid}`;
}

/** What one `TXSRC.txn` resolved to. */
interface ResolvedTaxLine {
  readonly form: MappedTaxForm;
  readonly line: MappedTaxLine | null;
  /** The catalogue row, or null for a neutral line or a bare form. */
  readonly catalogueLine: MoneyTaxLine | null;
  readonly neutral: boolean;
}

/**
 * Resolves refnums against the file's catalogue, creating each form and line
 * once. A refnum the catalogue lacks, or any refnum in a file with no
 * catalogue, becomes a neutral line on one form per file (section 10.4).
 */
interface TaxLineResolver {
  resolve(refnum: number): ResolvedTaxLine;
  allForms(): MappedTaxForm[];
  allLines(): MappedTaxLine[];
}

function catalogueFormOf(form: MoneyTaxForm): MappedTaxForm {
  return {
    key: form.name,
    name: form.name,
    jurisdiction: form.jurisdiction,
    externalRef: form.externalRef,
  };
}

function taxLineResolver(
  catalogue: MoneyTaxCatalogue | null,
  lcid: number | null,
  translate: MoneyTextTranslator,
  warnings: MnyWarning[],
): TaxLineResolver {
  const forms = new Map<string, MappedTaxForm>();
  const lines = new Map<string, MappedTaxLine>();
  const byRefnum = new Map<number, ResolvedTaxLine>();

  const keepForm = (form: MappedTaxForm): MappedTaxForm => {
    const existing = forms.get(form.key);
    if (existing) {
      return existing;
    }
    forms.set(form.key, form);
    return form;
  };

  const keepLine = (line: MappedTaxLine): MappedTaxLine => {
    const existing = lines.get(line.key);
    if (existing) {
      return existing;
    }
    lines.set(line.key, line);
    return line;
  };

  const fromCatalogue = (refnum: number): ResolvedTaxLine | null => {
    if (!catalogue) {
      return null;
    }
    const catalogueLine = catalogue.line(refnum);
    if (catalogueLine) {
      const catalogueForm = catalogue.formNamed(catalogueLine.formName);
      const form = keepForm(
        catalogueForm
          ? catalogueFormOf(catalogueForm)
          : {
              key: catalogueLine.formName,
              name: catalogueLine.formName,
              jurisdiction: catalogueLine.edition,
              externalRef: null,
            },
      );
      const line = keepLine({
        key: catalogueLine.externalRef,
        formKey: form.key,
        lineNumber: catalogueLine.lineNumber,
        name: catalogueLine.name,
        externalRef: catalogueLine.externalRef,
      });
      return { form, line, catalogueLine, neutral: false };
    }
    const header = catalogue.formByRefnum(refnum);
    if (header) {
      return {
        form: keepForm(catalogueFormOf(header)),
        line: null,
        catalogueLine: null,
        neutral: false,
      };
    }
    return null;
  };

  const neutral = (refnum: number): ResolvedTaxLine => {
    const lcidNumber = lcid ?? 0;
    const formName = translate(
      "categories.moneyTaxLines.neutralForm",
      NEUTRAL_FORM_NAME,
    );
    const form = keepForm({
      key: formName,
      name: formName,
      jurisdiction: localeTag(lcid),
      externalRef: `MNY:${lcidNumber}`,
    });
    const lineName = translate(
      "categories.moneyTaxLines.neutralLine",
      `Line ${refnum}`,
      { number: refnum },
    );
    const line = keepLine({
      key: `MNY:${lcidNumber}:${refnum}`,
      formKey: form.key,
      lineNumber: null,
      name: lineName,
      externalRef: `MNY:${lcidNumber}:${refnum}`,
    });
    warnings.push({
      code: "neutralTaxLine",
      subject: lineName,
      detail: catalogue
        ? `txn=${refnum} not in the ${catalogue.editions.join("+")} catalogue`
        : `txn=${refnum} lcid=${lcid ?? "unknown"}`,
    });
    return { form, line, catalogueLine: null, neutral: true };
  };

  return {
    resolve: (refnum) => {
      const known = byRefnum.get(refnum);
      if (known) {
        return known;
      }
      const resolved = fromCatalogue(refnum) ?? neutral(refnum);
      byRefnum.set(refnum, resolved);
      return resolved;
    },
    allForms: () => [...forms.values()],
    allLines: () => [...lines.values()],
  };
}

/**
 * The treatment for a category that is tax-included or has a line (plan
 * section 10.2). TAX_PAID fits only an expense category (section 6), so an
 * income or transfer category falls back to its type's default.
 */
function treatmentFor(
  type: CategoryType,
  row: MnyCategory,
  resolved: ResolvedTaxLine | null,
): TaxTreatment {
  if (type === "income") {
    return "TAXABLE_INCOME";
  }
  if (type === "transfer" || resolved?.neutral) {
    return "DEDUCTIBLE";
  }
  const withheld =
    resolved?.catalogueLine?.sign === "E" &&
    WITHHOLDING_FORMS.has(resolved.catalogueLine.formName);
  return withheld || TAX_PAID_GROUPS.has(row.concept)
    ? "TAX_PAID"
    : "DEDUCTIBLE";
}

function markFor(
  type: CategoryType,
  row: MnyCategory,
  subject: string,
  warnings: MnyWarning[],
): BudgetMark | null {
  if (row.categoryType === NO_MARK) {
    return null;
  }
  const mark = MARK_BY_LTYPE.get(row.categoryType);
  if (!mark || !MARKS_BY_TYPE[type].includes(mark)) {
    warnings.push({
      code: "categoryMarkDropped",
      subject,
      detail: `lType=${row.categoryType}, type=${type}`,
    });
    return null;
  }
  return mark;
}

/** Category links from `TXSRC`, by category, in `htxsrc` order. */
function taxSourcesByCategory(
  rows: readonly MnyTaxSource[],
): Map<number, MnyTaxSource[]> {
  const byCategory = new Map<number, MnyTaxSource[]>();
  for (const row of rows) {
    if (row.sourceType !== CATEGORY_SOURCE || row.sourceHandle === null) {
      continue;
    }
    const list = byCategory.get(row.sourceHandle) ?? [];
    list.push(row);
    byCategory.set(row.sourceHandle, list);
  }
  for (const list of byCategory.values()) {
    list.sort(
      (a, b) =>
        (a.handle ?? Number.MAX_SAFE_INTEGER) -
        (b.handle ?? Number.MAX_SAFE_INTEGER),
    );
  }
  return byCategory;
}

export function mapCategoryAttributes(
  input: CategoryAttributesInput,
): MappedCategoryAttributeSet {
  const { reference, categories } = input;
  const typeOf = input.typeOf ?? defaultTypeOf;
  const translate = input.translate ?? ENGLISH_SOURCE;
  const warnings: MnyWarning[] = [];

  const rowByHandle = new Map<number, MnyCategory>();
  for (const row of reference.categories) {
    if (row.handle !== null) {
      rowByHandle.set(row.handle, row);
    }
  }

  // `categories` holds the parents added from their own rows; `byHandle`
  // every handle, duplicates by name included.
  const mappedByHandle = new Map<number, MappedCategory>();
  for (const category of categories.categories) {
    mappedByHandle.set(category.handle, category);
  }
  for (const [handle, category] of categories.byHandle) {
    mappedByHandle.set(handle, category);
  }
  const handles = [...mappedByHandle.keys()].sort((a, b) => a - b);

  const lcid = reference.defaults?.localeId ?? null;
  const catalogue = moneyTaxCatalogueFor(lcid);
  const resolver = taxLineResolver(catalogue, lcid, translate, warnings);
  const sources = taxSourcesByCategory(reference.taxSources);

  const groups = new Map<number, MappedCategoryGroup>();
  const abbreviationOwner = new Map<string, string>();
  const byHandle = new Map<number, MappedCategoryAttributes>();

  for (const handle of handles) {
    const row = rowByHandle.get(handle);
    const category = mappedByHandle.get(handle) as MappedCategory;
    if (!row) {
      continue;
    }
    const subject = category.fullName;
    const type = typeOf(category);

    let groupId: number | null = null;
    let groupName: string | null = null;
    if (moneyCategoryGroup(row.concept)) {
      groupId = row.concept;
      groupName = moneyCategoryGroupName(row.concept, translate);
      if (!groups.has(groupId) && groupName !== null) {
        groups.set(groupId, { id: groupId, name: groupName });
      }
    } else if (!isMoneyNoGroup(row.concept)) {
      warnings.push({
        code: "unknownCategoryGroup",
        subject,
        detail: `lConcept=${row.concept}`,
      });
    }

    let abbreviation = row.abbreviation;
    if (
      abbreviation !== null &&
      abbreviation.length > CATEGORY_ABBREVIATION_MAX_LENGTH
    ) {
      // Writing it would overflow the column and roll back the whole import.
      warnings.push({
        code: "categoryAbbreviationTooLong",
        subject,
        detail: `szAls=${abbreviation.slice(0, 40)}`,
      });
      abbreviation = null;
    }
    if (abbreviation !== null) {
      const folded = abbreviation.toLowerCase();
      const owner = abbreviationOwner.get(folded);
      if (owner !== undefined) {
        warnings.push({
          code: "duplicateCategoryAbbreviation",
          subject,
          detail: `szAls=${abbreviation}, kept on ${owner}`,
        });
        abbreviation = null;
      } else {
        abbreviationOwner.set(folded, subject);
      }
    }

    // Every link becomes one of the category's tax lines; the same form,
    // line and copy named twice is one. The first link decides the
    // treatment.
    const taxLines: MappedCategoryTax[] = [];
    const seenLinks = new Set<string>();
    let resolved: ResolvedTaxLine | null = null;
    for (const link of sources.get(handle) ?? []) {
      const linkResolved = resolver.resolve(link.refnum);
      resolved ??= linkResolved;
      const taxLine: MappedCategoryTax = {
        formKey: linkResolved.form.key,
        lineKey: linkResolved.line?.key ?? null,
        copy: link.copy > 1 ? String(link.copy) : null,
      };
      const key = `${taxLine.formKey}|${taxLine.lineKey ?? ""}|${taxLine.copy ?? ""}`;
      if (seenLinks.has(key)) continue;
      seenLinks.add(key);
      taxLines.push(taxLine);
    }
    // A category holds at most MAX_CATEGORY_TAX_LINES; the rest are reported,
    // so the category can still be saved from its form afterwards.
    if (taxLines.length > MAX_CATEGORY_TAX_LINES) {
      warnings.push({
        code: "categoryTaxLineLimit",
        subject,
        detail: `${taxLines.length} lines, kept ${MAX_CATEGORY_TAX_LINES}`,
      });
      taxLines.length = MAX_CATEGORY_TAX_LINES;
    }

    byHandle.set(handle, {
      handle,
      fullName: category.fullName,
      categoryType: type,
      groupId,
      groupName,
      budgetMark: markFor(type, row, subject, warnings),
      abbreviation,
      comment: row.comment,
      taxInclude: row.taxRelated,
      taxLines,
      taxTreatment:
        row.taxRelated || taxLines.length > 0
          ? treatmentFor(type, row, resolved)
          : null,
    });
  }

  let linked = 0;
  let unlinked = 0;
  let otherSourceTypes = 0;
  for (const row of reference.taxSources) {
    if (row.sourceType !== CATEGORY_SOURCE) {
      otherSourceTypes += 1;
    } else if (row.sourceHandle !== null && byHandle.has(row.sourceHandle)) {
      linked += 1;
    } else {
      unlinked += 1;
    }
  }

  return {
    byHandle,
    groups: [...groups.values()].sort((a, b) => a.id - b.id),
    forms: resolver.allForms(),
    lines: resolver.allLines(),
    editions: catalogue?.editions ?? [],
    taxSources: { linked, unlinked, otherSourceTypes },
    warnings,
  };
}

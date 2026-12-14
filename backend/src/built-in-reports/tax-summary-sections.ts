import type { Category } from "../categories/entities/category.entity";
import {
  TAX_TREATMENTS,
  type TaxTreatment,
  treatmentTakesPercentage,
} from "../categories/category-tax.types";
import { FxAggregate } from "../common/fx-aggregate";
import type { FxConversion } from "../common/fx-conversion";
import {
  MONEY_SCALE,
  fromScaledUnits,
  toScaledUnits,
} from "../common/round.util";
import {
  type CategoryTaxLineRef,
  type TaxLinePayeeMode,
  taxLineCountsRow,
} from "../categories/category-tax-line.types";
import type { TaxForm } from "../tax-forms/entities/tax-form.entity";
import type { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  compareNullsFirst,
  compareNullsLast,
  compareNumericText,
} from "../tax-forms/tax-line-order";
import type {
  TaxSummaryCategory,
  TaxSummaryForm,
  TaxSummaryLine,
  TaxSummarySection,
  TaxSummaryTotals,
  TaxTotalFigure,
} from "./dto/tax-summary.dto";

/**
 * The Tax Summary's sections (docs/specs/category-tax-groups.md
 * sections 7 to 9): the tax-included categories (CT-4) by treatment, then
 * form and copy, then line, each node's figures folded from its categories'
 * aggregates and rounded once when read (INV-REPORT-005).
 *
 * A category reported on several tax form lines (issue #3016) is listed
 * under each of them, and each node counts it at most once: a form holding
 * two of its lines adds it once, and its section adds it once whatever the
 * number of its lines. A section's figure is therefore not the sum of its
 * forms' when a category sits on more than one form.
 */

/** One posting the summary reads: a row, a split line, a transfer leg. */
export interface TaxSectionRow {
  categoryId: string | null;
  currencyCode: string;
  /** The signed amount in the row's own currency. */
  amount: number;
  /** The register transaction behind it (a split's parent); null for an investment posting. */
  transactionId: string | null;
  hasAttachment: boolean;
  /**
   * The tags the row carries: its transaction's and, for a split line, the
   * line's own. A link that requires tags counts the row only when it carries
   * one of them (issue #3021); absent is none.
   */
  tagIds?: ReadonlySet<string>;
  /**
   * The payee the row is paid to (a split line's parent's; an investment
   * posting's settlement row's). A link that names payees counts or leaves
   * out the row by it (issue #3044); absent or null is none.
   */
  payeeId?: string | null;
}

export interface TaxSectionsInput<R extends TaxSectionRow> {
  rows: readonly R[];
  categories: ReadonlyMap<string, Category>;
  forms: ReadonlyMap<string, TaxForm>;
  lines: ReadonlyMap<string, TaxFormLine>;
  /** Each category's tax form lines, in order; a category with none is absent. */
  taxLines: ReadonlyMap<string, readonly CategoryTaxLineRef[]>;
  /** Tag names by id, to name the tags a category's link requires; absent names none. */
  tagNames?: ReadonlyMap<string, string>;
  /** Payee names by id, to name the payees a category's link counts or leaves out. */
  payeeNames?: ReadonlyMap<string, string>;
  reportingCurrency: string;
  places: number;
  /**
   * `amount` of `row` in the reporting currency, or `null` when the row's
   * whole (category, currency) group has no rate (INV-FX-001).
   */
  convert: (row: R, amount: number) => FxConversion | null;
}

/** The treatments whose section reads spending as a positive figure. */
const SPENDING_TREATMENTS: ReadonlySet<TaxTreatment> = new Set<TaxTreatment>([
  "DEDUCTIBLE",
  "CREDIT",
  "TAX_PAID",
]);

/**
 * `percentage` percent of `amount`, exactly: the amount's eight places times
 * the percentage's two (`NUMERIC(5,2)`) over a hundred is a decimal of twelve
 * places, worked out in integers, never as a float product.
 */
export function percentOf(amount: number, percentage: number): number {
  return fromScaledUnits(
    toScaledUnits(amount, MONEY_SCALE) * toScaledUnits(percentage, 2),
    MONEY_SCALE + 4,
  );
}

/**
 * The treatment a tax-included category is reported under. A category whose
 * treatment was cleared (a move that changed its type, CT-1) has no tax
 * meaning left to infer, so it is informational, never a guessed deduction.
 */
function treatmentOf(category: Category): TaxTreatment {
  return category.taxTreatment ?? "INFORMATIONAL";
}

/**
 * Whether the category's figures read spending as positive: a deductible,
 * credit or tax-paid category, and an informational one that is not income.
 */
function readsSpending(category: Category, treatment: TaxTreatment): boolean {
  if (SPENDING_TREATMENTS.has(treatment)) return true;
  return treatment === "INFORMATIONAL" && category.categoryType !== "income";
}

/** "Parent: Child" for a category, walking its ancestors. */
function categoryPath(
  category: Category,
  categories: ReadonlyMap<string, Category>,
): string {
  const names = [category.name];
  const seen = new Set([category.id]);
  let parentId = category.parentId;
  while (parentId && !seen.has(parentId)) {
    const parent = categories.get(parentId);
    if (!parent) break;
    names.unshift(parent.name);
    seen.add(parentId);
    parentId = parent.parentId;
  }
  return names.join(": ");
}

/** `aggregate` read in its section's direction, as a new aggregate. */
function oriented(aggregate: FxAggregate, spending: boolean): FxAggregate {
  const result = new FxAggregate();
  if (spending) result.mergeNegated(aggregate);
  else result.merge(aggregate);
  return result;
}

interface Figures {
  total: FxAggregate;
  claim: FxAggregate;
}

interface CategoryNode extends Figures {
  category: Category;
  percentage: number | null;
  transactions: Set<string>;
  attached: Set<string>;
  /** Under a line: the tags the category's link to it requires (issue #3021). */
  requiredTagIds: string[];
  /** Under a line: the payees the category's link counts or leaves out (issue #3044). */
  payeeMode: TaxLinePayeeMode;
  payeeIds: string[];
  /** Under a line: links with differing rules count the category (see `Placement`). */
  mixedRules: boolean;
}

interface LineNode extends Figures {
  line: TaxFormLine | null;
  transactions: Set<string>;
  attached: Set<string>;
  categories: CategoryNode[];
}

interface FormNode extends Figures {
  form: TaxForm | null;
  copy: string | null;
  lines: Map<string, LineNode>;
  /** The categories already folded into the form's figures. */
  folded: Set<string>;
}

interface SectionNode extends Figures {
  forms: Map<string, FormNode>;
}

const newFigures = (): Figures => ({
  total: new FxAggregate(),
  claim: new FxAggregate(),
});

function fold(into: Figures, part: Figures): void {
  into.total.merge(part.total);
  into.claim.merge(part.claim);
}

/** The source currencies of an aggregate's missing pairs ("EUR->USD"). */
function missingCurrenciesOf(...aggregates: FxAggregate[]): string[] {
  const codes = new Set<string>();
  for (const aggregate of aggregates) {
    for (const pair of aggregate.missingPairs) codes.add(pair.split("->")[0]);
  }
  return [...codes].sort();
}

function figuresOut(node: Figures, places: number) {
  return {
    total: node.total.totalAt(places),
    knownTotal: node.total.knownSubtotalAt(places),
    claimable: node.claim.totalAt(places),
    knownClaimable: node.claim.knownSubtotalAt(places),
  };
}

function totalFigure(
  aggregate: FxAggregate | undefined,
  places: number,
): TaxTotalFigure {
  if (!aggregate) return { headline: 0, known: 0 };
  return {
    headline: aggregate.totalAt(places),
    known: aggregate.knownSubtotalAt(places),
  };
}

/**
 * Where a category sits: each of its links whose form still resolves, as a
 * (form, copy, line) placement with the tags it requires, or one placement
 * with no form when none does (the Unassigned bucket, which requires no tag).
 * A line that no longer resolves leaves the form. Two links that land on one
 * placement (a line deleted from under one of them) require what either
 * requires: none when either requires none, else any tag of both. Each link
 * keeps its own rule (`rules`), tags and payees together (issue #3044), so
 * the placement admits a row any one of them admits. When the rules cannot
 * be shown as one (their payee rules differ), the placement is `mixedRules`
 * and names no tag and no payee rule rather than one its figure does not
 * follow.
 */
interface Placement {
  formKey: string;
  lineKey: string;
  form: TaxForm | null;
  copy: string | null;
  line: TaxFormLine | null;
  requiredTagIds: string[];
  /** The payee rule shown beside the category: the links' when they agree, else `any`. */
  payeeMode: TaxLinePayeeMode;
  payeeIds: string[];
  /** Two or more links whose rules no single tag and payee rule states. */
  mixedRules: boolean;
  rules: PlacementRule[];
}

type PlacementRule = Pick<
  CategoryTaxLineRef,
  "requiredTagIds" | "payeeMode" | "payeeIds"
>;

const ANY_ROW: PlacementRule = {
  requiredTagIds: [],
  payeeMode: "any",
  payeeIds: [],
};

const admitsEveryRow = (rule: PlacementRule) =>
  rule.requiredTagIds.length === 0 &&
  (rule.payeeMode === "any" || rule.payeeIds.length === 0);

const payeeRuleKey = (rule: PlacementRule) =>
  rule.payeeMode === "any" || rule.payeeIds.length === 0
    ? "any"
    : `${rule.payeeMode}:${[...rule.payeeIds].sort().join(",")}`;

/**
 * The one rule several links on a placement amount to, or `mixedRules`. A
 * link admitting every row admits what any other does. Links sharing one
 * payee rule amount to it with any tag of theirs (none when one requires
 * none). Links whose payee rules differ admit rows no single rule describes.
 */
function mergedRule(
  rules: readonly PlacementRule[],
): PlacementRule & { mixedRules: boolean } {
  if (rules.some(admitsEveryRow)) {
    return { ...ANY_ROW, payeeIds: [], requiredTagIds: [], mixedRules: false };
  }
  const first = rules[0];
  if (rules.some((rule) => payeeRuleKey(rule) !== payeeRuleKey(first))) {
    return { ...ANY_ROW, payeeIds: [], requiredTagIds: [], mixedRules: true };
  }
  const requiredTagIds = rules.some((rule) => rule.requiredTagIds.length === 0)
    ? []
    : [...new Set(rules.flatMap((rule) => rule.requiredTagIds))];
  return {
    requiredTagIds,
    payeeMode: first.payeeMode,
    payeeIds: [...first.payeeIds],
    mixedRules: false,
  };
}

/** Whether any link behind `placement` counts the row. */
function placementAdmits(
  placement: Placement,
  rowTagIds: ReadonlySet<string>,
  rowPayeeId: string | null,
): boolean {
  return placement.rules.some((rule) =>
    taxLineCountsRow(rule, rowTagIds, rowPayeeId),
  );
}

/** What placing a category reads: its links, and the forms and lines they name. */
export type TaxPlacementReference = Pick<
  TaxSectionsInput<TaxSectionRow>,
  "taxLines" | "forms" | "lines"
>;

function placementsOf(
  input: TaxPlacementReference,
  category: Category,
): Placement[] {
  const byKey = new Map<string, Placement>();
  for (const link of input.taxLines.get(category.id) ?? []) {
    const form = input.forms.get(link.taxFormId) ?? null;
    if (!form) continue;
    const line = link.taxFormLineId
      ? (input.lines.get(link.taxFormLineId) ?? null)
      : null;
    const copy = link.taxFormCopy ?? null;
    const formKey = `${form.id}|${copy ?? ""}`;
    const lineKey = line?.id ?? "";
    const key = `${formKey}|${lineKey}`;
    const tags = link.requiredTagIds ?? [];
    const rule: PlacementRule = {
      requiredTagIds: [...tags],
      payeeMode: link.payeeMode ?? "any",
      payeeIds: [...(link.payeeIds ?? [])],
    };
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        formKey,
        lineKey,
        form,
        copy,
        line,
        requiredTagIds: [...tags],
        payeeMode: rule.payeeMode,
        payeeIds: rule.payeeIds,
        mixedRules: false,
        rules: [rule],
      });
      continue;
    }
    existing.rules.push(rule);
    const merged = mergedRule(existing.rules);
    existing.requiredTagIds = merged.requiredTagIds;
    existing.payeeMode = merged.payeeMode;
    existing.payeeIds = merged.payeeIds;
    existing.mixedRules = merged.mixedRules;
  }
  return byKey.size > 0
    ? [...byKey.values()]
    : [
        {
          formKey: "|",
          lineKey: "",
          form: null,
          copy: null,
          line: null,
          requiredTagIds: [],
          payeeMode: "any",
          payeeIds: [],
          mixedRules: false,
          rules: [ANY_ROW],
        },
      ];
}

/** One category's rows counted at one node: its section, a form, or a line. */
interface Accumulator {
  /** How many rows were counted here. */
  rows: number;
  net: FxAggregate;
  claim: FxAggregate;
  transactions: Set<string>;
  attached: Set<string>;
}

const newAccumulator = (): Accumulator => ({
  rows: 0,
  net: new FxAggregate(),
  claim: new FxAggregate(),
  transactions: new Set(),
  attached: new Set(),
});

/**
 * A tax-included category's rows, each counted once at its section, once at
 * each form one of its placements on that form admits it to, and once at
 * each placement that admits it (`taxLineCountsRow`, issue #3021).
 */
interface CategoryRows {
  category: Category;
  percentage: number | null;
  placements: Placement[];
  section: Accumulator;
  forms: Map<string, Accumulator>;
  lines: Map<string, Accumulator>;
}

const NO_TAGS: ReadonlySet<string> = new Set();

/**
 * Whether any placement of `category` counts a row carrying `rowTagIds`
 * (issue #3021) and paid to `rowPayeeId` (issue #3044). A row none admits is in no figure, so the summary drops it
 * before converting anything: a row that never counts must not withhold its
 * category's currency group for want of a rate (INV-FX-001).
 */
export function taxRowAdmitted(
  reference: TaxPlacementReference,
  category: Category,
  rowTagIds: ReadonlySet<string>,
  rowPayeeId: string | null = null,
): boolean {
  return placementsOf(reference, category).some((placement) =>
    placementAdmits(placement, rowTagIds, rowPayeeId),
  );
}

/**
 * Each tax-included category's accumulators, from its rows. A row no
 * placement of its category admits reaches no node; the summary has already
 * dropped and counted such rows (`summarizeTaxRows`, `taxRowAdmitted`).
 */
function categoryRows<R extends TaxSectionRow>(
  input: TaxSectionsInput<R>,
): CategoryRows[] {
  const { rows, categories, reportingCurrency, convert } = input;
  const byCategory = new Map<string, CategoryRows>();
  for (const row of rows) {
    const category = row.categoryId ? categories.get(row.categoryId) : null;
    // Only a tax-included category reaches the sections (CT-4).
    if (!category?.taxInclude) continue;
    let entry = byCategory.get(category.id);
    if (!entry) {
      const percentage =
        treatmentTakesPercentage(category.taxTreatment) &&
        category.taxPercentage !== null &&
        category.taxPercentage !== undefined
          ? Number(category.taxPercentage)
          : null;
      entry = {
        category,
        percentage,
        placements: placementsOf(input, category),
        section: newAccumulator(),
        forms: new Map(),
        lines: new Map(),
      };
      byCategory.set(category.id, entry);
    }
    const tagIds = row.tagIds ?? NO_TAGS;
    const reached = entry.placements.filter((placement) =>
      placementAdmits(placement, tagIds, row.payeeId ?? null),
    );
    if (reached.length === 0) continue;
    const net = convert(row, row.amount);
    const claim =
      entry.percentage === null
        ? null
        : convert(row, percentOf(row.amount, entry.percentage));
    const count = (into: Accumulator) => {
      into.rows += 1;
      into.net.add(net, row.currencyCode, reportingCurrency);
      if (entry.percentage !== null) {
        into.claim.add(claim, row.currencyCode, reportingCurrency);
      }
      if (row.transactionId) {
        into.transactions.add(row.transactionId);
        if (row.hasAttachment) into.attached.add(row.transactionId);
      }
    };
    count(entry.section);
    const formsCounted = new Set<string>();
    for (const placement of reached) {
      if (!formsCounted.has(placement.formKey)) {
        formsCounted.add(placement.formKey);
        let form = entry.forms.get(placement.formKey);
        if (!form) {
          form = newAccumulator();
          entry.forms.set(placement.formKey, form);
        }
        count(form);
      }
      const lineKey = `${placement.formKey}|${placement.lineKey}`;
      let line = entry.lines.get(lineKey);
      if (!line) {
        line = newAccumulator();
        entry.lines.set(lineKey, line);
      }
      count(line);
    }
  }
  return [...byCategory.values()];
}

/** An accumulator as a category node, read in its section's direction. */
function nodeOf(
  entry: CategoryRows,
  rows: Accumulator,
  placement?: Placement,
): CategoryNode {
  const spending = readsSpending(entry.category, treatmentOf(entry.category));
  return {
    category: entry.category,
    percentage: entry.percentage,
    total: oriented(rows.net, spending),
    claim:
      entry.percentage === null
        ? oriented(rows.net, spending)
        : oriented(rows.claim, spending),
    transactions: rows.transactions,
    attached: rows.attached,
    requiredTagIds: [...(placement?.requiredTagIds ?? [])].sort(),
    payeeMode: placement?.payeeMode ?? "any",
    payeeIds: [...(placement?.payeeIds ?? [])],
    mixedRules: placement?.mixedRules ?? false,
  };
}

/**
 * The sections tree. A category counts once at its section (each of its
 * admitted rows once), once at each form (the rows any of its lines on that
 * form admits) and once at each line, where it is listed with the rows that
 * line admits. A category none of whose rows a placement admitted is not
 * listed there.
 */
function sectionTree(
  entries: readonly CategoryRows[],
): Map<TaxTreatment, SectionNode> {
  const sections = new Map<TaxTreatment, SectionNode>();
  for (const entry of entries) {
    // Every row of the category was left out for want of a tag.
    if (entry.section.rows === 0) continue;
    const treatment = treatmentOf(entry.category);

    let section = sections.get(treatment);
    if (!section) {
      section = { ...newFigures(), forms: new Map() };
      sections.set(treatment, section);
    }
    fold(section, nodeOf(entry, entry.section));

    for (const placement of entry.placements) {
      const formRows = entry.forms.get(placement.formKey);
      const lineRows = entry.lines.get(
        `${placement.formKey}|${placement.lineKey}`,
      );
      if (!formRows || !lineRows) continue;
      let formNode = section.forms.get(placement.formKey);
      if (!formNode) {
        formNode = {
          ...newFigures(),
          form: placement.form,
          copy: placement.copy,
          lines: new Map(),
          folded: new Set(),
        };
        section.forms.set(placement.formKey, formNode);
      }
      if (!formNode.folded.has(entry.category.id)) {
        formNode.folded.add(entry.category.id);
        fold(formNode, nodeOf(entry, formRows));
      }
      let lineNode = formNode.lines.get(placement.lineKey);
      if (!lineNode) {
        lineNode = {
          ...newFigures(),
          line: placement.line,
          transactions: new Set(),
          attached: new Set(),
          categories: [],
        };
        formNode.lines.set(placement.lineKey, lineNode);
      }
      const node = nodeOf(entry, lineRows, placement);
      lineNode.categories.push(node);
      for (const id of node.transactions) lineNode.transactions.add(id);
      for (const id of node.attached) lineNode.attached.add(id);
      fold(lineNode, node);
    }
  }
  return sections;
}

/** The names a summary's category rows show beside a link's rule. */
type NameMaps = Pick<
  TaxSectionsInput<TaxSectionRow>,
  "tagNames" | "payeeNames"
>;

/** The names of `ids` A-Z; an id deleted since is left out. */
function namesOf(
  ids: readonly string[],
  names: ReadonlyMap<string, string> | undefined,
): string[] {
  return ids
    .map((id) => names?.get(id))
    .filter((name): name is string => name !== undefined)
    .sort((a, b) => a.localeCompare(b));
}

function categoryOut(
  node: CategoryNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
  names: NameMaps,
): TaxSummaryCategory {
  return {
    categoryId: node.category.id,
    name: categoryPath(node.category, categories),
    percentage: node.percentage,
    ...figuresOut(node, places),
    transactionCount: node.transactions.size,
    withAttachmentCount: node.attached.size,
    missingCurrencies: missingCurrenciesOf(node.total, node.claim),
    requiredTagIds: node.requiredTagIds,
    requiredTagNames: namesOf(node.requiredTagIds, names.tagNames),
    payeeMode: node.payeeMode,
    payeeIds: node.payeeIds,
    payeeNames: namesOf(node.payeeIds, names.payeeNames),
    mixedRules: node.mixedRules,
  };
}

function lineOut(
  node: LineNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
  names: NameMaps,
): TaxSummaryLine {
  return {
    lineId: node.line?.id ?? null,
    lineNumber: node.line?.lineNumber ?? null,
    lineName: node.line?.name ?? null,
    ...figuresOut(node, places),
    transactionCount: node.transactions.size,
    withAttachmentCount: node.attached.size,
    categories: node.categories
      .map((category) => categoryOut(category, categories, places, names))
      .sort((a, b) => compareNumericText(a.name, b.name)),
  };
}

function formOut(
  node: FormNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
  names: NameMaps,
): TaxSummaryForm {
  return {
    formId: node.form?.id ?? null,
    formName: node.form?.name ?? null,
    copy: node.copy,
    ...figuresOut(node, places),
    lines: [...node.lines.values()]
      .map((line) => lineOut(line, categories, places, names))
      .sort(
        (a, b) =>
          // The form's categories that name no line come last.
          Number(a.lineId === null) - Number(b.lineId === null) ||
          compareNullsLast(a.lineNumber, b.lineNumber) ||
          compareNullsLast(a.lineName, b.lineName),
      ),
  };
}

/**
 * The section 8.3 `sections` and `totals` from the rows a
 * summary read. Only a tax-included category's rows count; a category's net
 * is its signed sum (INV-REPORT-004), read as spent in a spending section;
 * its claimable part is its net times its percentage for a DEDUCTIBLE or
 * CREDIT category that has one. A node whose component could not be
 * converted has a `null` total beside its known subtotal.
 */
export function buildTaxSections<R extends TaxSectionRow>(
  input: TaxSectionsInput<R>,
): { sections: TaxSummarySection[]; totals: TaxSummaryTotals } {
  const { categories, places } = input;
  const tree = sectionTree(categoryRows(input));

  const sections: TaxSummarySection[] = TAX_TREATMENTS.filter((treatment) =>
    tree.has(treatment),
  ).map((treatment) => {
    const node = tree.get(treatment) as SectionNode;
    return {
      treatment,
      ...figuresOut(node, places),
      forms: [...node.forms.values()]
        .map((form) => formOut(form, categories, places, input))
        .sort(
          (a, b) =>
            compareNullsLast(a.formName, b.formName) ||
            compareNullsFirst(a.copy, b.copy),
        ),
    };
  });

  const section = (treatment: TaxTreatment) => tree.get(treatment);
  return {
    sections,
    totals: {
      taxableIncome: totalFigure(section("TAXABLE_INCOME")?.total, places),
      nonTaxableIncome: totalFigure(
        section("NON_TAXABLE_INCOME")?.total,
        places,
      ),
      deductible: totalFigure(section("DEDUCTIBLE")?.total, places),
      deductibleClaimable: totalFigure(section("DEDUCTIBLE")?.claim, places),
      credit: totalFigure(section("CREDIT")?.total, places),
      creditClaimable: totalFigure(section("CREDIT")?.claim, places),
      taxPaid: totalFigure(section("TAX_PAID")?.total, places),
    },
  };
}

/**
 * How many income and expense categories had activity in the year without
 * being tax-included: what the report cannot see and the reader may want to
 * tick. Transfer categories and uncategorized rows are not counted.
 */
export function untrackedCategoryCount(
  rows: readonly { categoryId: string | null }[],
  categories: ReadonlyMap<string, Category>,
): number {
  const untracked = new Set<string>();
  for (const row of rows) {
    const category = row.categoryId ? categories.get(row.categoryId) : null;
    if (!category || category.taxInclude) continue;
    if (category.categoryType === "transfer") continue;
    untracked.add(category.id);
  }
  return untracked.size;
}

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
import type { CategoryTaxLineRef } from "../categories/category-tax-line.types";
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
}

export interface TaxSectionsInput<R extends TaxSectionRow> {
  rows: readonly R[];
  categories: ReadonlyMap<string, Category>;
  forms: ReadonlyMap<string, TaxForm>;
  lines: ReadonlyMap<string, TaxFormLine>;
  /** Each category's tax form lines, in order; a category with none is absent. */
  taxLines: ReadonlyMap<string, readonly CategoryTaxLineRef[]>;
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

/** Each tax-included category's net and claimable, from its rows. */
function categoryNodes<R extends TaxSectionRow>(
  input: TaxSectionsInput<R>,
): CategoryNode[] {
  const { rows, categories, reportingCurrency, convert } = input;
  const accumulators = new Map<
    string,
    {
      category: Category;
      percentage: number | null;
      net: FxAggregate;
      claim: FxAggregate;
      transactions: Set<string>;
      attached: Set<string>;
    }
  >();
  for (const row of rows) {
    const category = row.categoryId ? categories.get(row.categoryId) : null;
    // Only a tax-included category reaches the sections (CT-4).
    if (!category?.taxInclude) continue;
    let entry = accumulators.get(category.id);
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
        net: new FxAggregate(),
        claim: new FxAggregate(),
        transactions: new Set(),
        attached: new Set(),
      };
      accumulators.set(category.id, entry);
    }
    entry.net.add(
      convert(row, row.amount),
      row.currencyCode,
      reportingCurrency,
    );
    if (entry.percentage !== null) {
      entry.claim.add(
        convert(row, percentOf(row.amount, entry.percentage)),
        row.currencyCode,
        reportingCurrency,
      );
    }
    if (row.transactionId) {
      entry.transactions.add(row.transactionId);
      if (row.hasAttachment) entry.attached.add(row.transactionId);
    }
  }

  return [...accumulators.values()].map((entry) => {
    const spending = readsSpending(entry.category, treatmentOf(entry.category));
    const total = oriented(entry.net, spending);
    return {
      category: entry.category,
      percentage: entry.percentage,
      total,
      claim:
        entry.percentage === null
          ? oriented(entry.net, spending)
          : oriented(entry.claim, spending),
      transactions: entry.transactions,
      attached: entry.attached,
    };
  });
}

/**
 * Where a category sits: each of its links whose form still resolves, as a
 * (form, copy, line) placement, or one placement with no form when none does
 * (the Unassigned bucket). A line that no longer resolves leaves the form.
 */
function placementsOf<R extends TaxSectionRow>(
  input: TaxSectionsInput<R>,
  category: Category,
): { form: TaxForm | null; copy: string | null; line: TaxFormLine | null }[] {
  const placements = (input.taxLines.get(category.id) ?? []).flatMap((link) => {
    const form = input.forms.get(link.taxFormId) ?? null;
    if (!form) return [];
    const line = link.taxFormLineId
      ? (input.lines.get(link.taxFormLineId) ?? null)
      : null;
    return [{ form, copy: link.taxFormCopy ?? null, line }];
  });
  return placements.length > 0
    ? placements
    : [{ form: null, copy: null, line: null }];
}

/** The sections tree, its nodes' figures folded from their categories. */
function sectionTree<R extends TaxSectionRow>(
  input: TaxSectionsInput<R>,
  nodes: readonly CategoryNode[],
): Map<TaxTreatment, SectionNode> {
  const sections = new Map<TaxTreatment, SectionNode>();
  for (const node of nodes) {
    const { category } = node;
    const treatment = treatmentOf(category);

    let section = sections.get(treatment);
    if (!section) {
      section = { ...newFigures(), forms: new Map() };
      sections.set(treatment, section);
    }
    fold(section, node);

    // A node counts the category once, however many of its links reach it.
    const formsFolded = new Set<string>();
    const linesFolded = new Set<string>();
    for (const { form, copy, line } of placementsOf(input, category)) {
      const formKey = `${form?.id ?? ""}|${copy ?? ""}`;
      let formNode = section.forms.get(formKey);
      if (!formNode) {
        formNode = { ...newFigures(), form, copy, lines: new Map() };
        section.forms.set(formKey, formNode);
      }
      if (!formsFolded.has(formKey)) {
        formsFolded.add(formKey);
        fold(formNode, node);
      }
      const lineKey = line?.id ?? "";
      if (linesFolded.has(`${formKey}|${lineKey}`)) continue;
      linesFolded.add(`${formKey}|${lineKey}`);
      let lineNode = formNode.lines.get(lineKey);
      if (!lineNode) {
        lineNode = {
          ...newFigures(),
          line,
          transactions: new Set(),
          attached: new Set(),
          categories: [],
        };
        formNode.lines.set(lineKey, lineNode);
      }
      lineNode.categories.push(node);
      for (const id of node.transactions) lineNode.transactions.add(id);
      for (const id of node.attached) lineNode.attached.add(id);
      fold(lineNode, node);
    }
  }
  return sections;
}

function categoryOut(
  node: CategoryNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
): TaxSummaryCategory {
  return {
    categoryId: node.category.id,
    name: categoryPath(node.category, categories),
    percentage: node.percentage,
    ...figuresOut(node, places),
    transactionCount: node.transactions.size,
    withAttachmentCount: node.attached.size,
    missingCurrencies: missingCurrenciesOf(node.total, node.claim),
  };
}

function lineOut(
  node: LineNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
): TaxSummaryLine {
  return {
    lineId: node.line?.id ?? null,
    lineNumber: node.line?.lineNumber ?? null,
    lineName: node.line?.name ?? null,
    ...figuresOut(node, places),
    transactionCount: node.transactions.size,
    withAttachmentCount: node.attached.size,
    categories: node.categories
      .map((category) => categoryOut(category, categories, places))
      .sort((a, b) => compareNumericText(a.name, b.name)),
  };
}

function formOut(
  node: FormNode,
  categories: ReadonlyMap<string, Category>,
  places: number,
): TaxSummaryForm {
  return {
    formId: node.form?.id ?? null,
    formName: node.form?.name ?? null,
    copy: node.copy,
    ...figuresOut(node, places),
    lines: [...node.lines.values()]
      .map((line) => lineOut(line, categories, places))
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
  const tree = sectionTree(input, categoryNodes(input));

  const sections: TaxSummarySection[] = TAX_TREATMENTS.filter((treatment) =>
    tree.has(treatment),
  ).map((treatment) => {
    const node = tree.get(treatment) as SectionNode;
    return {
      treatment,
      ...figuresOut(node, places),
      forms: [...node.forms.values()]
        .map((form) => formOut(form, categories, places))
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

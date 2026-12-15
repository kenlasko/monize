import type { Category } from "../categories/entities/category.entity";
import type { TaxTreatment } from "../categories/category-tax.types";
import type { TaxLinePayeeMode } from "../categories/category-tax-line.types";
import { FxAggregate } from "../common/fx-aggregate";
import type { TaxForm } from "../tax-forms/entities/tax-form.entity";
import type { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import type { TaxPlanNode } from "./tax-summary-plans";

/**
 * The tree the Tax Summary's sections are folded into: treatment, then form
 * and copy, then line. A category (tax-summary-sections.ts) and a retirement
 * plan's contribution kind (tax-summary-plans.ts) are placed under the same
 * (form, copy, line) keys, so both meet on one line.
 */

export interface Figures {
  total: FxAggregate;
  claim: FxAggregate;
}

export interface CategoryNode extends Figures {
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

export interface LineNode extends Figures {
  line: TaxFormLine | null;
  transactions: Set<string>;
  attached: Set<string>;
  categories: CategoryNode[];
  plans: TaxPlanNode[];
}

export interface FormNode extends Figures {
  form: TaxForm | null;
  copy: string | null;
  lines: Map<string, LineNode>;
  /** The categories already folded into the form's figures. */
  folded: Set<string>;
}

export interface SectionNode extends Figures {
  forms: Map<string, FormNode>;
}

export type SectionTree = Map<TaxTreatment, SectionNode>;

/** The (form, copy) key; `|` is the Unassigned bucket, which has no copy. */
export function formKeyOf(form: TaxForm | null, copy: string | null): string {
  return form ? `${form.id}|${copy ?? ""}` : "|";
}

export function lineKeyOf(line: TaxFormLine | null): string {
  return line?.id ?? "";
}

const newFigures = (): Figures => ({
  total: new FxAggregate(),
  claim: new FxAggregate(),
});

export function fold(into: Figures, part: Figures): void {
  into.total.merge(part.total);
  into.claim.merge(part.claim);
}

/** The section of `treatment`, added to `tree` on first use. */
export function sectionNodeIn(
  tree: SectionTree,
  treatment: TaxTreatment,
): SectionNode {
  let section = tree.get(treatment);
  if (!section) {
    section = { ...newFigures(), forms: new Map() };
    tree.set(treatment, section);
  }
  return section;
}

/** The node of a form and copy in `section`, added on first use. */
export function formNodeIn(
  section: SectionNode,
  form: TaxForm | null,
  copy: string | null,
): FormNode {
  const key = formKeyOf(form, copy);
  let node = section.forms.get(key);
  if (!node) {
    node = {
      ...newFigures(),
      form,
      copy: form ? copy : null,
      lines: new Map(),
      folded: new Set(),
    };
    section.forms.set(key, node);
  }
  return node;
}

/** The node of a line (null for a form's rows that name none), added on first use. */
export function lineNodeIn(form: FormNode, line: TaxFormLine | null): LineNode {
  const key = lineKeyOf(line);
  let node = form.lines.get(key);
  if (!node) {
    node = {
      ...newFigures(),
      line,
      transactions: new Set(),
      attached: new Set(),
      categories: [],
      plans: [],
    };
    form.lines.set(key, node);
  }
  return node;
}

/** Folds a category's or a plan's node into its line: figures and coverage. */
export function foldIntoLine(
  line: LineNode,
  node: Figures & {
    transactions: ReadonlySet<string>;
    attached: ReadonlySet<string>;
  },
): void {
  for (const id of node.transactions) line.transactions.add(id);
  for (const id of node.attached) line.attached.add(id);
  fold(line, node);
}

/** The source currencies of an aggregate's missing pairs ("EUR->USD"). */
export function missingCurrenciesOf(...aggregates: FxAggregate[]): string[] {
  const codes = new Set<string>();
  for (const aggregate of aggregates) {
    for (const pair of aggregate.missingPairs) codes.add(pair.split("->")[0]);
  }
  return [...codes].sort();
}

export function figuresOut(node: Figures, places: number) {
  return {
    total: node.total.totalAt(places),
    knownTotal: node.total.knownSubtotalAt(places),
    claimable: node.claim.totalAt(places),
    knownClaimable: node.claim.knownSubtotalAt(places),
  };
}

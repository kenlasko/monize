import type { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { FxAggregate } from "../common/fx-aggregate";
import type { TaxForm } from "../tax-forms/entities/tax-form.entity";
import type { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  ledgerRowKey,
  loadRetirementPlanTaxRows,
  type RetirementPlanTaxKind,
} from "../retirement-plans/retirement-plan-tax";
import type { RetirementPlanRow } from "../retirement-plans/retirement-plan-row";
import { attachedTransactionsSql } from "./attached-transactions-sql";
import type { TaxSummaryPlan, TaxYearRange } from "./dto/tax-summary.dto";
import type { ReportConverter } from "./report-currency.service";
import type { RawTaxRow } from "./tax-summary-query";
import {
  type Figures,
  figuresOut,
  fold,
  foldIntoLine,
  formNodeIn,
  lineNodeIn,
  missingCurrenciesOf,
  type SectionTree,
  sectionNodeIn,
} from "./tax-summary-tree";

/**
 * The retirement plans in the Tax Summary (docs/specs/retirement-accounts.md
 * section 8): each contribution kind with a tax treatment is a node under its
 * form, copy and line, holding the rows of the plan's own window of the year,
 * and a row such a kind counts is in no category's figure (RA-5).
 */

/** A treated kind and its rows, folded into the report's currency. */
export interface TaxPlanNode
  extends
    Figures,
    Pick<
      RetirementPlanTaxKind,
      | "planId"
      | "kindId"
      | "treatment"
      | "taxFormId"
      | "taxFormLineId"
      | "taxFormCopy"
      | "startDate"
      | "endDate"
      | "aligned"
    > {
  /** "Plan: Kind". */
  name: string;
  /** The distinct transactions the rows are on. */
  transactions: ReadonlySet<string>;
  /** Those with a receipt on either leg. */
  attached: ReadonlySet<string>;
}

/**
 * The summary's retirement plan half: the nodes of `taxYear`, `rows` without
 * those a treated kind counts, and how many transactions each category lost
 * that way. With no such plan, `rows` as given.
 */
export async function applyRetirementPlans(
  dataSource: DataSource,
  userId: string,
  taxYear: TaxYearRange,
  rows: readonly RawTaxRow[],
  reportingCurrency: string,
  buildConverter: (
    rows: readonly RetirementPlanRow[],
  ) => Promise<ReportConverter>,
): Promise<{
  rows: readonly RawTaxRow[];
  plans: TaxPlanNode[];
  planTransactionCounts: ReadonlyMap<string, number>;
}> {
  const { kinds, countedKeys, attached } = await withScopedDb(
    dataSource,
    async (m) => {
      const read = await loadRetirementPlanTaxRows(m, userId, {
        taxYear,
        convertTo: reportingCurrency,
        incomingDates: rows.flatMap((row) =>
          row.counterpart_date ? [row.counterpart_date] : [],
        ),
      });
      const legs = new Set(
        read.kinds.flatMap((kind) => kind.rows.flatMap(transactionIdsOf)),
      );
      const found: { transaction_id: string }[] =
        legs.size === 0
          ? []
          : await m.query(
              `SELECT att.transaction_id
                 FROM ${attachedTransactionsSql("$1")} att
                WHERE att.transaction_id = ANY($2::uuid[])`,
              [userId, [...legs]],
            );
      return { ...read, attached: new Set(found.map((r) => r.transaction_id)) };
    },
  );
  const isCounted = (row: RawTaxRow) =>
    !!row.transaction_id &&
    countedKeys.has(ledgerRowKey(row.transaction_id, row.split_id));
  const kept =
    countedKeys.size === 0 ? rows : rows.filter((row) => !isCounted(row));
  const planTransactionCounts =
    countedKeys.size === 0
      ? new Map<string, number>()
      : transactionsByCategory(rows.filter(isCounted));
  if (kinds.length === 0) {
    return { rows: kept, plans: [], planTransactionCounts };
  }
  const convert = await buildConverter(kinds.flatMap((kind) => kind.rows));
  return {
    rows: kept,
    plans: kinds.map((kind) =>
      planNodeOf(kind, convert, reportingCurrency, attached),
    ),
    planTransactionCounts,
  };
}

/** Each category's distinct transactions among `rows`. */
function transactionsByCategory(
  rows: readonly RawTaxRow[],
): Map<string, number> {
  const ids = new Map<string, Set<string>>();
  for (const { category_id: category, transaction_id: id } of rows) {
    if (!category || !id) continue;
    ids.set(category, (ids.get(category) ?? new Set<string>()).add(id));
  }
  return new Map([...ids].map(([category, set]) => [category, set.size]));
}

/** The transactions of a row's two legs; a receipt on either covers it. */
function transactionIdsOf(row: RetirementPlanRow): string[] {
  return row.otherLeg
    ? [row.transactionId, row.otherLeg.transactionId]
    : [row.transactionId];
}

/**
 * A kind's rows folded one by one, positive as the plan counts them, so a
 * contribution raises its section. As on the plan's page, a row with no rate
 * withholds the total and the rest stays in the known part (INV-FX-001).
 */
export function planNodeOf(
  kind: RetirementPlanTaxKind,
  convert: ReportConverter,
  reportingCurrency: string,
  attachedIds: ReadonlySet<string>,
): TaxPlanNode {
  const total = new FxAggregate();
  const transactions = new Set<string>();
  const attached = new Set<string>();
  for (const row of kind.rows) {
    total.add(
      convert(Number(row.amount), row),
      row.currency_code,
      reportingCurrency,
    );
    transactions.add(row.transactionId);
    if (transactionIdsOf(row).some((id) => attachedIds.has(id))) {
      attached.add(row.transactionId);
    }
  }
  return {
    planId: kind.planId,
    kindId: kind.kindId,
    name: `${kind.planName}: ${kind.kindName}`,
    treatment: kind.treatment,
    taxFormId: kind.taxFormId,
    taxFormLineId: kind.taxFormLineId,
    taxFormCopy: kind.taxFormCopy,
    startDate: kind.startDate,
    endDate: kind.endDate,
    aligned: kind.aligned,
    total,
    // A kind has no percentage: its whole total is claimable.
    claim: total,
    transactions,
    attached,
  };
}

/**
 * Folds each node once into its line, its form and its section. A kind whose
 * form is gone sits in the Unassigned bucket, one whose line is gone under
 * the form's rows that name no line, as a category does.
 */
export function foldPlanNodes(
  tree: SectionTree,
  plans: readonly TaxPlanNode[],
  forms: ReadonlyMap<string, TaxForm>,
  lines: ReadonlyMap<string, TaxFormLine>,
): void {
  for (const plan of plans) {
    const form = (plan.taxFormId && forms.get(plan.taxFormId)) || null;
    const line =
      (form && plan.taxFormLineId && lines.get(plan.taxFormLineId)) || null;
    const section = sectionNodeIn(tree, plan.treatment);
    const formNode = formNodeIn(section, form, plan.taxFormCopy);
    const lineNode = lineNodeIn(formNode, line);
    lineNode.plans.push(plan);
    foldIntoLine(lineNode, plan);
    fold(formNode, plan);
    fold(section, plan);
  }
}

export function planOut(node: TaxPlanNode, places: number): TaxSummaryPlan {
  return {
    planId: node.planId,
    kindId: node.kindId,
    name: node.name,
    startDate: node.startDate,
    endDate: node.endDate,
    aligned: node.aligned,
    ...figuresOut(node, places),
    transactionCount: node.transactions.size,
    withAttachmentCount: node.attached.size,
    missingCurrencies: missingCurrenciesOf(node.total),
  };
}

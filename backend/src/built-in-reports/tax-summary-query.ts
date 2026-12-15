import type { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import type { FxConversion } from "../common/fx-conversion";
import { MONEY_SCALE, toMoneyNumber } from "../common/round.util";
import type { Category } from "../categories/entities/category.entity";
import {
  linkedPayeeNames,
  loadCategoryTaxLines,
} from "../categories/category-tax-lines";
import { Tag } from "../tags/entities/tag.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  ConversionGaps,
  type RawRateBasis,
  type ReportConverter,
  wholeGroups,
} from "./report-currency.service";
import {
  type TaxPlacementReference,
  buildTaxSections,
  taxRowOutcome,
  type TransferAccounts,
  untrackedCategoryCount,
} from "./tax-summary-sections";
import type { TaxPlanNode } from "./tax-summary-plans";
import { missingCurrenciesOf } from "./tax-summary-tree";
import type { TaxSummaryResponse } from "./dto/tax-summary.dto";

/**
 * The rows the Tax Summary's read returns (getTaxSummary in
 * tax-recurring-reports.service.ts) and the section 8.3 sections built from
 * them (docs/specs/category-tax-groups.md).
 */

/** One posting the Tax Summary reads. */
export interface RawTaxRow extends RawRateBasis {
  category_id: string | null;
  amount: string;
  /** The register transaction (a split's parent); null for an investment posting. */
  transaction_id?: string | null;
  /** The split line the row is; null or absent for a whole transaction or an investment posting. */
  split_id?: string | null;
  /**
   * For a CT-7 transfer leg, the incoming leg's date (`YYYY-MM-DD`), which a
   * retirement plan judges the transfer by; null when the owner cannot see it.
   */
  counterpart_date?: string | null;
  has_attachment?: boolean;
  /** A CT-7 outgoing transfer leg: never income or an expense (INV-REPORT-003). */
  transfer_leg?: boolean;
  /**
   * For a CT-7 transfer leg, whether the account it leaves and the account it
   * reaches are tax-advantaged (the latter false when that account is not the
   * owner's). Each tax form line applies the rule under its own treatment
   * (`transferRefusal`, issue #3047).
   */
  from_tax_advantaged?: boolean;
  to_tax_advantaged?: boolean;
  /**
   * The tags the row carries: its transaction's and, for a split line, the
   * line's own (issue #3021). Null or absent is none.
   */
  tag_ids?: readonly string[] | null;
  /**
   * The payee the row is paid to: its transaction's (a split line's parent's)
   * or, for an investment posting, its settlement row's (issue #3044). Null
   * or absent is none.
   */
  payee_id?: string | null;
}

/**
 * Everything the summary reports from the rows its read returned, but the tax
 * year and the currency: the sections and totals over the tax-included rows,
 * the groups left out for want of a rate, and the untracked categories.
 * `plans` are the retirement plan nodes of the year, whose rows are already
 * out of `rows` (`applyRetirementPlans`), and `planTransactionCounts` how many
 * transactions each category lost to them.
 */
export async function summarizeTaxRows(
  dataSource: DataSource,
  userId: string,
  rows: readonly RawTaxRow[],
  categories: ReadonlyMap<string, Category>,
  reportingCurrency: string,
  places: number,
  buildConverter: (rows: readonly RawTaxRow[]) => Promise<ReportConverter>,
  plans: readonly TaxPlanNode[] = [],
  planTransactionCounts: ReadonlyMap<string, number> = new Map(),
): Promise<Omit<TaxSummaryResponse, "taxYear" | "currency">> {
  const included = rows.filter(
    (row) => categories.get(row.category_id ?? "")?.taxInclude === true,
  );
  const reference = await loadTaxReference(
    dataSource,
    userId,
    included.length > 0 || plans.length > 0,
  );
  // A row no tax form line of its category counts is in no figure: it is
  // dropped before anything is converted, so it cannot withhold its
  // category's currency group for want of a rate, and counted where the
  // report can say why. A deductible or credit transfer into an account that
  // is not marked tax-advantaged is counted in uncountedTransferCount (CT-7,
  // INV-TAXSUM-001), also when another line of its category counts it; a row
  // every line requires a tag of (issue #3021) or leaves out the payee of
  // (issue #3044) is counted in untaggedRowCount, a whole transaction or one
  // split line each. The treatment that decides CT-7 is each line's (issue
  // #3047).
  const admitted: RawTaxRow[] = [];
  let untaggedRowCount = 0;
  let uncountedTransferCount = 0;
  for (const row of included) {
    const category = categories.get(row.category_id ?? "");
    if (!category) continue;
    const { outcome, uncountedTransfer } = taxRowOutcome(
      reference,
      category,
      new Set(row.tag_ids ?? []),
      row.payee_id ?? null,
      transferOf(row),
    );
    if (uncountedTransfer) uncountedTransferCount += 1;
    if (outcome === "counted") admitted.push(row);
    else if (outcome === "untagged") untaggedRowCount += 1;
  }
  // A category nets its ordinary rows with its outgoing transfer legs, so its
  // whole (category, currency) group is left out when any of them has no rate
  // on its date (INV-FX-001): a debit kept beside a dropped refund would
  // overstate it.
  const groupKey = (row: RawTaxRow) =>
    `${row.category_id ?? ""}|${row.currency_code}`;
  const rowAmount = (row: RawTaxRow) => toMoneyNumber(row.amount, MONEY_SCALE);
  const convert = wholeGroups(
    admitted,
    await buildConverter(admitted),
    groupKey,
    (row) => [rowAmount(row)],
  );
  const { sections, totals } = buildSections(
    admitted,
    reference,
    categories,
    reportingCurrency,
    places,
    (row, amount) => convert(amount, row),
    plans,
    planTransactionCounts,
  );
  // A group left out is unknown, never its unconverted figure: it is named by
  // currency and counted once. A category the report does not show (not
  // tax-included) withholds nothing.
  const gaps = new ConversionGaps();
  for (const row of admitted) {
    if (convert(rowAmount(row), row) === null) {
      gaps.record(row.currency_code, groupKey(row));
    }
  }
  for (const plan of plans) {
    for (const currency of missingCurrenciesOf(plan.total)) {
      gaps.record(currency, `plan:${plan.kindId}|${currency}`);
    }
  }
  return {
    sections,
    totals,
    untrackedCategoryCount: untrackedCategoryCount(
      rows
        .filter((row) => row.transfer_leg !== true)
        .map((row) => ({ categoryId: row.category_id })),
      categories,
    ),
    uncountedTransferCount,
    untaggedRowCount,
    missingCurrencies: gaps.missingCurrencies,
    excludedCount: gaps.excludedCount,
  };
}

/** The user's forms, lines, category tax lines, tag and payee names the sections read. */
export interface TaxReference extends TaxPlacementReference {
  tagNames: ReadonlyMap<string, string>;
  payeeNames: ReadonlyMap<string, string>;
}

/**
 * The reference data the sections are built over; nothing is read when no
 * tax-included row moved and no plan has a figure (`needed` false).
 */
export async function loadTaxReference(
  dataSource: DataSource,
  userId: string,
  needed: boolean,
): Promise<TaxReference> {
  if (!needed) {
    return {
      forms: new Map(),
      lines: new Map(),
      taxLines: new Map(),
      tagNames: new Map(),
      payeeNames: new Map(),
    };
  }
  return withScopedDb(dataSource, async (m) => {
    const forms = await m.getRepository(TaxForm).find({ where: { userId } });
    const lines = await m
      .getRepository(TaxFormLine)
      .find({ where: { userId } });
    const taxLines = await loadCategoryTaxLines(m, userId);
    const tags = await m.getRepository(Tag).find({ where: { userId } });
    const payeeNames = await linkedPayeeNames(m, userId, taxLines.values());
    return {
      forms: new Map(forms.map((form) => [form.id, form])),
      lines: new Map(lines.map((line) => [line.id, line])),
      taxLines,
      tagNames: new Map(tags.map((tag) => [tag.id, tag.name])),
      payeeNames,
    };
  });
}

/** A CT-7 transfer leg's account flags; undefined for every other row. */
function transferOf(row: RawTaxRow): TransferAccounts | undefined {
  return row.transfer_leg === true
    ? {
        fromTaxAdvantaged: row.from_tax_advantaged === true,
        toTaxAdvantaged: row.to_tax_advantaged === true,
      }
    : undefined;
}

/** The section 8.3 sections from the admitted tax-included rows. */
export function buildSections(
  rows: readonly RawTaxRow[],
  reference: TaxReference,
  categories: ReadonlyMap<string, Category>,
  reportingCurrency: string,
  places: number,
  convert: (row: RawTaxRow, amount: number) => FxConversion | null,
  plans: readonly TaxPlanNode[] = [],
  planTransactionCounts: ReadonlyMap<string, number> = new Map(),
) {
  return buildTaxSections({
    rows: rows.map((raw) => ({
      raw,
      categoryId: raw.category_id,
      currencyCode: raw.currency_code,
      amount: toMoneyNumber(raw.amount, MONEY_SCALE),
      transactionId: raw.transaction_id ?? null,
      hasAttachment: raw.has_attachment === true,
      tagIds: new Set(raw.tag_ids ?? []),
      transfer: transferOf(raw),
      payeeId: raw.payee_id ?? null,
    })),
    categories,
    ...reference,
    plans,
    planTransactionCounts,
    reportingCurrency,
    places,
    convert: (row, amount) => convert(row.raw, amount),
  });
}

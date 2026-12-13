import type { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import type { FxConversion } from "../common/fx-conversion";
import { MONEY_SCALE, toMoneyNumber } from "../common/round.util";
import type { Category } from "../categories/entities/category.entity";
import type { CategoryTaxLineRef } from "../categories/category-tax-line.types";
import { loadCategoryTaxLines } from "../categories/category-tax-lines";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import {
  ConversionGaps,
  type RawRateBasis,
  type ReportConverter,
  wholeGroups,
} from "./report-currency.service";
import {
  buildTaxSections,
  untrackedCategoryCount,
} from "./tax-summary-sections";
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
  has_attachment?: boolean;
  /** A CT-7 outgoing transfer leg: never income or an expense (INV-REPORT-003). */
  transfer_leg?: boolean;
  /**
   * A CT-7 transfer leg under a DEDUCTIBLE or CREDIT category whose other
   * account is not one of the owner's tax-advantaged accounts: read only to be
   * counted in `uncountedTransferCount`, never in a figure.
   */
  transfer_uncounted?: boolean;
  /**
   * The tags the row carries: its transaction's and, for a split line, the
   * line's own (issue #3021). Null or absent is none.
   */
  tag_ids?: readonly string[] | null;
}

/**
 * Everything the summary reports from the rows its read returned, but the tax
 * year and the currency: the sections and totals over the tax-included rows,
 * the groups left out for want of a rate, and the untracked categories.
 */
export async function summarizeTaxRows(
  dataSource: DataSource,
  userId: string,
  rows: readonly RawTaxRow[],
  categories: ReadonlyMap<string, Category>,
  reportingCurrency: string,
  places: number,
  buildConverter: (rows: readonly RawTaxRow[]) => Promise<ReportConverter>,
): Promise<Omit<TaxSummaryResponse, "taxYear" | "currency">> {
  const included = rows.filter(
    (row) => categories.get(row.category_id ?? "")?.taxInclude === true,
  );
  // A deductible or credit transfer into an account that is not marked
  // tax-advantaged is left out of every figure and only counted, so the report
  // can say so rather than lose it silently (CT-7, INV-TAXSUM-001).
  const taxRows = included.filter((row) => row.transfer_uncounted !== true);
  const uncountedTransferCount = included.length - taxRows.length;
  // A category nets its ordinary rows with its outgoing transfer legs, so its
  // whole (category, currency) group is left out when any of them has no rate
  // on its date (INV-FX-001): a debit kept beside a dropped refund would
  // overstate it.
  const groupKey = (row: RawTaxRow) =>
    `${row.category_id ?? ""}|${row.currency_code}`;
  const rowAmount = (row: RawTaxRow) => toMoneyNumber(row.amount, MONEY_SCALE);
  const convert = wholeGroups(
    taxRows,
    await buildConverter(taxRows),
    groupKey,
    (row) => [rowAmount(row)],
  );
  const { sections, totals, untaggedRowCount } = await loadTaxSections(
    dataSource,
    userId,
    taxRows,
    categories,
    reportingCurrency,
    places,
    (row, amount) => convert(amount, row),
  );
  // A group left out is unknown, never its unconverted figure: it is named by
  // currency and counted once. A category the report does not show (not
  // tax-included) withholds nothing.
  const gaps = new ConversionGaps();
  for (const row of taxRows) {
    if (convert(rowAmount(row), row) === null) {
      gaps.record(row.currency_code, groupKey(row));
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

/**
 * The section 8.3 sections from the tax-included rows, with the user's forms
 * and lines to name them; no form is read when nothing tax-included moved.
 */
export async function loadTaxSections(
  dataSource: DataSource,
  userId: string,
  rows: readonly RawTaxRow[],
  categories: ReadonlyMap<string, Category>,
  reportingCurrency: string,
  places: number,
  convert: (row: RawTaxRow, amount: number) => FxConversion | null,
) {
  const { forms, lines, taxLines } =
    rows.length === 0
      ? {
          forms: [] as TaxForm[],
          lines: [] as TaxFormLine[],
          taxLines: new Map<string, CategoryTaxLineRef[]>(),
        }
      : await withScopedDb(dataSource, async (m) => ({
          forms: await m.getRepository(TaxForm).find({ where: { userId } }),
          lines: await m.getRepository(TaxFormLine).find({ where: { userId } }),
          taxLines: await loadCategoryTaxLines(m, userId),
        }));
  return buildTaxSections({
    rows: rows.map((raw) => ({
      raw,
      categoryId: raw.category_id,
      currencyCode: raw.currency_code,
      amount: toMoneyNumber(raw.amount, MONEY_SCALE),
      transactionId: raw.transaction_id ?? null,
      hasAttachment: raw.has_attachment === true,
      tagIds: new Set(raw.tag_ids ?? []),
    })),
    categories,
    forms: new Map(forms.map((form) => [form.id, form])),
    lines: new Map(lines.map((line) => [line.id, line])),
    taxLines,
    reportingCurrency,
    places,
    convert: (row, amount) => convert(row.raw, amount),
  });
}

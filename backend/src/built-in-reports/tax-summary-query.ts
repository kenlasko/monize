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
  taxRowAdmitted,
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
  const reference = await loadTaxReference(
    dataSource,
    userId,
    taxRows.length > 0,
  );
  // A row no tax form line of its category counts, because every line it is
  // on requires a tag the row does not carry (issue #3021) or leaves out its
  // payee (issue #3044), is in no figure:
  // it is dropped before anything is converted, so it cannot withhold its
  // category's currency group for want of a rate, and only counted (a whole
  // transaction or one split line each), so the report can say so.
  const admitted: RawTaxRow[] = [];
  let untaggedRowCount = 0;
  for (const row of taxRows) {
    const category = categories.get(row.category_id ?? "");
    if (
      category &&
      !taxRowAdmitted(
        reference,
        category,
        new Set(row.tag_ids ?? []),
        row.payee_id ?? null,
      )
    ) {
      untaggedRowCount += 1;
    } else {
      admitted.push(row);
    }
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
 * tax-included row moved (`needed` false).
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

/** The section 8.3 sections from the admitted tax-included rows. */
export function buildSections(
  rows: readonly RawTaxRow[],
  reference: TaxReference,
  categories: ReadonlyMap<string, Category>,
  reportingCurrency: string,
  places: number,
  convert: (row: RawTaxRow, amount: number) => FxConversion | null,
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
      payeeId: raw.payee_id ?? null,
    })),
    categories,
    ...reference,
    reportingCurrency,
    places,
    convert: (row, amount) => convert(row.raw, amount),
  });
}

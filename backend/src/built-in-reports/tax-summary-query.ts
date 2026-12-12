import type { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import type { FxConversion } from "../common/fx-conversion";
import { MONEY_SCALE, toMoneyNumber } from "../common/round.util";
import type { Category } from "../categories/entities/category.entity";
import { TaxForm } from "../tax-forms/entities/tax-form.entity";
import { TaxFormLine } from "../tax-forms/entities/tax-form-line.entity";
import type { RawRateBasis } from "./report-currency.service";
import { buildTaxSections } from "./tax-summary-sections";

/**
 * The rows the Tax Summary's read returns (getTaxSummary in
 * tax-recurring-reports.service.ts) and the section 8.3 sections built from
 * them (docs/future-plans/category-tax-groups.md).
 */

/** One posting the Tax Summary reads. */
export interface RawTaxRow extends RawRateBasis {
  category_id: string | null;
  amount: string;
  /** The register transaction (a split's parent); null for an investment posting. */
  transaction_id?: string | null;
  has_attachment?: boolean;
  /** A CT-7 outgoing transfer leg: tax sections only, never the legacy lists. */
  transfer_leg?: boolean;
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
  const { forms, lines } =
    rows.length === 0
      ? { forms: [] as TaxForm[], lines: [] as TaxFormLine[] }
      : await withScopedDb(dataSource, async (m) => ({
          forms: await m.getRepository(TaxForm).find({ where: { userId } }),
          lines: await m.getRepository(TaxFormLine).find({ where: { userId } }),
        }));
  return buildTaxSections({
    rows: rows.map((raw) => ({
      raw,
      categoryId: raw.category_id,
      currencyCode: raw.currency_code,
      amount: toMoneyNumber(raw.amount, MONEY_SCALE),
      transactionId: raw.transaction_id ?? null,
      hasAttachment: raw.has_attachment === true,
    })),
    categories,
    forms: new Map(forms.map((form) => [form.id, form])),
    lines: new Map(lines.map((line) => [line.id, line])),
    reportingCurrency,
    places,
    convert: (row, amount) => convert(row.raw, amount),
  });
}

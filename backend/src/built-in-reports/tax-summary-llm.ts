import { treatmentTakesPercentage } from "../categories/category-tax.types";
import type {
  TaxSummaryCategory,
  TaxSummaryPlan,
  TaxSummaryResponse,
  TaxSummaryTotals,
  TaxYearRange,
} from "./dto/tax-summary.dto";

/**
 * The Tax Summary as a model reads it (`generate_report` type `tax_summary`,
 * on the AI Assistant and the MCP server alike): the REST response's figures
 * without its ids and duplicated coverage, and at most
 * {@link TAX_SUMMARY_LLM_MAX_CATEGORIES} category rows.
 *
 * A subtotal is not a total: a `total` or `claimable` stays `null` when any of
 * its components could not be converted, and the part that did rides beside it
 * as `knownTotal` / `knownClaimable`, only then. `claimable` is given only in
 * the sections whose categories can carry a percentage (DEDUCTIBLE, CREDIT);
 * elsewhere it equals the total.
 *
 * A retirement plan's contributions ride on their line as `plans`, each with
 * the plan's own contribution window; they are few (a plan's kinds are
 * bounded) and outside the category cap.
 */

/** Category rows a model is sent; the largest by amount are kept. */
export const TAX_SUMMARY_LLM_MAX_CATEGORIES = 60;

/**
 * What a retirement plan's contributions are called when the reader is a
 * delegate: plans are the owner's alone (docs/specs/retirement-accounts.md
 * decision 13), so the figure stays and the plan's name does not.
 */
export const HIDDEN_PLAN_NAME = "Retirement plan contribution";

interface Figures {
  total: number | null;
  knownTotal: number;
  claimable: number | null;
  knownClaimable: number;
}

export interface LlmTaxFigures {
  total: number | null;
  knownTotal?: number;
  claimable?: number | null;
  knownClaimable?: number;
}

export interface LlmTaxCategory extends LlmTaxFigures {
  name: string;
  percentage?: number;
  transactionCount: number;
  withAttachmentCount: number;
  missingCurrencies?: string[];
  /**
   * The tags this line requires of the category (issue #3021): its figures
   * here count only transactions carrying one of them, so the same category
   * may read differently on another line. Absent when none is required.
   */
  requiredTags?: string[];
  /**
   * The payees this line counts the category for (issue #3044): only these
   * when `payeeMode` is `only`, every payee but these when it is `except`.
   * Both absent when the line counts every payee.
   */
  payeeMode?: "only" | "except";
  payees?: string[];
  /**
   * Two links with different payee rules count the category on this line,
   * so its figure here counts rows either admits. Absent otherwise.
   */
  mixedRules?: true;
}

/** A retirement plan's contributions reported on a line. */
export interface LlmTaxPlan extends LlmTaxFigures {
  name: string;
  /** The plan's contribution window these figures cover, both ends inclusive. */
  startDate: string;
  endDate: string;
  /** False when that window is not the tax year. */
  aligned: boolean;
  transactionCount: number;
  withAttachmentCount: number;
  missingCurrencies?: string[];
}

export interface LlmTaxLine extends LlmTaxFigures {
  lineNumber: string | null;
  lineName: string | null;
  transactionCount: number;
  withAttachmentCount: number;
  categories: LlmTaxCategory[];
  /** Absent when no retirement plan reports here. */
  plans?: LlmTaxPlan[];
  omittedCategories?: number;
}

export interface LlmTaxForm extends LlmTaxFigures {
  formName: string | null;
  copy?: string;
  lines: LlmTaxLine[];
  omittedCategories?: number;
}

export interface LlmTaxSection extends LlmTaxFigures {
  treatment: string;
  forms: LlmTaxForm[];
  omittedCategories?: number;
}

export interface LlmTaxSummary {
  taxYear: TaxYearRange;
  currency: string;
  /** False while any figure below left a group out for a missing rate. */
  fxComplete: boolean;
  missingCurrencies: string[];
  totals: Record<keyof TaxSummaryTotals, number | null>;
  /** The converted part of each total, present only while `fxComplete` is false. */
  knownSubtotals?: Record<keyof TaxSummaryTotals, number>;
  sections: LlmTaxSection[];
  untrackedCategoryCount: number;
  /**
   * Deductible or credit transfers left out because the account they went
   * into is not marked tax-advantaged; present only when there are any.
   */
  uncountedTransferCount?: number;
  /**
   * Rows left out because no tax form line their category is on admits them:
   * each requires a tag they do not carry (issue #3021) or leaves out their
   * payee (issue #3044); present only when there are any.
   */
  untaggedRowCount?: number;
  categoryCount: number;
  truncated: boolean;
  omittedCategories?: number;
}

function figures(node: Figures, withClaimable: boolean): LlmTaxFigures {
  return {
    total: node.total,
    ...(node.total === null ? { knownTotal: node.knownTotal } : {}),
    ...(withClaimable
      ? {
          claimable: node.claimable,
          ...(node.claimable === null
            ? { knownClaimable: node.knownClaimable }
            : {}),
        }
      : {}),
  };
}

function planOut(
  plan: TaxSummaryPlan,
  withClaimable: boolean,
  hideName: boolean,
): LlmTaxPlan {
  return {
    name: hideName ? HIDDEN_PLAN_NAME : plan.name,
    startDate: plan.startDate,
    endDate: plan.endDate,
    aligned: plan.aligned,
    ...figures(plan, withClaimable),
    transactionCount: plan.transactionCount,
    withAttachmentCount: plan.withAttachmentCount,
    ...(plan.missingCurrencies.length > 0
      ? { missingCurrencies: plan.missingCurrencies }
      : {}),
  };
}

function omitted(count: number): { omittedCategories?: number } {
  return count > 0 ? { omittedCategories: count } : {};
}

/**
 * Every category the report lists, once each, in report order. A category
 * on several tax form lines (#3016) appears under each of them with the same
 * figures; it is one category.
 */
function distinctCategories(
  response: TaxSummaryResponse,
): TaxSummaryCategory[] {
  const byId = new Map<string, TaxSummaryCategory>();
  for (const section of response.sections) {
    for (const form of section.forms) {
      for (const line of form.lines) {
        for (const category of line.categories) {
          if (!byId.has(category.categoryId)) {
            byId.set(category.categoryId, category);
          }
        }
      }
    }
  }
  return [...byId.values()];
}

/**
 * The ids of the categories a model is sent: every one while they fit, else
 * the `max` largest by the absolute amount that converted, ties in report
 * order. A kept category is sent under each of its lines.
 */
function keptCategories(
  all: readonly TaxSummaryCategory[],
  max: number,
): ReadonlySet<string> {
  if (all.length <= max) return new Set(all.map((c) => c.categoryId));
  const ranked = all
    .map((category, index) => ({ category, index }))
    .sort(
      (a, b) =>
        Math.abs(b.category.knownTotal) - Math.abs(a.category.knownTotal) ||
        a.index - b.index,
    );
  return new Set(
    ranked.slice(0, max).map(({ category }) => category.categoryId),
  );
}

export function toLlmTaxSummary(
  response: TaxSummaryResponse,
  max: number = TAX_SUMMARY_LLM_MAX_CATEGORIES,
  { hidePlanNames = false }: { hidePlanNames?: boolean } = {},
): LlmTaxSummary {
  const all = distinctCategories(response);
  const kept = keptCategories(all, max);
  const categoryCount = all.length;

  const sections = response.sections.map((section): LlmTaxSection => {
    const claim = treatmentTakesPercentage(section.treatment);
    let sectionOmitted = 0;
    const forms = section.forms.flatMap((form): LlmTaxForm[] => {
      let formOmitted = 0;
      const lines = form.lines.flatMap((line): LlmTaxLine[] => {
        const categories = line.categories
          .filter((category) => kept.has(category.categoryId))
          .map((category): LlmTaxCategory => ({
            name: category.name,
            ...figures(category, claim),
            ...(category.percentage !== null
              ? { percentage: category.percentage }
              : {}),
            transactionCount: category.transactionCount,
            withAttachmentCount: category.withAttachmentCount,
            ...(category.missingCurrencies.length > 0
              ? { missingCurrencies: category.missingCurrencies }
              : {}),
            ...(category.requiredTagNames.length > 0
              ? { requiredTags: category.requiredTagNames }
              : {}),
            ...(category.payeeMode !== "any"
              ? { payeeMode: category.payeeMode, payees: category.payeeNames }
              : {}),
            ...(category.mixedRules ? { mixedRules: true as const } : {}),
          }));
        const lineOmitted = line.categories.length - categories.length;
        formOmitted += lineOmitted;
        const plans = line.plans.map((plan) =>
          planOut(plan, claim, hidePlanNames),
        );
        if (categories.length === 0 && plans.length === 0) return [];
        return [
          {
            lineNumber: line.lineNumber,
            lineName: line.lineName,
            ...figures(line, claim),
            transactionCount: line.transactionCount,
            withAttachmentCount: line.withAttachmentCount,
            categories,
            ...(plans.length > 0 ? { plans } : {}),
            ...omitted(lineOmitted),
          },
        ];
      });
      sectionOmitted += formOmitted;
      if (lines.length === 0) return [];
      return [
        {
          formName: form.formName,
          ...(form.copy !== null ? { copy: form.copy } : {}),
          ...figures(form, claim),
          lines,
          ...omitted(formOmitted),
        },
      ];
    });
    return {
      treatment: section.treatment,
      ...figures(section, claim),
      forms,
      ...omitted(sectionOmitted),
    };
  });

  const keys = Object.keys(response.totals) as (keyof TaxSummaryTotals)[];
  const totals = Object.fromEntries(
    keys.map((key) => [key, response.totals[key].headline]),
  ) as LlmTaxSummary["totals"];
  const fxComplete = response.excludedCount === 0;
  const omittedCount = categoryCount - kept.size;

  return {
    taxYear: response.taxYear,
    currency: response.currency,
    fxComplete,
    missingCurrencies: response.missingCurrencies,
    totals,
    ...(fxComplete
      ? {}
      : {
          knownSubtotals: Object.fromEntries(
            keys.map((key) => [key, response.totals[key].known]),
          ) as LlmTaxSummary["knownSubtotals"],
        }),
    sections,
    untrackedCategoryCount: response.untrackedCategoryCount,
    ...(response.uncountedTransferCount > 0
      ? { uncountedTransferCount: response.uncountedTransferCount }
      : {}),
    ...(response.untaggedRowCount > 0
      ? { untaggedRowCount: response.untaggedRowCount }
      : {}),
    categoryCount,
    truncated: omittedCount > 0,
    ...omitted(omittedCount),
  };
}

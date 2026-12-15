import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { Category } from "../categories/entities/category.entity";
import { replaceCategoryTaxLines } from "../categories/category-tax-lines";
import { CategoryType } from "../categories/category-type.util";
import {
  TaxTreatment,
  defaultTaxTreatment,
  taxTreatmentFits,
} from "../categories/category-tax.types";
import { WITHHOLDING_FORMS } from "./mny/map/map-category-attributes";
import {
  ENGLISH_SOURCE,
  MoneyTextTranslator,
} from "./mny/model/money-category-groups";
import {
  moneyTaxCatalogueFor,
  MoneyTaxLine,
} from "./mny/model/money-tax-lines";
import {
  resolveByName,
  resolveLines,
  taxFormsTable,
  WantedTaxForm,
  WantedTaxLine,
} from "./category-tax-resolve";

/**
 * Writes a QIF `!Type:Cat` record's tax settings onto the category it
 * created or matched (docs/specs/category-tax-groups.md sections 10.3
 * and 10.4).
 *
 * `T` ticks "Include on Tax Reports". `R` is a TXF refnum, which Quicken and
 * Money both write. A QIF file has no locale, but the US (256-685) and Canadian
 * (701-795) refnum ranges are disjoint, so the refnum is resolved against the
 * combined US and Canada catalogue (lcid 4105), whichever edition holds it,
 * to a form and line. A refnum neither catalogue holds, or a value that is no number,
 * becomes a neutral line on one form, "Microsoft Money tax lines" in the
 * user's language, and is counted (CT-8: never invent a tax meaning).
 *
 * Fill blanks only, as the Money import does: a category that already has a
 * `tax_include`, treatment or tax form line keeps it, and the form and line
 * go on only as a pair, as the category's one link, where it has none. The treatment is the Money
 * import's rule (withholding lines are TAX_PAID, an income category is
 * taxable income, anything else a deduction) and always fits the stored
 * type.
 */

export interface QifCategoryTaxTarget {
  /** The category the record's path ended at. */
  readonly categoryId: string;
  readonly taxRelated: boolean;
  /** The record's `R` value, "" when it has none. */
  readonly taxSchedule: string;
}

export interface QifCategoryTaxCounts {
  /** Categories that got a form and line from the catalogue. */
  readonly linesFromCatalogue: number;
  /** Categories that got a neutral line (an unknown or non-numeric `R`). */
  readonly neutralLines: number;
  /** Categories whose `tax_include` the file ticked. */
  readonly includeSet: number;
  /** Categories that already held tax settings, left as they were. */
  readonly kept: number;
}

/** Money en-CA ships both tables; the refnum ranges do not overlap. */
const CATALOGUE = moneyTaxCatalogueFor(4105);
const NEUTRAL_FORM_NAME = "Microsoft Money tax lines";
/** `tax_form_lines.external_ref` is VARCHAR(50). */
const EXTERNAL_REF_LIMIT = 50;

interface Resolution {
  readonly form: WantedTaxForm & { readonly key: string };
  readonly line: (WantedTaxLine & { readonly key: string }) | null;
  readonly catalogueLine: MoneyTaxLine | null;
  readonly neutral: boolean;
}

/**
 * Form `key` is its name, which is unique per user. The neutral form and line
 * are named in the user's stored language (`storedLanguageTranslator`), as the
 * Money import names them, so the two importers find the same form.
 */
function resolveSchedule(
  schedule: string,
  translate: MoneyTextTranslator,
): Resolution {
  const refnum = /^\d+$/.test(schedule) ? Number(schedule) : null;
  if (refnum !== null && CATALOGUE) {
    const catalogueLine = CATALOGUE.line(refnum);
    if (catalogueLine) {
      const catalogueForm = CATALOGUE.formNamed(catalogueLine.formName);
      return {
        form: {
          key: catalogueLine.formName,
          name: catalogueLine.formName,
          jurisdiction: catalogueForm?.jurisdiction ?? catalogueLine.edition,
          externalRef: catalogueForm?.externalRef ?? null,
        },
        line: {
          key: catalogueLine.externalRef,
          formKey: catalogueLine.formName,
          lineNumber: catalogueLine.lineNumber,
          name: catalogueLine.name,
          externalRef: catalogueLine.externalRef,
        },
        catalogueLine,
        neutral: false,
      };
    }
    const header = CATALOGUE.formByRefnum(refnum);
    if (header) {
      return {
        form: {
          key: header.name,
          name: header.name,
          jurisdiction: header.jurisdiction,
          externalRef: header.externalRef,
        },
        line: null,
        catalogueLine: null,
        neutral: false,
      };
    }
  }
  const formName = translate(
    "categories.moneyTaxLines.neutralForm",
    NEUTRAL_FORM_NAME,
  );
  const label = schedule.slice(0, 40);
  const lineName = translate(
    "categories.moneyTaxLines.neutralLine",
    `Line ${label}`,
    { number: label },
  );
  return {
    form: {
      key: formName,
      name: formName,
      jurisdiction: null,
      externalRef: "QIF",
    },
    line: {
      key: `QIF:${schedule}`.slice(0, EXTERNAL_REF_LIMIT),
      formKey: formName,
      lineNumber: null,
      name: lineName,
      externalRef: `QIF:${schedule}`.slice(0, EXTERNAL_REF_LIMIT),
    },
    catalogueLine: null,
    neutral: true,
  };
}

/** The Money import's treatment rule, kept to what fits the stored type. */
function treatmentFor(
  type: CategoryType,
  resolution: Resolution | null,
): TaxTreatment {
  const catalogueLine = resolution?.catalogueLine;
  const wanted: TaxTreatment =
    catalogueLine?.sign === "E" && WITHHOLDING_FORMS.has(catalogueLine.formName)
      ? "TAX_PAID"
      : defaultTaxTreatment(type);
  return taxTreatmentFits(wanted, type) ? wanted : defaultTaxTreatment(type);
}

interface StoredTaxCategory {
  category_type: CategoryType;
  tax_include: boolean;
  tax_treatment: TaxTreatment | null;
  has_tax_lines: boolean;
}

export async function writeQifCategoryTax(
  manager: EntityManager,
  userId: string,
  targets: readonly QifCategoryTaxTarget[],
  /** The user's stored language; English without one. */
  translate: MoneyTextTranslator = ENGLISH_SOURCE,
): Promise<QifCategoryTaxCounts> {
  // One decision per category: a category named twice takes the first R, and
  // ticks if any record did.
  const merged = new Map<string, { taxRelated: boolean; schedule: string }>();
  for (const target of targets) {
    const schedule = target.taxSchedule.trim();
    if (!target.taxRelated && !schedule) continue;
    const known = merged.get(target.categoryId);
    merged.set(target.categoryId, {
      taxRelated: (known?.taxRelated ?? false) || target.taxRelated,
      schedule: known?.schedule || schedule,
    });
  }
  const counts = {
    linesFromCatalogue: 0,
    neutralLines: 0,
    includeSet: 0,
    kept: 0,
  };
  if (merged.size === 0) {
    return counts;
  }

  const stored = new Map(
    returnedRows<StoredTaxCategory & { id: string }>(
      // Locked: a person may edit the same category while the import runs.
      await manager.query(
        `SELECT c.id, c.category_type, c.tax_include, c.tax_treatment,
                EXISTS (SELECT 1 FROM category_tax_lines l
                         WHERE l.category_id = c.id AND l.user_id = c.user_id)
                  AS has_tax_lines
           FROM categories c
          WHERE c.user_id = $1 AND c.id = ANY($2::uuid[])
          ORDER BY id
            FOR UPDATE`,
        [userId, [...merged.keys()]],
      ),
    ).map((row) => [row.id, row]),
  );

  interface Plan {
    id: string;
    taxInclude?: true;
    taxTreatment?: TaxTreatment;
    resolution?: Resolution;
  }
  const plans: Plan[] = [];
  const resolutions = new Map<string, Resolution>();
  for (const [id, wish] of merged) {
    const row = stored.get(id);
    if (!row) continue;
    const plan: Plan = { id };
    if (wish.taxRelated && !row.tax_include) {
      plan.taxInclude = true;
      counts.includeSet += 1;
    }
    let resolution: Resolution | null = null;
    if (wish.schedule && !row.has_tax_lines) {
      resolution =
        resolutions.get(wish.schedule) ??
        resolveSchedule(wish.schedule, translate);
      resolutions.set(wish.schedule, resolution);
      plan.resolution = resolution;
      if (resolution.neutral) counts.neutralLines += 1;
      else counts.linesFromCatalogue += 1;
    }
    if (row.tax_treatment === null && (wish.taxRelated || resolution)) {
      plan.taxTreatment = treatmentFor(row.category_type, resolution);
    }
    if (!plan.taxInclude && !plan.taxTreatment && !plan.resolution) {
      counts.kept += 1;
      continue;
    }
    plans.push(plan);
  }

  const formsWanted = new Map<string, WantedTaxForm>();
  const linesWanted = new Map<string, WantedTaxLine>();
  for (const plan of plans) {
    if (!plan.resolution) continue;
    const { form, line } = plan.resolution;
    formsWanted.set(form.key, form);
    if (line) linesWanted.set(line.key, line);
  }
  const forms = await resolveByName(
    manager,
    userId,
    formsWanted,
    taxFormsTable(manager, userId),
  );
  const lines = await resolveLines(manager, userId, linesWanted, forms.idByKey);

  const repo = manager.getRepository(Category);
  for (const plan of plans) {
    if (!plan.taxInclude && !plan.taxTreatment) continue;
    await repo.update(
      { id: plan.id, userId },
      {
        ...(plan.taxInclude ? { taxInclude: true } : {}),
        ...(plan.taxTreatment ? { taxTreatment: plan.taxTreatment } : {}),
      },
    );
  }
  // A link only where the category had none (`has_tax_lines`, read under the
  // row lock above), so the replace adds it and removes nothing.
  await replaceCategoryTaxLines(
    manager,
    userId,
    plans.flatMap((plan) => {
      if (!plan.resolution) return [];
      const formId = forms.idByKey.get(plan.resolution.form.key);
      if (!formId) return [];
      return [
        {
          categoryId: plan.id,
          lines: [
            {
              taxFormId: formId,
              taxFormLineId: plan.resolution.line
                ? (lines.idByKey.get(plan.resolution.line.key) ?? null)
                : null,
              taxFormCopy: null,
              requiredTagIds: [],
              // The category's treatment as the import set it; null follows
              // the category's own (issue #3047).
              taxTreatment: plan.taxTreatment ?? null,
              taxPercentage: null,
              payeeMode: "any",
              payeeIds: [],
            },
          ],
        },
      ];
    }),
  );
  return counts;
}

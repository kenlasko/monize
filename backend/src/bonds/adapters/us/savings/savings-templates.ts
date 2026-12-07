import ee from "../templates/ee.template.json";
import i from "../templates/i.template.json";
import type { SourceDocument } from "../series/templates";
import type { SavingsProgram } from "./savings-code";

type Json = Record<string, unknown>;

/**
 * A savings bond program's structure with the per-series values left out: the
 * fixed rate, the sale window and the source (`docs/specs/us-savings-bonds.md`
 * section 4). `validFrom` is the first rate window (`YYYY-MM`) the template is
 * checked against Treasury's published values for; an earlier one is refused.
 */
export interface SavingsTemplate {
  readonly product: SavingsProgram;
  readonly infoUrl: string;
  readonly validFrom: string;
  readonly structure: {
    readonly instrument: Json;
    readonly schedule: Json;
    readonly rateRule: Json;
    readonly rest: Json;
  };
}

export const SAVINGS_TEMPLATES: Readonly<
  Record<SavingsProgram, SavingsTemplate>
> = {
  I: i as SavingsTemplate,
  EE: ee as SavingsTemplate,
};

/** What a savings series adds to its template. */
export interface SavingsValues {
  readonly seriesCode: string;
  readonly saleWindow: { readonly from: string; readonly to: string };
  /** The rate the window sells, a fraction as an exact decimal string ("0.014"). */
  readonly fixedRate: string;
  readonly source: SourceDocument;
}

/**
 * The template filled: the terms document, before `parseBondTerms`. The fixed
 * rate is the composite rule's `fixedRate` for Series I and the `annualRate`
 * of the fixed rule for Series EE.
 */
export function fillSavings(t: SavingsTemplate, v: SavingsValues): unknown {
  const s = t.structure;
  const rateField = s.rateRule.type === "FIXED" ? "annualRate" : "fixedRate";
  return {
    ...s.rest,
    instrument: { ...s.instrument, seriesCode: v.seriesCode },
    saleWindow: { from: v.saleWindow.from, to: v.saleWindow.to },
    schedule: { ...s.schedule },
    rateRule: { ...s.rateRule, [rateField]: v.fixedRate },
    source: { ...v.source },
  };
}

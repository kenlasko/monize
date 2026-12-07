import {
  BondFetch,
  FetchedSeries,
  SeriesFetchError,
} from "../../../bond-adapter";
import { BondTermsError, parseBondTerms } from "../../../domain/bond-terms";
import {
  getFromTreasury,
  SERIES_PROVIDER,
  TREASURY_HOST,
} from "../series/series-source";
import { ParsedSavingsCode } from "./savings-code";
import { fillSavings, SAVINGS_TEMPLATES } from "./savings-templates";
import { parseRatePage, RATE_PAGE_PATHS } from "./rate-page";

/** A rate page is about 70 KB; anything far larger is not the page. */
export const MAX_RATE_PAGE_BYTES = 1024 * 1024;

export function ratePageUrl(code: Pick<ParsedSavingsCode, "program">): string {
  return `https://${TREASURY_HOST}${RATE_PAGE_PATHS[code.program]}`;
}

/**
 * Reads one savings bond series (a program and a six-month rate window) from
 * the program's rate page on TreasuryDirect: the window's fixed rate, filled
 * into the program's template and passed through the strict terms parser. A
 * window before the template's first validated one is refused before anything
 * is requested; nothing is returned unless every check holds (INV-BOND-006).
 */
export async function fetchSavingsSeries(
  code: ParsedSavingsCode,
  get: BondFetch,
  now: () => Date = () => new Date(),
): Promise<FetchedSeries> {
  const template = SAVINGS_TEMPLATES[code.program];
  if (code.windowFrom.slice(0, 7) < template.validFrom) {
    throw new SeriesFetchError("TEMPLATE_NOT_VALIDATED", {
      seriesCode: code.code,
    });
  }
  const url = ratePageUrl(code);
  const retrievedAt = now().toISOString();
  const page = parseRatePage(
    await getFromTreasury(get, url, MAX_RATE_PAGE_BYTES, "rate page"),
    code.program,
    template.validFrom,
  );
  const fixedRate = page.fixedRates.get(code.windowFrom);
  if (fixedRate === undefined) {
    throw new SeriesFetchError("SERIES_NOT_PUBLISHED");
  }
  const terms = fillSavings(template, {
    seriesCode: code.code,
    saleWindow: { from: code.windowFrom, to: code.windowTo },
    fixedRate,
    source: {
      provider: SERIES_PROVIDER,
      url,
      document: `fixed rate ${code.windowFrom}`,
    },
  });
  try {
    parseBondTerms(terms);
  } catch (error) {
    if (error instanceof BondTermsError) {
      throw new SeriesFetchError(
        "SOURCE_FORMAT_CHANGED",
        { field: "terms" },
        { cause: error },
      );
    }
    throw error;
  }
  return {
    entry: { termsVersion: 1, publishedAt: code.windowFrom, terms },
    sources: [{ provider: SERIES_PROVIDER, url, retrievedAt }],
  };
}

import { Injectable } from "@nestjs/common";
import { addDaysYMD, todayYMD } from "../../common/date-utils";
import { isCalendarDate } from "../../common/validators/is-calendar-date.validator";
import {
  FxObservation,
  FxProviderName,
  FxRateProvider,
} from "./fx-provider.interface";
import { isWeekend, weekdayOnOrBefore } from "./weekday.util";

/** The euro, the one code every pair this provider answers has on one side. */
const EUR = "EUR";

/**
 * The irrevocable conversion rates of the eleven currencies the euro replaced
 * on 1999-01-01, in units of the currency per 1 euro, exactly as Council
 * Regulation (EC) No 2866/98 states them (six significant figures).
 *
 * Only the founding members: the fixed rate is right for them on every date,
 * because before 1999 there was no euro to quote and from 1999 the rate did
 * not move. A later member had a market rate against the euro before it
 * joined, which a fixed answer would overwrite or hide
 * (`docs/specs/euro-legacy-fixed-rates.md`, decision 3 and open question 1).
 */
export const EURO_FIXED_RATES: Readonly<Record<string, number>> = {
  ATS: 13.7603,
  BEF: 40.3399,
  DEM: 1.95583,
  ESP: 166.386,
  FIM: 5.94573,
  FRF: 6.55957,
  IEP: 0.787564,
  ITL: 1936.27,
  LUF: 40.3399,
  NLG: 2.20371,
  PTE: 200.482,
};

/** The founding currency of a pair whose other side is the euro; `null` for any other pair. */
function legacyCodeOf(from: string, to: string): string | null {
  const a = from.toUpperCase();
  const b = to.toUpperCase();
  if (a === EUR && b in EURO_FIXED_RATES) return b;
  if (b === EUR && a in EURO_FIXED_RATES) return a;
  return null;
}

/**
 * The euro conversion rates of the currencies the euro replaced, which no
 * market provider has: Frankfurter answers ATS/EUR with nothing before 1999
 * and with a floating blend after it, and Yahoo answers 404
 * (`docs/specs/euro-legacy-fixed-rates.md`).
 *
 * First in the chain, so a pair of EUR and a founding currency never reaches a
 * market provider. It carries EUR and the eleven codes, and answers only a
 * pair of EUR and one of them; two founding currencies (ATS/DEM) are answered
 * with nothing, which the chain passes to the next provider, whose market
 * rates are the truth before 1999 (decision 4). It does not `claim` its codes:
 * a claim would keep ATS/USD from reaching Frankfurter (decision 2).
 *
 * Every observation is euro-based (`{ from: "EUR", to: "ATS" }`) whichever
 * orientation was asked, so the legislated figure reaches `canonicalRateRow`
 * as stated (decision 6); a code that sorts before EUR is stored inverted, at
 * ten decimal places. A series is one observation per weekday in the window,
 * at any date up to today and none after it (decision 5); a latest or live
 * rate is dated today, or the Friday before on a weekend. No network call, so
 * no breaker, and a pair of EUR and a founding currency is never answered
 * with `null`.
 */
@Injectable()
export class EuroFixedFxProvider implements FxRateProvider {
  readonly name: FxProviderName = "euro_fixed";
  readonly source = "euro_fixed";

  async carries(code: string): Promise<boolean> {
    const upper = code.toUpperCase();
    return upper === EUR || upper in EURO_FIXED_RATES;
  }

  async fetchLatest(
    base: string,
    quotes: readonly string[],
  ): Promise<ReadonlyMap<string, FxObservation>> {
    const date = weekdayOnOrBefore(todayYMD());
    const found = new Map<string, FxObservation>();
    for (const quote of quotes) {
      const observation = this.observe(base, quote, date);
      if (observation !== null) found.set(quote, observation);
    }
    return found;
  }

  async fetchDailySeries(
    from: string,
    to: string,
    start: string,
    end: string,
  ): Promise<FxObservation[]> {
    if (!isCalendarDate(start) || !isCalendarDate(end)) {
      throw new Error(
        `Euro fixed-rate series needs YYYY-MM-DD bounds, got "${start}" and "${end}"`,
      );
    }
    if (legacyCodeOf(from, to) === null) return [];
    // Never past today: a rate is observed, not forecast (INV-FX-001), and the
    // callers' windows reach a week beyond it (`getRateForDate`).
    const today = todayYMD();
    const last = end < today ? end : today;
    const points: FxObservation[] = [];
    for (let date = start; date <= last; date = addDaysYMD(date, 1)) {
      if (isWeekend(date)) continue;
      const observation = this.observe(from, to, date);
      if (observation !== null) points.push(observation);
    }
    return points;
  }

  /**
   * The fixed rate as of today. The rate does not move, so it is as live as
   * any quote; answering here also keeps the chain from asking Yahoo's live
   * feed, which carries every code, for a pair it would answer wrongly or not
   * at all.
   */
  async fetchLive(from: string, to: string): Promise<FxObservation | null> {
    return this.observe(from, to, weekdayOnOrBefore(todayYMD()));
  }

  /** The euro-based observation of a pair on `date`, or `null` when this provider does not price the pair. */
  private observe(a: string, b: string, date: string): FxObservation | null {
    const legacy = legacyCodeOf(a, b);
    if (legacy === null) return null;
    return { from: EUR, to: legacy, date, rate: EURO_FIXED_RATES[legacy] };
  }
}

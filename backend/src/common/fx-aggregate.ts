import {
  FIAT_MONEY_DECIMALS,
  MONEY_SCALE,
  fromScaledUnits,
  moneyUnits,
  roundMoney,
  toScaledUnits,
} from "./round.util";
import { FxConversion, decimalOf } from "./fx-conversion";

/**
 * The fewest places a component is held at: the fiat precision plus eight
 * guard digits, so a subtotal is rounded once, when it is read, at whatever
 * places it is read at (four for a posted-precision reading, a currency's own
 * for a report figure), never component by component (issue #2360). Rounding
 * each converted component to four places first made "convert each row, then
 * sum" and "sum the rows, then convert" disagree: two 100.01 EUR receipts at
 * 1.2474 USD are 124.752474 USD each, which rounded to 124.7525 and summed to
 * 249.5050, while their 200.02 EUR sum converts to 249.504948 and reads
 * 249.5049.
 *
 * Twelve places is also about where a converted double's own noise sits (a
 * product `amount * rate` near ten thousand carries an error near 10^-12), so
 * the noise does not reach a mean or a share either. A reading at a coin's
 * eight places keeps four guard digits.
 */
const GUARDED_DECIMALS = FIAT_MONEY_DECIMALS + 8;

/**
 * The significant digits a double holds any decimal at (`DBL_DIG`): a decimal
 * of at most fifteen digits converts to a double and back unchanged, and a
 * converted double's own noise sits in the sixteenth and seventeenth.
 */
const DOUBLE_DECIMAL_DIGITS = 15;

/**
 * The places the accumulator counts in: room for a component's fifteen
 * significant digits down to 10^-8, the column scale (`MONEY_SCALE`), with
 * the twelve guard places below it. Anything finer is not money.
 */
const ACCUMULATION_DECIMALS = MONEY_SCALE + 12;

/** An unrounded subtotal carried across JSON as a signed integer at `scale`. */
export interface SerializedFxSubtotal {
  units: string;
  scale: number;
  exactComponents: boolean;
}

/**
 * Half a unit at `MONEY_SCALE`, the column scale, in accumulation units: a
 * subtotal smaller than this is finer than the smallest amount the ledger can
 * hold, so it is the residue of a float conversion, not money, and its sign is
 * zero (`sign`).
 */
const SIGN_THRESHOLD_UNITS =
  10n ** BigInt(ACCUMULATION_DECIMALS - MONEY_SCALE) / 2n;

/**
 * How far below a subtotal's components their float residue reaches, as a
 * shift. Each converted component is a double carrying three roundings of at
 * most u = 2^-53 of its size each (the amount read from its decimal, the
 * product `amount * rate`, the shortest decimal string it is scaled from), so
 * the residue a sum of them can carry is under 3u, and so under 2^-51, of
 * their summed magnitude. 16,768.69 at 9731.4245182213 (about 163 million),
 * refunded as 4,012.32 and 12,756.37 at the same rate, nets to -0.00000002 in
 * doubles: residue, not money, though over half a unit at `MONEY_SCALE`. The
 * bound only reaches a ten-thousandth once the components pass about 10^12,
 * where a double's own spacing is already wider than one.
 */
const FLOAT_RESIDUE_SHIFT = 51n;

/**
 * `places` checked as the places a subtotal can be read at: a whole number
 * from 0 to `MONEY_SCALE`, the most any currency's money can have. A caller
 * passing anything else has the currency's places wrong, and a reading at them
 * would be silently coarse or throw deep inside `BigInt`.
 */
function readablePlaces(places: number): number {
  if (!Number.isInteger(places) || places < 0 || places > MONEY_SCALE) {
    throw new RangeError(
      `FxAggregate: cannot read a subtotal at ${places} places`,
    );
  }
  return places;
}

/**
 * How finely a double must hold a reading, in units at its places, for
 * `unitsAt` to read it through `knownSubtotalAt`: a hundredth of a unit, the
 * bound `roundToDecimals` switches to its exact string path at.
 */
const UNIT_READ_LIMIT = 0.01;

/** One `10^-places` unit, in accumulation units. */
function unitAt(places: number): bigint {
  return 10n ** BigInt(ACCUMULATION_DECIMALS - readablePlaces(places));
}

/**
 * `amount` as a whole count of `10^-ACCUMULATION_DECIMALS` units, shifted by
 * its decimal digits (`toScaledUnits`), never multiplied in floats (Discussion
 * #2343): for a large amount the float product is not the integer it denotes
 * (`300000000000.03 * 10000` is `3000000000000300.5`), and `Math.round` then
 * carried `+x` up and `-x` toward zero, so adding an amount and its negation
 * left `0.0001`.
 *
 * It is held at its fifteen significant digits, the most a double holds a
 * decimal at, and never at fewer places than the twelve guarded ones
 * (`GUARDED_DECIMALS`), so a component under 1,000 whose exact value has at
 * most fifteen significant digits is held exactly; from 1,000 up, twelve
 * places keep the double's own digits, its noise included, as before.
 * Twelve places alone rounded a small
 * component's own digits away: 7.681 EUR at 1.2475589116 is 9.5824999999996
 * USD, which twelve places read as 9.5825, so two such receipts on two dates
 * summed to 19.165 and read 19.17 where their sum, 19.1649999999992, reads
 * 19.16 (issue #2414).
 */
function toAccumulationUnits(amount: number): bigint {
  if (amount === 0) return 0n;
  const magnitude = Math.floor(Math.log10(Math.abs(amount)));
  const places = Math.min(
    ACCUMULATION_DECIMALS,
    Math.max(GUARDED_DECIMALS, DOUBLE_DECIMAL_DIGITS - 1 - magnitude),
  );
  return (
    toScaledUnits(amount, places) *
    10n ** BigInt(ACCUMULATION_DECIMALS - places)
  );
}

/**
 * The subtotal `units` denotes, rounded to `places` by `roundMoney` itself
 * (Discussion #2136): half away from zero, so `-0.00005` reads `-0.0001` at
 * four places where a bare `Math.round` carried it toward zero, and with its
 * one-ULP nudge, so a float artefact just under a midpoint
 * (`41919.852249999996`) reads up as `roundMoney` answers it. Rounding the
 * units in integers alone read it down.
 */
function readSubtotal(
  units: bigint,
  places: number,
  floatComponents: boolean,
): number {
  if (!floatComponents) {
    // Every component was an exact decimal (a posted amount, or an
    // `FxConversion`): the sum is exact, so it is rounded in integers. The
    // double and its nudge would read 7,593,556.1149999972 (an amount over a
    // row's own rate) up, as if it were a float artefact of .115.
    const unit = unitAt(places);
    const magnitude = units < 0n ? -units : units;
    const quotient = magnitude / unit;
    const rounded =
      (magnitude - quotient * unit) * 2n >= unit ? quotient + 1n : quotient;
    return fromScaledUnits(units < 0n ? -rounded : rounded, places);
  }
  return roundMoney(
    fromScaledUnits(units, ACCUMULATION_DECIMALS),
    readablePlaces(places),
  );
}

/**
 * Accumulate amounts that each need converting into one reporting currency,
 * keeping "could not convert" distinguishable from "converted to zero".
 *
 * Why this is a class rather than a `reduce`: the defect it replaces was a
 * single `?? amount` at the end of a conversion helper (audit P5-009). Each
 * call site read `total += convert(...)` and looked correct; the lie was one
 * level down, where a missing rate became a rate of 1. Handing the sites an
 * accumulator that *cannot* silently absorb a missing rate removes the place
 * that mistake can live.
 *
 * Read `docs/specs/fx-conversion-completeness.md` for the invariants and the
 * numerical examples, and `docs/financial-calculation-contract.md` section 1 for
 * the total/subtotal rule this implements.
 */
export class FxAggregate {
  /**
   * Accumulated in integer `10^-ACCUMULATION_DECIMALS` units and rounded only
   * when read (`knownSubtotal`, `knownSubtotalAt`), per the
   * Financial Math rule in CLAUDE.md: `subtotal += converted` in floats
   * accumulates drift, and this class is the one accumulator every total folds
   * through, which is exactly where that drift would multiply. A `BigInt`, as
   * in `sumMoney` (`docs/specs/money-precision.md` decision 4): integer units
   * in a double stop being exact past 2^53.
   */
  private subtotalUnits = 0n;
  /**
   * The components' summed magnitudes in the same units, which bound the float
   * residue their sum can carry (`sign`).
   */
  private magnitudeUnits = 0n;
  /**
   * The sum of the non-finite components (`NaN`, `Infinity`), which have no
   * digits to count in `subtotalUnits`. Zero until one is added, so it
   * changes nothing; once one is, the subtotal reads `NaN` or `Infinity` as it
   * always has. This class does not decide what a non-finite amount means.
   */
  private nonFiniteSum = 0;
  private readonly missing = new Set<string>();
  /**
   * Components left out for a reason that is not a missing rate -- an amount the
   * server could not work out at all, which has no pair to name.
   *
   * Kept apart from `missing` because naming a currency for it would report a
   * rate gap that may not exist: a scheduled occurrence whose own settlement rate
   * is unknown is unknown in *every* currency, and saying "no rate for CAD->USD"
   * sends the reader to fix the wrong thing. `frontend/src/lib/currency-total.ts`
   * splits the same two causes as `missingCurrencies` and `excludedCount`.
   */
  private unknownComponents = 0;
  /**
   * Whether a component arrived as a computed double (more places than any
   * stored amount, `MONEY_SCALE`): its last digits may be float noise, so the
   * subtotal is read with `roundMoney`'s nudge. Without one the sum is exact
   * and is rounded in integers (`readSubtotal`).
   */
  private floatComponents = false;

  /**
   * Add one component. `converted` is what the conversion returned: `null`
   * means no rate was available for `from -> to`, which makes the total
   * unknowable rather than smaller.
   */
  add(converted: number | FxConversion | null, from: string, to: string): void {
    if (converted === null) {
      this.missing.add(`${from}->${to}`);
      return;
    }
    this.addConverted(converted);
  }

  /**
   * Add a value that needed no conversion (already in the reporting
   * currency), or a conversion held as its amount and rate, which is folded
   * exactly (`FxConversion.unitsAt`): its product never passes through a
   * double, and its quotient is rounded once at the accumulator's places.
   */
  addConverted(amount: number | FxConversion): void {
    if (amount instanceof FxConversion) {
      if (!amount.isFinite) {
        this.nonFiniteSum += amount.value;
        return;
      }
      const { units, computed } = amount.componentAt(ACCUMULATION_DECIMALS);
      if (computed) this.floatComponents = true;
      this.addUnits(units);
      return;
    }
    if (!Number.isFinite(amount)) {
      this.nonFiniteSum += amount;
      return;
    }
    if (decimalOf(amount).scale > MONEY_SCALE) this.floatComponents = true;
    this.addUnits(toAccumulationUnits(amount));
  }

  private addUnits(units: bigint): void {
    this.subtotalUnits += units;
    this.magnitudeUnits += units < 0n ? -units : units;
  }

  /**
   * Record a component whose value is unknown for a reason other than a missing
   * rate, so the total is withheld without blaming a currency pair.
   */
  addUnknown(): void {
    this.unknownComponents += 1;
  }

  /** Fold in another aggregate, carrying its gaps with its subtotal. */
  merge(other: FxAggregate): void {
    this.subtotalUnits += other.subtotalUnits;
    this.magnitudeUnits += other.magnitudeUnits;
    this.nonFiniteSum += other.nonFiniteSum;
    for (const pair of other.missing) this.missing.add(pair);
    this.unknownComponents += other.unknownComponents;
    this.floatComponents ||= other.floatComponents;
  }

  /**
   * Fold in another aggregate with its subtotal negated, carrying its gaps as
   * `merge` does: an expense category's net, read as what it cost, folds into
   * a total exactly. Adding its rounded reading instead rounds the part before
   * the whole, so the total moves with the grouping
   * (`docs/specs/report-rounding-and-aggregation.md` rule 2).
   */
  mergeNegated(other: FxAggregate): void {
    this.subtotalUnits -= other.subtotalUnits;
    this.magnitudeUnits += other.magnitudeUnits;
    this.nonFiniteSum -= other.nonFiniteSum;
    for (const pair of other.missing) this.missing.add(pair);
    this.unknownComponents += other.unknownComponents;
    this.floatComponents ||= other.floatComponents;
  }

  /** An aggregate of one figure already worked out, to fold with others. */
  static of(value: number | FxConversion): FxAggregate {
    const aggregate = new FxAggregate();
    aggregate.addConverted(value);
    return aggregate;
  }

  /**
   * `parts` folded into one new aggregate, carrying every part's gaps: a total
   * over parts that are aggregates themselves.
   */
  static sum(parts: Iterable<FxAggregate>): FxAggregate {
    const sum = new FxAggregate();
    for (const part of parts) sum.merge(part);
    return sum;
  }

  /**
   * `minuend` less `subtrahend` as a new aggregate carrying both's gaps: a net
   * (income less expenses, a period's savings) worked out before either side
   * is rounded, so it is the single rounding of its own value.
   */
  static difference(
    minuend: FxAggregate,
    subtrahend: FxAggregate,
  ): FxAggregate {
    const difference = new FxAggregate();
    difference.merge(minuend);
    difference.mergeNegated(subtrahend);
    return difference;
  }

  /**
   * The sign of the known subtotal before it is rounded to money precision:
   * `1`, `-1`, or `0` for a subtotal that is float residue rather than money
   * -- under half a unit at `MONEY_SCALE` (finer than any amount the ledger
   * holds), or within the residue its components' size can carry
   * (`FLOAT_RESIDUE_SHIFT`). `NaN` once a `NaN` component was added. A
   * direction decision (is this category spending, is this net income) reads
   * this, never the rounded subtotal: a net of 0.00003 is money in, though it
   * reads `0` at four places
   * (`docs/specs/report-rounding-and-aggregation.md` rule 5).
   */
  get sign(): number {
    if (this.nonFiniteSum !== 0) return Math.sign(this.nonFiniteSum);
    const magnitude =
      this.subtotalUnits < 0n ? -this.subtotalUnits : this.subtotalUnits;
    if (
      magnitude < SIGN_THRESHOLD_UNITS ||
      magnitude <= this.magnitudeUnits >> FLOAT_RESIDUE_SHIFT
    ) {
      return 0;
    }
    return this.subtotalUnits > 0n ? 1 : -1;
  }

  /**
   * The known subtotals of `parts` in `10^-places` units, apportioned so they
   * sum to `target`: each part is its unrounded subtotal rounded down, and the
   * units that leaves short go one each to the parts with the largest
   * remainders (a tie to the earlier part). `target` defaults to the reading
   * of the parts merged at `places`, which is the parent's own reading when the
   * parent was built from the same components.
   *
   * For a presentation whose parts must add up to their parent, the Cash Flow
   * Sankey's closing identity: rounding each part on its own made two
   * 124.752474 children 124.7525 each under a 249.5049 parent. Each part stays
   * within one unit of its own subtotal (rule 6). `places` is the unit the
   * presentation closes in, the reporting currency's own (section 6): cents
   * for USD, whole yen for JPY. A non-finite part has no units to apportion,
   * so then every part reads on its own. A `target` the parts cannot reach
   * that way (more than one unit a part from their sum) is a caller's error
   * and throws, rather than leaving parts that do not add up.
   */
  static apportionUnits(
    parts: readonly FxAggregate[],
    places: number,
    target?: number,
  ): number[] {
    const unit = unitAt(places);
    if (parts.some((part) => part.nonFiniteSum !== 0)) {
      return parts.map((part) =>
        moneyUnits(part.knownSubtotalAt(places), places),
      );
    }
    const goal =
      target === undefined
        ? FxAggregate.sum(parts).unitsAt(places)
        : BigInt(target);
    const floors = parts.map((part) => {
      const units = part.subtotalUnits;
      const quotient = units / unit;
      return quotient * unit > units ? quotient - 1n : quotient;
    });
    const remainders = parts.map(
      (part, index) => part.subtotalUnits - floors[index] * unit,
    );
    // In integers throughout: past 2^53 units (a coin's eight places above
    // about 90 million) a `number` no longer holds the count exactly.
    const short = goal - floors.reduce((sum, f) => sum + f, 0n);
    const order = parts
      .map((_, index) => index)
      .sort((a, b) =>
        remainders[a] === remainders[b]
          ? a - b
          : remainders[b] > remainders[a]
            ? 1
            : -1,
      );
    if (short < 0n || short > BigInt(parts.length)) {
      throw new RangeError(
        `apportionUnits: ${goal} is not within a unit a part of the parts' sum`,
      );
    }
    const bonus = new Set(order.slice(0, Number(short)));
    return floors.map((f, index) => Number(f) + (bonus.has(index) ? 1 : 0));
  }

  /**
   * The complete total, or `null` when any component could not be converted.
   *
   * Note that this is `0` -- not `null` -- for an aggregate nothing was ever
   * added to: an empty account holds zero, and reporting that as unknown tells
   * the user a settled question could not be worked out.
   *
   * Read at four places; a report figure reads `totalAt` its currency's places.
   */
  get total(): number | null {
    return this.totalAt(FIAT_MONEY_DECIMALS);
  }

  /**
   * `total` rounded once at `places`: the complete total as a report figure,
   * at the reporting currency's own places
   * (`docs/specs/report-rounding-and-aggregation.md` section 6), or `null`.
   */
  totalAt(places: number): number | null {
    return this.isComplete ? this.knownSubtotalAt(places) : null;
  }

  /**
   * The sum of the components that did convert, rounded to four places once,
   * after they were summed. Safe to display beside the missing pairs, never
   * under a field whose name says "total". A report figure reads
   * `knownSubtotalAt` its currency's places instead: a four-place reading
   * rounded again at two on the screen is two roundings in series (2.50498
   * reads 2.5050 here and 2.51 there).
   */
  get knownSubtotal(): number {
    return this.knownSubtotalAt(FIAT_MONEY_DECIMALS);
  }

  /**
   * The known subtotal rounded once at `places`, from its accumulated value:
   * how a report figure leaves the server, at the reporting currency's own
   * places (2 for USD, 0 for JPY, a coin's up to eight), so the screen's
   * rounding of it changes nothing and the CSV, the PDF and the assistant read
   * the same figure (`docs/specs/report-rounding-and-aggregation.md` section
   * 6). A figure that is not an aggregate reads through `reportFigure`
   * (`report-figure.ts`), the same rounding.
   */
  knownSubtotalAt(places: number): number {
    return (
      readSubtotal(this.subtotalUnits, places, this.floatComponents) +
      this.nonFiniteSum
    );
  }

  /**
   * `knownSubtotalAt(places)` as an exact count of `10^-places` units, for a
   * caller that apportions or closes in integers. Where a double holds the
   * reading to well under a unit it is that reading, so it agrees with
   * `knownSubtotalAt` (`roundMoney`'s nudge included); past that (a coin's
   * eight places above about a hundred thousand) the double no longer can,
   * and it is the accumulated sum rounded half away from zero in integers, as
   * `roundToDecimals` switches to its exact path at the same bound. A finite
   * subtotal only: a non-finite one has no units.
   */
  unitsAt(places: number): bigint {
    const unit = unitAt(places);
    const magnitude =
      this.subtotalUnits < 0n ? -this.subtotalUnits : this.subtotalUnits;
    if (Number(magnitude / unit) * Number.EPSILON < UNIT_READ_LIMIT) {
      return BigInt(moneyUnits(this.knownSubtotalAt(places), places));
    }
    const quotient = magnitude / unit;
    const rounded =
      (magnitude - quotient * unit) * 2n >= unit ? quotient + 1n : quotient;
    return this.subtotalUnits < 0n ? -rounded : rounded;
  }

  /**
   * The known subtotal before it is rounded to money precision: the double
   * nearest its accumulated sum. For a figure that is not a sum -- a mean, a
   * share of a total -- which is divided first and rounded once after
   * (`docs/specs/report-rounding-and-aggregation.md` rule 8). A sum folds the
   * aggregate itself (`merge`), never this number: past about nine thousand a
   * double holds fewer places than the accumulator.
   */
  get unroundedSubtotal(): number {
    return (
      fromScaledUnits(this.subtotalUnits, ACCUMULATION_DECIMALS) +
      this.nonFiniteSum
    );
  }

  /** Preserve the units when another surface still needs to add this figure. */
  get serializedSubtotal(): SerializedFxSubtotal | null {
    return this.nonFiniteSum === 0
      ? {
          units: this.subtotalUnits.toString(),
          scale: ACCUMULATION_DECIMALS,
          exactComponents: !this.floatComponents,
        }
      : null;
  }

  /** `"USD->EUR"` for each unresolvable pair; empty when the total is complete. */
  get missingPairs(): string[] {
    return [...this.missing].sort();
  }

  /**
   * True when nothing was left out, by either cause. Checking `missingPairs`
   * alone would report a total containing an unpriceable component as complete.
   */
  get isComplete(): boolean {
    return this.missing.size === 0 && this.unknownComponents === 0;
  }

  /** How many components were left out for a reason with no pair to name. */
  get unknownCount(): number {
    return this.unknownComponents;
  }
}

/**
 * A worked-out figure that leaves the server unrounded, so a page that sums it
 * reads the sum once (INV-REPORT-005): held at its fifteen significant digits,
 * as `FxAggregate` holds a component, so a replay's float noise
 * (2025.0000000000002) is dropped and a figure's own digits
 * (9.5824999999996) are kept. Never money precision: that is a rounding.
 */
export function unroundedFigure(value: number): number {
  return FxAggregate.of(value).unroundedSubtotal;
}

/**
 * `part`'s share of `whole` in percent, divided from the two unrounded
 * aggregates before either is rounded; 0 unless the whole is positive. A share
 * is not additive, so it is never a reading over a reading: two equal parts of
 * 1.2474 read 1.25 each over 2.49, which is 50.2%, where each is half
 * (`docs/specs/report-rounding-and-aggregation.md` rule 8). The one share every
 * report divides: the custom report's rows, Income by Source's sources,
 * Weekend vs Weekday's sides.
 */
export function shareOf(part: FxAggregate, whole: FxAggregate): number {
  return whole.sign > 0
    ? (part.unroundedSubtotal / whole.unroundedSubtotal) * 100
    : 0;
}

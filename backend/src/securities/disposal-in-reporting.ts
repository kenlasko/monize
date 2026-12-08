import { FxAggregate, unroundedFigure } from "../common/fx-aggregate";
import { ReplayStep } from "./position-basis-replay";

/** What one SELL or RETURN_OF_CAPITAL realized, as the replay states it. */
export type ReplayedDisposal = NonNullable<ReplayStep["disposal"]>;

/**
 * One disposal's figures in the reporting currency, from the account-currency
 * replay's `disposal` and the reporting-currency replay's `reported` for the
 * same row: the proceeds at the sale's own rate or date, the basis at each
 * acquisition's (issue #2106). The gain is the exact difference of the two,
 * and none of the three is rounded: a page sums them and reads the sum once
 * (INV-REPORT-005).
 *
 * A figure is null when the account-currency gain is unknown, or when a rate
 * the reporting replay needs is missing. The one rule Realized Gains lists and
 * the capital-gains fold sums by period, so the two state a sale's gain in the
 * reporting currency alike (issue #2130).
 */
export function disposalInReporting(
  disposal: ReplayedDisposal,
  reported: ReplayedDisposal | undefined,
): {
  proceeds: number | null;
  costBasis: number | null;
  realizedGain: number | null;
} {
  const known =
    disposal.gap === null &&
    disposal.proceeds !== null &&
    reported !== undefined &&
    reported.gap === null &&
    reported.proceeds !== null;
  // Unrounded, each the exact value of its parts: a page sums a security's
  // sales and reads the sum once (INV-REPORT-005).
  const proceeds =
    reported?.proceeds != null ? unroundedFigure(reported.proceeds) : null;
  const costBasis =
    known && reported ? unroundedFigure(reported.basisRelieved) : null;
  const realizedGain =
    known && proceeds !== null && costBasis !== null
      ? FxAggregate.difference(aggregateOf(proceeds), aggregateOf(costBasis))
          .unroundedSubtotal
      : null;
  return { proceeds, costBasis, realizedGain };
}

function aggregateOf(value: number): FxAggregate {
  const aggregate = new FxAggregate();
  aggregate.addConverted(value);
  return aggregate;
}

import type { FxAggregate } from "../common/fx-aggregate";

/**
 * The currencies of an aggregate's unresolvable pairs, sorted and unique: what
 * a plan figure names when it is withheld for a missing rate (RA-6).
 */
export function missingCurrenciesOf(aggregate: FxAggregate): string[] {
  return [
    ...new Set(aggregate.missingPairs.map((pair) => pair.split("->")[0])),
  ].sort();
}

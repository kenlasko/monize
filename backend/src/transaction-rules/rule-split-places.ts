import { EntityManager } from "typeorm";
import { loadCurrencyPlacesForRead } from "../common/currency-places.util";
import { RuleAction } from "./rule-action.types";
import { parseSplitPartAmount } from "./rule-split-amount";

/** Whether a `split` of `rules` has a part whose amount is a percentage. */
export function rulesSplitByPercent(
  rules: readonly { readonly actions: readonly RuleAction[] }[],
): boolean {
  return rules.some((rule) =>
    rule.actions.some(
      (action) =>
        action.type === "split" &&
        action.parts.some(
          (part) => parseSplitPartAmount(part.amount)?.kind === "percent",
        ),
    ),
  );
}

/**
 * The `decimal_places` of the row currencies `codes`, for the planner
 * (`RulePlanContext.currencyPlaces`): a split's percentage part is rounded at
 * them. None is read when no rule splits by percentage. Read without a lock,
 * like the rest of the plan: the split write holds the places it stores at
 * (`loadCurrencyPlaces` in `writeSplit`) and refuses a part they no longer
 * carry.
 */
export async function loadRuleSplitPlaces(
  m: EntityManager,
  rules: readonly { readonly actions: readonly RuleAction[] }[],
  codes: readonly (string | null | undefined)[],
): Promise<ReadonlyMap<string, number>> {
  if (!rulesSplitByPercent(rules)) return new Map();
  return loadCurrencyPlacesForRead(m, codes);
}

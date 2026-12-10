import { EntityManager } from "typeorm";
import {
  loadCurrencyPlaces,
  loadCurrencyPlacesForRead,
} from "../common/currency-places.util";
import { RuleAction } from "./rule-action.types";

/** Whether `rules` hold a `split`, whose parts are planned at the row currency's places. */
export function rulesSplit(
  rules: readonly { readonly actions: readonly RuleAction[] }[],
): boolean {
  return rules.some((rule) =>
    rule.actions.some((action) => action.type === "split"),
  );
}

/**
 * The `decimal_places` of the row currencies `codes`, for the planner
 * (`RulePlanContext.currencyPlaces`): a split's percentage part is rounded at
 * them, and a part with more decimals than their money precision is refused
 * (`split_amount_precision`). Undefined, and nothing read, when no rule
 * splits.
 *
 * A plan a write acts on (`lock: true`: the apply to new rows, the run's
 * commit) reads them `FOR KEY SHARE` (`loadCurrencyPlaces`), as every writer
 * of an account-currency amount does before its precision refusal
 * (INV-MONEY-001, `docs/concurrency-and-idempotency.md`): a lowering of the
 * places then cannot commit between the plan and the split write, so the
 * write never refuses a part the plan accepted. The caller hands them to the
 * write with `seedPlacesCache`. A preview reads them without a lock
 * (`loadCurrencyPlacesForRead`).
 */
export async function loadRuleSplitPlaces(
  m: EntityManager,
  rules: readonly { readonly actions: readonly RuleAction[] }[],
  codes: readonly (string | null | undefined)[],
  options: { readonly lock: boolean },
): Promise<ReadonlyMap<string, number> | undefined> {
  if (!rulesSplit(rules)) return undefined;
  return options.lock
    ? loadCurrencyPlaces(m, codes)
    : loadCurrencyPlacesForRead(m, codes);
}

/**
 * Give a write's places cache (`CurrencyPlacesCache`) the places a plan read
 * under the lock, filed under every code the plan asked for (a code with no
 * row holds the same map without it, as the write's own read would), so the
 * split write checks its lines against the places the plan was made from,
 * without reading them again. Only places read with `lock: true` may be
 * given: the write must hold the row it checks against.
 */
export function seedPlacesCache(
  cache: Map<string, ReadonlyMap<string, number>>,
  lockedPlaces: ReadonlyMap<string, number> | undefined,
  codes: readonly (string | null | undefined)[],
): void {
  if (lockedPlaces === undefined) return;
  for (const code of codes) {
    if (code) cache.set(code.toUpperCase(), lockedPlaces);
  }
}

import { EntityManager, In } from "typeorm";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { RetirementPlan } from "./entities/retirement-plan.entity";
import { RetirementPlanAccount } from "./entities/retirement-plan-account.entity";
import {
  accountNotFound,
  accountOverlapInRequest,
  accountOverlapOtherPlan,
  accountRangeInverted,
} from "./retirement-plan-errors";

/**
 * A plan's accounts (docs/specs/retirement-accounts.md decision 1 and section
 * 6.2): naming either half of an investment pair names the pair, and one
 * account's date ranges never overlap across every plan of the owner (RA-2).
 */

/** One account in a plan over `validFrom` through `validTo`; null is open. */
export interface PlanAccountRange {
  accountId: string;
  validFrom: string | null;
  validTo: string | null;
}

/** The two halves of an investment pair, joined by `linked_account_id`. */
const PAIR_SUB_TYPES: ReadonlySet<AccountSubType | null> = new Set([
  AccountSubType.INVESTMENT_BROKERAGE,
  AccountSubType.INVESTMENT_CASH,
]);

/**
 * True when two ranges share a day. Both ends are inclusive and a null end is
 * open, so `[a, b]` and `[c, d]` overlap unless one ends before the other
 * starts. Dates are `YYYY-MM-DD`, which compare as text.
 */
export function rangesOverlap(
  a: Pick<PlanAccountRange, "validFrom" | "validTo">,
  b: Pick<PlanAccountRange, "validFrom" | "validTo">,
): boolean {
  const aEndsBeforeB =
    a.validTo !== null && b.validFrom !== null && a.validTo < b.validFrom;
  const bEndsBeforeA =
    b.validTo !== null && a.validFrom !== null && b.validTo < a.validFrom;
  return !aEndsBeforeB && !bEndsBeforeA;
}

/** The first range whose account already has an overlapping range in `rows`. */
export function findOverlapWithin(
  rows: readonly PlanAccountRange[],
): PlanAccountRange | null {
  for (const [i, row] of rows.entries()) {
    for (const other of rows.slice(0, i)) {
      if (other.accountId === row.accountId && rangesOverlap(row, other)) {
        return row;
      }
    }
  }
  return null;
}

/**
 * Every named range, each followed by the same range on its pair partner when
 * it has one, with exact repeats dropped (a request that names both halves
 * with the same dates stores the pair once).
 */
export function expandPairs(
  rows: readonly PlanAccountRange[],
  partnerOf: ReadonlyMap<string, string>,
): PlanAccountRange[] {
  const seen = new Set<string>();
  const expanded: PlanAccountRange[] = [];
  const add = (row: PlanAccountRange) => {
    const key = `${row.accountId}|${row.validFrom ?? ""}|${row.validTo ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    expanded.push(row);
  };
  for (const row of rows) {
    add(row);
    const partner = partnerOf.get(row.accountId);
    if (partner) add({ ...row, accountId: partner });
  }
  return expanded;
}

/** What `resolvePlanAccounts` read: the rows to store and the accounts' names. */
export interface ResolvedPlanAccounts {
  rows: PlanAccountRange[];
  names: ReadonlyMap<string, string>;
}

/**
 * The rows a plan write stores for `requested`: each account the caller's
 * (refused as not found otherwise, so another user's id reads as missing),
 * each range in order, each pair half joined by its partner, and no account
 * twice over overlapping dates. Reads only.
 *
 * The pair is the brokerage and cash accounts joined by `linked_account_id`,
 * as `resolveInvestmentScopeAccountIds` (`securities/investment-scope.util.ts`)
 * widens a scope. That helper answers a flat id set; a plan needs each named
 * row's own partner, to store it with the same dates, so the link is read off
 * the named rows here, limited to the two pair sub-types.
 */
export async function resolvePlanAccounts(
  m: EntityManager,
  userId: string,
  requested: readonly PlanAccountRange[],
): Promise<ResolvedPlanAccounts> {
  for (const row of requested) {
    if (
      row.validFrom !== null &&
      row.validTo !== null &&
      row.validFrom > row.validTo
    ) {
      throw accountRangeInverted(row.validFrom, row.validTo);
    }
  }
  const named = await loadOwnAccounts(m, userId, [
    ...new Set(requested.map((row) => row.accountId)),
  ]);
  const partnerOf = new Map<string, string>();
  for (const account of named.values()) {
    if (PAIR_SUB_TYPES.has(account.accountSubType) && account.linkedAccountId) {
      partnerOf.set(account.id, account.linkedAccountId);
    }
  }
  const partners = await loadOwnAccounts(
    m,
    userId,
    [...new Set(partnerOf.values())].filter((id) => !named.has(id)),
  );
  const names = new Map<string, string>();
  for (const account of [...named.values(), ...partners.values()]) {
    names.set(account.id, account.name);
  }
  const rows = expandPairs(requested, partnerOf);
  const overlap = findOverlapWithin(rows);
  if (overlap) {
    throw accountOverlapInRequest(names.get(overlap.accountId) ?? "");
  }
  return { rows, names };
}

/**
 * RA-2 across plans: none of `rows` may overlap a stored range of the same
 * account in another of the owner's plans. `planId` is the plan being
 * written, whose own stored rows the write replaces; null for a new plan.
 *
 * A read, so it holds only under the owner's retirement-plan lock
 * (`lockRetirementPlans`), which every writer of these rows takes first.
 */
export async function assertNoOverlapWithOtherPlans(
  m: EntityManager,
  userId: string,
  planId: string | null,
  resolved: ResolvedPlanAccounts,
): Promise<void> {
  const accountIds = [...new Set(resolved.rows.map((row) => row.accountId))];
  if (accountIds.length === 0) return;
  const stored = await m.getRepository(RetirementPlanAccount).find({
    where: { userId, accountId: In(accountIds) },
  });
  for (const row of resolved.rows) {
    const clash = stored.find(
      (other) =>
        other.planId !== planId &&
        other.accountId === row.accountId &&
        rangesOverlap(row, other),
    );
    if (!clash) continue;
    const plan = await m.getRepository(RetirementPlan).findOne({
      where: { id: clash.planId, userId },
      select: { id: true, name: true },
    });
    throw accountOverlapOtherPlan(
      resolved.names.get(row.accountId) ?? "",
      plan?.name ?? "",
    );
  }
}

type OwnAccount = Pick<
  Account,
  "id" | "name" | "accountSubType" | "linkedAccountId"
>;

async function loadOwnAccounts(
  m: EntityManager,
  userId: string,
  ids: string[],
): Promise<Map<string, OwnAccount>> {
  if (ids.length === 0) return new Map();
  const found: OwnAccount[] = await m.getRepository(Account).find({
    where: { id: In(ids), userId },
    select: {
      id: true,
      name: true,
      accountSubType: true,
      linkedAccountId: true,
    },
  });
  const byId = new Map(found.map((account) => [account.id, account]));
  for (const id of ids) {
    if (!byId.has(id)) throw accountNotFound(id);
  }
  return byId;
}

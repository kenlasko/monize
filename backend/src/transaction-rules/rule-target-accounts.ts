import { EntityManager, In } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { lockAccountsForBalanceWrite } from "../common/db/locks";
import {
  RuleAction,
  SETTLE_LOAN_INSTALLMENT,
  isStructuralAction,
} from "./rule-action.types";
import type { RuleEffects } from "./rule-effects";
import { RuleTargetAccounts } from "./rule-structure";

/** Every account id a structural action of `actions` names, each once. */
export function structuralTargetIds(
  rules: readonly { readonly actions: readonly RuleAction[] }[],
): string[] {
  const ids = new Set<string>();
  for (const rule of rules) {
    for (const action of rule.actions) {
      if (!isStructuralAction(action)) continue;
      if (action.type === "convert_to_transfer") {
        for (const id of [action.toAccountId, action.fromAccountId]) {
          if (id !== undefined) ids.add(id);
        }
      } else if (action.type === SETTLE_LOAN_INSTALLMENT) {
        ids.add(action.loanAccountId);
      } else {
        for (const part of action.parts) {
          if (part.transferAccountId !== undefined) {
            ids.add(part.transferAccountId);
          }
        }
      }
    }
  }
  return [...ids];
}

/**
 * The owner's open accounts that a structural action of `rules` targets, by id
 * with their currency, type and interest booking mode, for the planner
 * (`RulePlanContext.accounts`): a `settle_loan_installment` naming an account
 * that is not a loan, or a loan whose interest is booked separately, is
 * refused without reading the loan's facts. One query scoped by `userId`,
 * none when no rule has a structural action. A closed account, or one that is
 * not the owner's, is absent, so the planner refuses it as
 * `transfer_account_unavailable`.
 */
export async function loadRuleTargetAccounts(
  m: EntityManager,
  userId: string,
  rules: readonly { readonly actions: readonly RuleAction[] }[],
): Promise<RuleTargetAccounts> {
  const wanted = structuralTargetIds(rules);
  if (wanted.length === 0) return new Map();
  const rows = await m.getRepository(Account).find({
    select: {
      id: true,
      currencyCode: true,
      accountType: true,
      interestBookingMode: true,
    },
    where: { id: In(wanted), userId, isClosed: false },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      {
        currencyCode: row.currencyCode,
        accountType: row.accountType,
        interestBookingMode: row.interestBookingMode,
      },
    ]),
  );
}

/**
 * Row-lock the accounts a plan's structural write will move, with the
 * balance-write lock that write takes anyway (`lockAccountsForBalanceWrite`,
 * ascending, the owner's rows only), and return those that are no longer the
 * owner's open accounts. `loadRuleTargetAccounts` reads without a lock, so an
 * account closed (or deleted) after it is seen only here: a close holds the
 * account's row lock until it commits, and the read below, a fresh statement
 * after the lock, sees what it committed.
 */
export async function lockRuleTargetsFindUnavailable(
  m: EntityManager,
  userId: string,
  accountIds: readonly string[],
): Promise<string[]> {
  const wanted = [...new Set(accountIds)];
  if (wanted.length === 0) return [];
  await lockAccountsForBalanceWrite(m, wanted, userId);
  const open = await m.getRepository(Account).find({
    select: { id: true },
    where: { id: In(wanted), userId, isClosed: false },
  });
  const openIds = new Set(open.map((row) => row.id));
  return wanted.filter((id) => !openIds.has(id));
}

/**
 * Plans the rows of one create or import on target accounts that are still
 * open under the lock their structural write takes (INV-RULE-001).
 * `loadRuleTargetAccounts` reads them without a lock, so an account closed
 * after it (a close commits while the create waits on that account's row
 * lock) made the counterpart's balance write refuse and rolled the whole
 * create back. Instead, the first time a row's plan has a structure, every
 * target the rules name that the map still offers is row-locked in ONE
 * ascending statement (`lockRuleTargetsFindUnavailable`), before that row's
 * first rule write, and read again; one closed or gone is dropped and the row
 * is planned once more, so the planner skips the action as
 * `transfer_account_unavailable`, exactly as for an account closed before the
 * plan (spec section 2: a refused structural action never throws on a create
 * or import path). Every target left is then locked and open until the
 * commit, so the second plan is final and the rows after it need no lock of
 * their own. Locking every target at once, rather than the plan's, keeps a
 * re-plan that moves to another rule's target from taking a second account
 * out of id order.
 *
 * The locks come after the row's insert and the loan facts' locks, and before
 * the rules' payee creation, field patch, tags and the source account's
 * balance delta: the order the manual run takes its account locks in
 * (`TransactionRulesRunService.run`).
 */
export function openRuleTargetsPlanner(
  m: EntityManager,
  userId: string,
  loaded: RuleTargetAccounts,
): (
  plan: (accounts: RuleTargetAccounts) => Promise<RuleEffects>,
) => Promise<RuleEffects> {
  let accounts = loaded;
  let locked = false;
  return async (plan) => {
    const planned = await plan(accounts);
    if (locked || planned.changes.structure === undefined) return planned;
    locked = true;
    const unavailable = new Set(
      await lockRuleTargetsFindUnavailable(m, userId, [...accounts.keys()]),
    );
    if (unavailable.size === 0) return planned;
    accounts = new Map([...accounts].filter(([id]) => !unavailable.has(id)));
    return plan(accounts);
  };
}

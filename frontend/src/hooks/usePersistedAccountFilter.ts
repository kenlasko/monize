'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  useAccountPick,
  type AccountPick,
  type AccountPickOptions,
} from '@/hooks/useAccountPick';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import {
  choiceFromSettings,
  EVERY_ACCOUNT,
  isAccountRule,
  sameAccountChoice,
  settingsFromChoice,
  type AccountChoice,
  type AccountChoiceSettings,
} from '@/lib/account-choice';
import { NO_ACCOUNT_ID } from '@/lib/account-scope';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';

type AccountLike = { id: string };

const NO_SELECTION: string[] = [];
const NO_ACCOUNTS: Account[] = [];

/** A rule and whose it is: this browser may be another person's next. */
type StoredRule = AccountChoiceSettings & { ownerId?: string };

/** Ticked accounts are kept as the plain list they always were, a rule as settings. */
const toStored = (choice: AccountChoice, ownerId: string | undefined): string[] | StoredRule =>
  isAccountRule(choice) ? { ...settingsFromChoice(choice), ownerId } : choice.accountIds;

/** Another person's rule is none: unlike their accounts, nothing would prune it. */
const readStored = (stored: string[] | StoredRule, userId: string | undefined): AccountChoice => {
  const ownerId = Array.isArray(stored) ? undefined : stored?.ownerId;
  return ownerId !== undefined && userId !== undefined && ownerId !== userId
    ? EVERY_ACCOUNT
    : choiceFromSettings(stored);
};

/** Whether two lists hold the same rows; a report may build a new array of them on every render. */
const sameEntries = (a: readonly Account[], b: readonly Account[]): boolean =>
  a.length === b.length && a.every((account, i) => account === b[i]);

export interface PersistedAccountFilter extends AccountPick {
  /**
   * For a report that loads its accounts along with its data, so they only
   * exist further down the component: called there with them, in place of
   * `accounts`. Do both and the two lists would fight each other, so pick one.
   */
  pruneAgainst: (accounts: readonly Account[]) => void;
}

/**
 * Account filter for a report, persisted to localStorage so the report opens
 * on the same accounts the user last looked at instead of resetting to "All
 * Accounts" on every visit. The report reads `ids` and hands the whole object
 * to its `ReportAccountMultiSelect`.
 *
 * Ticked IDs are pruned against the report's account list once it loads, so an
 * account that has since been deleted (or is no longer offered by the report)
 * can't leave the report filtered on something that does not exist. A rule
 * (criteria, or a saved account filter) is worked out over that list instead,
 * and what it matched is kept, so the next visit asks for the right accounts
 * before the list has loaded. Pruning keys off the account IDs rather than the
 * array identity, because most reports rebuild their account list on every load.
 *
 * Both run during render (this project forbids setState inside effects);
 * setting state on the component currently rendering is React's sanctioned way
 * to derive state from changed inputs, and each is bounded to one extra render
 * per change.
 */
export function usePersistedAccountFilter(
  storageKey: string,
  accounts: readonly Account[] = NO_ACCOUNTS,
  options?: AccountPickOptions,
): PersistedAccountFilter {
  const userId = useAuthStore((s) => s.user?.id);
  const [stored, setStored] = useLocalStorage<string[] | StoredRule>(
    storageKey,
    NO_SELECTION,
  );
  const choice = useMemo(() => readStored(stored, userId), [stored, userId]);

  const setChoice = useCallback(
    (next: AccountChoice) => setStored(toStored(next, userId)),
    [setStored, userId],
  );

  const [supplied, setSupplied] = useState<readonly Account[]>(NO_ACCOUNTS);
  const [prunedAgainst, setPrunedAgainst] = useState<string | null>(null);

  const prune = (list: readonly AccountLike[]) => {
    if (list.length === 0) return;
    const listKey = list.map((a) => a.id).join(',');
    if (listKey === prunedAgainst) return;
    setPrunedAgainst(listKey);
    if (isAccountRule(choice)) return;
    const knownIds = new Set(list.map((a) => a.id));
    const kept = choice.accountIds.filter((id) => knownIds.has(id) || id === NO_ACCOUNT_ID);
    if (kept.length !== choice.accountIds.length) {
      setStored(kept);
    }
  };

  prune(accounts);

  const { current, ...pick } = useAccountPick({
    accounts: accounts.length > 0 ? accounts : supplied,
    choice,
    onChange: setChoice,
    ...options,
  });
  // Somebody acting for another person sees other accounts under their own setting.
  const own = useAuthStore((s) => s.actingAsUserId === null);
  if (own && !sameAccountChoice(current, choice)) setStored(toStored(current, userId));

  return {
    ...pick,
    pruneAgainst: (list) => {
      if (list.length > 0 && !sameEntries(list, supplied)) setSupplied(list);
      prune(list);
    },
  };
}

/**
 * Single-account variant for the reports that analyse one account at a time
 * (loan amortization, debt payoff, overpayment simulator).
 *
 * A stored account that is no longer in `accounts` -- deleted, or paid off and
 * closed -- reads back as no selection, leaving the caller's own fallback (the
 * first account, or none) to take over. That makes this a pure derivation: no
 * pruning write, so nothing to keep in step with the account list.
 */
export function usePersistedAccountId(
  storageKey: string,
  accounts: ReadonlyArray<AccountLike>,
): [string, (id: string) => void] {
  const [stored, setStored] = useLocalStorage<string>(storageKey, '');
  const persistedId = typeof stored === 'string' ? stored : '';
  const selectedId = accounts.some((a) => a.id === persistedId) ? persistedId : '';
  return [selectedId, setStored];
}

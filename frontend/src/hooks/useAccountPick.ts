'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  choiceFromSettings,
  currentAccountChoice,
  isAccountRule,
  offerAccounts,
  sameAccountContent,
  settingsFromChoice,
  type AccountChoice,
  type AccountChoiceSettings,
  type AccountPickMode,
  type OfferedAccount,
} from '@/lib/account-choice';
import type { Account } from '@/types/account';

/** Which accounts a place offers: read by its picker and by whatever works out a rule. */
export interface AccountPickOptions {
  /** `transactions` (the default) submits a pair's cash ledger, `portfolio` its holdings. */
  mode?: AccountPickMode;
  /**
   * A further restriction (accounts with an FX fee, non-investment accounts),
   * met when either half of a pair passes. A module-level function, so the
   * offer is not rebuilt on every render.
   */
  offer?: (account: Account) => boolean;
  /**
   * Accounts ticked while they were on offer and not on offer now are neither
   * asked for nor shown, and are kept for when they are offered again (the
   * investment accounts of Income vs Expenses, with realized gains off).
   */
  onlyOffered?: boolean;
}

/** An account choice with what its picker draws it from. `ReportAccountMultiSelect` takes it whole. */
export interface AccountPick {
  offered: readonly OfferedAccount[];
  choice: AccountChoice;
  /** The accounts to ask about; empty is every account. The same array while they do not change. */
  ids: string[];
  onChange: (choice: AccountChoice) => void;
  /**
   * The place keeps a plain list of accounts and cannot hold a rule: criteria
   * and saved filters only tick what matches at that moment.
   */
  fixed: boolean;
}

interface AccountPickInput extends AccountPickOptions {
  accounts: readonly Account[];
  /** Kept between renders by the caller: a new object cancels a change the picker has not sent yet. */
  choice: AccountChoice;
  onChange: (choice: AccountChoice) => void;
}

/**
 * An account choice worked out over the accounts a place offers. `current` is
 * the choice brought up to date with its saved filter and the accounts, for a
 * caller that keeps it.
 */
export function useAccountPick({
  accounts,
  choice,
  onChange,
  mode = 'transactions',
  offer,
  onlyOffered = false,
}: AccountPickInput): AccountPick & { current: AccountChoice } {
  const stripName = useMainAccountName();
  const { saved } = useSavedAccountFilters(choice.filterId !== undefined);
  const offered = useMemo(
    () => offerAccounts(accounts, mode, offer, stripName),
    [accounts, mode, offer, stripName],
  );
  const current = useMemo(
    () => currentAccountChoice(choice, offered, saved),
    [choice, offered, saved],
  );
  const shown = useMemo(() => {
    if (!onlyOffered || isAccountRule(choice) || offered.length === 0) return choice;
    const accountIds = choice.accountIds.filter((id) => offered.some((entry) => entry.id === id));
    return accountIds.length === choice.accountIds.length ? choice : { accountIds };
  }, [onlyOffered, choice, offered]);
  const asked = isAccountRule(choice) ? current.accountIds : shown.accountIds;
  // Callers fetch by these, and a rule worked out again over the same accounts
  // is a new array of the same ids.
  const key = asked.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => asked, [key]);
  return { offered, choice: shown, ids, onChange, fixed: false, current };
}

/**
 * The pick of a place where no choice means a scope the server works out: the
 * picker then ticks the accounts that was, rather than reading "All Accounts".
 */
export function useDefaultScopeShown(
  pick: AccountPick,
  scopeAccountIds: string[] | undefined,
): AccountPick {
  const { choice } = pick;
  const shown = useMemo<AccountChoice>(
    () =>
      isAccountRule(choice) || choice.accountIds.length > 0 || !scopeAccountIds
        ? choice
        : { accountIds: scopeAccountIds },
    [choice, scopeAccountIds],
  );
  return { ...pick, choice: shown };
}

/**
 * The account choice of a dashboard widget, kept flat among its settings. A
 * saved filter changed since the widget last kept a copy is copied again, so
 * the widget still has it once the filter is deleted.
 */
export function useWidgetAccountPick<T extends AccountChoiceSettings>(
  config: T,
  updateConfig: (patch: Partial<T>) => unknown,
  accounts: readonly Account[],
  options?: AccountPickOptions,
): AccountPick {
  const choice = useMemo(() => choiceFromSettings(config), [config]);
  const save = (next: AccountChoice) =>
    void updateConfig(settingsFromChoice(next) as Partial<T>);
  const { current, ...pick } = useAccountPick({ accounts, choice, onChange: save, ...options });

  const outOfDate =
    choice.filterId !== undefined &&
    pick.offered.length > 0 &&
    !sameAccountContent(choice, current, pick.offered);
  // One attempt for each content: a save the server refuses is not repeated.
  const copied = useRef('');
  const copy = JSON.stringify(settingsFromChoice(current));
  useEffect(() => {
    if (!outOfDate || copied.current === copy) return;
    copied.current = copy;
    save(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outOfDate, copy]);

  return pick;
}

/** The accounts of a setting that is a plain list of them, and stays one. */
export function useFixedAccountPick({
  accountIds,
  onChange,
  accounts,
  ...options
}: AccountPickOptions & {
  accounts: readonly Account[];
  accountIds: string[];
  onChange: (accountIds: string[]) => void;
}): AccountPick {
  const choice = useMemo<AccountChoice>(() => ({ accountIds }), [accountIds]);
  const { current: _current, ...pick } = useAccountPick({
    accounts,
    choice,
    onChange: (next) => onChange(next.accountIds),
    ...options,
  });
  return { ...pick, fixed: true };
}

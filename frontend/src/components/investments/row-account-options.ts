import type { Account } from '@/types/account';
import { accountSelectOption, type AccountSelectOption } from '@/lib/account-utils';

/** What a joined relation on an investment row says about its account. */
export interface NamedAccount {
  id: string;
  name: string;
}

export interface RowAccountOptionsInput {
  /** The accounts this picker offers, already narrowed by kind. */
  candidates: readonly Account[];
  /** Every account the form was given, closed ones included. */
  accountsById: ReadonlyMap<string, Account>;
  /** The ids the opened row stores for this field, and the picked one. */
  keepIds: readonly (string | null | undefined)[];
  /**
   * The accounts the opened row carries by name, for one the form's own list
   * does not hold (the list is still loading, or its request failed).
   */
  rowAccounts?: readonly (NamedAccount | null | undefined)[];
  labelFor: (account: Account) => string;
}

/**
 * The options of an investment form's account picker. A closed account is
 * offered only while it is one of `keepIds`: a new entry cannot pick it, and a
 * row that already names it still shows it (issue #3308). A kept account is
 * offered whatever its kind, because an imported row can name one the picker
 * would not list.
 */
export function rowAccountOptions({
  candidates,
  accountsById,
  keepIds,
  rowAccounts = [],
  labelFor,
}: RowAccountOptionsInput): AccountSelectOption[] {
  const kept = new Set(keepIds.filter((id): id is string => !!id));
  const offered = candidates.filter((a) => !a.isClosed || kept.has(a.id));
  const missing = [...kept].filter((id) => !offered.some((a) => a.id === id));
  const known = missing.flatMap((id) => accountsById.get(id) ?? []);
  const namedOnly = missing.flatMap((id) => {
    if (accountsById.has(id)) return [];
    const named = rowAccounts.find((a) => a?.id === id);
    return named?.name ? [{ value: named.id, label: named.name }] : [];
  });
  return [
    ...[...offered, ...known]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => accountSelectOption(a, labelFor(a))),
    ...namedOnly,
  ];
}

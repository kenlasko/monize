import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import { orderAccountsForPicker } from '@/lib/account-utils';
import type { Account } from '@/types/account';

/** The label says when an account is closed; the name is what is searched. */
export type AccountFilterOption = MultiSelectOption & { name: string };

/**
 * A page's accounts as the choices of its Accounts filter: favourites first, in
 * the user's own arrangement, then the rest A-Z -- the order and the
 * "Favourites" / "Other accounts" headings of the account switcher beside the
 * filter. Headings only when both sections have rows.
 */
export function useAccountFilterOptions(accounts: Account[]): AccountFilterOption[] {
  const accountIcon = useAccountPickerIcon();
  // Says which one is closed; the panel lists those too.
  const closedLabel = useTranslations('transactions')('accountWidget.closed');
  const t = useTranslations('accountDetail');
  return useMemo(() => {
    // New arrays, so a memo other consumers read is left in its own order.
    const { favourites, rest } = orderAccountsForPicker(accounts);
    const sectioned = favourites.length > 0 && rest.length > 0;
    const toOption = (account: Account, group: string): AccountFilterOption => ({
      value: account.id,
      name: account.name,
      label: account.isClosed ? `${account.name} (${closedLabel})` : account.name,
      icon: accountIcon(account),
      ...(sectioned ? { group } : {}),
    });
    return [
      ...favourites.map((account) => toOption(account, t('header.switchFavourites'))),
      ...rest.map((account) => toOption(account, t('header.switchOtherAccounts'))),
    ];
  }, [accounts, accountIcon, closedLabel, t]);
}

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import { orderAccountsForPicker } from '@/lib/account-utils';
import type { Account } from '@/types/account';

/**
 * A page's accounts as the choices of its Accounts filter: favourites first, in
 * the user's own arrangement, then the rest A-Z -- the order and the
 * "Favourites" / "Other accounts" headings of the account switcher beside the
 * filter. Headings only when both sections have rows.
 */
export function useAccountFilterOptions(accounts: Account[]): MultiSelectOption[] {
  const accountIcon = useAccountPickerIcon();
  const t = useTranslations('accountDetail');
  return useMemo(() => {
    // New arrays, so a memo other consumers read is left in its own order.
    const { favourites, rest } = orderAccountsForPicker(accounts);
    const sectioned = favourites.length > 0 && rest.length > 0;
    const toOption = (account: Account, group: string): MultiSelectOption => ({
      value: account.id,
      label: account.name,
      icon: accountIcon(account),
      ...(sectioned ? { group } : {}),
    });
    return [
      ...favourites.map((account) => toOption(account, t('header.switchFavourites'))),
      ...rest.map((account) => toOption(account, t('header.switchOtherAccounts'))),
    ];
  }, [accounts, accountIcon, t]);
}

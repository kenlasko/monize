'use client';

import type { InstitutionLogoData } from '@/components/institutions/InstitutionLogo';
import { AccountTypeIcon } from '@/lib/account-type-meta';
import { useCallback, type ReactNode } from 'react';
import { useInstitutionLogos } from '@/hooks/useInstitutionLogos';
import type { Account, AccountType } from '@/types/account';
import { AccountLogo } from './AccountLogo';

interface AccountPickerIconProps {
  /** The icon picked for the account, which wins over its institution's logo. */
  icon?: string | null;
  /** The account's institution, when it has one the picker could resolve. */
  institution?: InstitutionLogoData;
  accountType: AccountType;
  size?: number;
}

/**
 * The mark an account row carries in a picker: the icon picked for it, else
 * its institution's favicon, else the institution's initial, else the
 * account-type icon -- the same fallback order the accounts list draws, so an
 * account looks alike in both.
 */
export function AccountPickerIcon({ icon, institution, accountType, size = 20 }: AccountPickerIconProps) {
  return (
    <AccountLogo
      icon={icon}
      institution={institution}
      size={size}
      fallbackIcon={<AccountTypeIcon type={accountType} className="h-3.5 w-3.5" />}
    />
  );
}

/**
 * A function from an account to its picker mark, for a surface that builds its
 * own option list (a filter's `MultiSelect`). Stable until the institutions
 * load, so a memoized option list is rebuilt once, not every render.
 */
export function useAccountPickerIcon(): (
  account: Pick<Account, 'accountType' | 'institutionId'> & { icon?: string | null },
) => ReactNode {
  const institutionLogos = useInstitutionLogos();
  return useCallback(
    (account) => (
      <AccountPickerIcon
        icon={account.icon}
        institution={account.institutionId ? institutionLogos.get(account.institutionId) : undefined}
        accountType={account.accountType}
      />
    ),
    [institutionLogos],
  );
}

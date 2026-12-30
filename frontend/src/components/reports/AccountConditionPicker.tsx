'use client';

import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { useFixedAccountPick } from '@/hooks/useAccountPick';
import type { Account } from '@/types/account';

const storedName = (account: Account): string => account.name;

/** The accounts of one condition of a custom report, which names them one by one. */
export function AccountConditionPicker({
  accounts,
  accountIds,
  onChange,
  placeholder,
}: {
  accounts: readonly Account[];
  accountIds: string[];
  onChange: (accountIds: string[]) => void;
  placeholder: string;
}) {
  const pick = useFixedAccountPick({ accounts, accountIds, onChange, mode: 'ledgers' });
  return (
    <ReportAccountMultiSelect
      pick={pick}
      className="w-full"
      optionLabel={storedName}
      placeholder={placeholder}
      ariaLabel={null}
    />
  );
}

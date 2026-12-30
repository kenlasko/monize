'use client';

import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { useFixedAccountPick } from '@/hooks/useAccountPick';
import { useAccountOptionLabel } from '@/hooks/useMainAccountName';
import type { Account } from '@/types/account';

interface RuleAccountsPickerProps {
  accounts: readonly Account[];
  accountIds: string[];
  onChange: (accountIds: string[]) => void;
  label?: string;
  placeholder: string;
  disabled?: boolean;
}

/**
 * The account picker of a rule. A rule names accounts one by one, and reads the
 * two halves of an investment account as the two ledgers they are.
 */
export function RuleAccountsPicker({ accounts, accountIds, onChange, label, placeholder, disabled }: RuleAccountsPickerProps) {
  const optionLabel = useAccountOptionLabel({ distinguishInvestmentHalves: true });
  const pick = useFixedAccountPick({ accounts, accountIds, onChange, mode: 'ledgers' });
  return (
    <ReportAccountMultiSelect
      pick={pick}
      className="w-full"
      label={label}
      ariaLabel={label}
      placeholder={placeholder}
      optionLabel={optionLabel}
      disabled={disabled}
    />
  );
}

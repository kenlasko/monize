'use client';

import { useTranslations } from 'next-intl';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';

interface IncludeRealizedGainsToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
}

/**
 * The opt-in switch that adds the window's realized capital gains and losses
 * to Income vs Expenses (issue #3076): the report then reads income, expenses,
 * the operating result, realized gains, realized losses and the total realized
 * result, and the account picker offers investment accounts. Off by default;
 * the caller persists the choice.
 */
export function IncludeRealizedGainsToggle({ checked, onChange }: IncludeRealizedGainsToggleProps) {
  const t = useTranslations('reports');
  const label = t('incomeVsExpenses.includeRealizedGains');
  return (
    <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
      <ToggleSwitch checked={checked} onChange={onChange} label={label} size="sm" />
      <span>{label}</span>
    </div>
  );
}

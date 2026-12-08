'use client';

import { useTranslations } from 'next-intl';
import { InfoTooltip } from '@/components/ui/InfoTooltip';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';

interface IncludeSubcategoriesToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
}

/**
 * The "Include subcategories" switch of a category line
 * (docs/specs/budget-subcategory-rollup.md): on, the line also counts the
 * spending of every subcategory that has no line of its own.
 */
export function IncludeSubcategoriesToggle({ checked, onChange }: IncludeSubcategoriesToggleProps) {
  const t = useTranslations('budgets');
  return (
    <div className="flex items-center gap-3">
      <ToggleSwitch checked={checked} label={t('categoryForm.includeSubcategories')} onChange={onChange} />
      <span className="text-sm text-gray-700 dark:text-gray-300">{t('categoryForm.includeSubcategories')}</span>
      <InfoTooltip text={t('categoryForm.includeSubcategoriesTooltip')} placement="top" usePortal />
    </div>
  );
}

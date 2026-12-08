import { usePreferencesStore } from '@/store/preferencesStore';
import { normalizeFinancialYearStartMonth } from '@/lib/financial-year';

/**
 * The month (1-12) the user's financial year starts
 * (`preferences.financialYearStartMonth`), July when unset.
 */
export function useFinancialYearStartMonth(): number {
  const stored = usePreferencesStore((s) => s.preferences?.financialYearStartMonth);
  return normalizeFinancialYearStartMonth(stored);
}

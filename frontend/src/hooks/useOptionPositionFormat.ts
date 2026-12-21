'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { isTradedOption, optionContractSize, unitsToContracts } from '@/lib/option-position';

interface OptionPositionSecurity {
  securityType?: string | null;
  contractSize?: number | null;
}

/**
 * How a position in a traded option reads: contracts, not the units it is
 * stored in, and a written one plainly short. The call returns `null` for a
 * security that is not a traded option, so a caller falls back to its own
 * share formatting.
 */
export function useOptionPositionFormat() {
  const t = useTranslations('investments');
  const { formatShareQuantity } = useNumberFormat();

  return useCallback(
    (units: number, security: OptionPositionSecurity | null | undefined): string | null => {
      if (!isTradedOption(security)) return null;
      const contracts = unitsToContracts(Number(units) || 0, optionContractSize(security));
      // A written position reads as its size and "(short)", never a minus
      // sign beside the word that already says so.
      const magnitude = Math.abs(contracts);
      const text = t('optionPosition.contracts', {
        count: magnitude,
        amount: formatShareQuantity(magnitude),
      });
      return contracts < 0 ? t('optionPosition.short', { position: text }) : text;
    },
    [t, formatShareQuantity],
  );
}

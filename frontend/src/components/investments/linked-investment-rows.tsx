'use client';

import { createContext, useContext } from 'react';
import type { InvestmentTransaction } from '@/types/investment';
import { isOptionStockLegRow } from '@/lib/option-position';

const NO_ROWS: ReadonlyMap<string, InvestmentTransaction> = new Map();

/**
 * The rows the register has loaded, by id. A stock row written by an option
 * exercise or assignment names its option row only by id, and the register
 * marks it "From exercise of {option}": the option row is read from here, so
 * no row has to fetch its partner. A partner on another page is simply absent,
 * and the marker then says what it knows.
 */
const LinkedInvestmentRowsContext = createContext<ReadonlyMap<string, InvestmentTransaction>>(NO_ROWS);

export const LinkedInvestmentRowsProvider = LinkedInvestmentRowsContext.Provider;

export interface OptionLegOrigin {
  kind: 'exercise' | 'assignment' | 'employeeExercise' | null;
  /** The option's symbol, when its row is loaded. */
  option: string | null;
  /**
   * Whether the row carries a basis adjustment worth showing: not the
   * withholding expense an employee sell to cover writes beside its stock rows.
   */
  hasBasis: boolean;
}

/**
 * Where a row came from, or null when it is not the leg of an exercise or
 * assignment (a traded option's, or an employee option's).
 */
export function useOptionLegOrigin(tx: InvestmentTransaction): OptionLegOrigin | null {
  const rows = useContext(LinkedInvestmentRowsContext);
  if (!isOptionStockLegRow(tx)) return null;
  const partner = rows.get(tx.linkedTransactionId as string);
  return {
    kind:
      partner?.action === 'EXERCISE'
        ? 'exercise'
        : partner?.action === 'ASSIGNMENT'
          ? 'assignment'
          : partner?.action === 'OPTION_EXERCISE'
            ? 'employeeExercise'
            : null,
    option: partner?.security?.symbol ?? null,
    hasBasis: tx.action !== 'MISC_EXPENSE',
  };
}

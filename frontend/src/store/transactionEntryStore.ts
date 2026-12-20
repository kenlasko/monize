import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

/**
 * How the Money style's Transactions page enters a transaction: straight into
 * the register (`inline`), or in Microsoft Money's transaction form docked
 * beside it (`form`). The register's "Transaction Form" toggle flips it.
 *
 * Browser-local for the same reason row density is (see densityStore.ts):
 * whether there is room for a docked form is a fact about the screen in front
 * of the reader, so a phone and a desktop signed into one account need not
 * agree. Inline is the default, as Microsoft Money's register opened without
 * its forms. docs/future-plans/money-transaction-entry.md, section 3.
 */
export const TRANSACTION_ENTRY_STORAGE_KEY = 'monize-transaction-entry';

export type TransactionEntryMode = 'inline' | 'form';

interface TransactionEntryState {
  mode: TransactionEntryMode;
  setMode: (mode: TransactionEntryMode) => void;
}

export const useTransactionEntryStore = create<TransactionEntryState>()(
  persist(
    (set) => ({
      mode: 'inline',
      setMode: (mode) => set({ mode }),
    }),
    {
      name: TRANSACTION_ENTRY_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ mode: state.mode }),
      // A hand-edited or truncated entry reads as the default, never as a
      // mode the page does not know how to draw.
      merge: (persisted, current) => {
        const stored = (persisted as { mode?: unknown } | undefined)?.mode;
        return { ...current, mode: stored === 'form' ? 'form' : 'inline' };
      },
    },
  ),
);

/** The one way a surface reads and sets the transaction entry mode. */
export function useTransactionEntryMode() {
  const mode = useTransactionEntryStore((state) => state.mode);
  const setMode = useTransactionEntryStore((state) => state.setMode);
  return { mode, setMode };
}

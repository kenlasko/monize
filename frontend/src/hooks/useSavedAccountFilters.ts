'use client';

import { useEffect } from 'react';
import type { SavedFilter } from '@/lib/saved-filters';
import { useAccountFiltersStore } from '@/store/accountFiltersStore';
import { useAuthStore } from '@/store/authStore';

/**
 * The saved account filters, read once something needs them: an open picker, or
 * a place that follows one. `available` is false for somebody acting for
 * another person, whose saved filters stay with their owner.
 */
export function useSavedAccountFilters(needed: boolean): {
  saved: readonly SavedFilter[] | null;
  failed: boolean;
  available: boolean;
} {
  const available = useAuthStore((s) => s.actingAsUserId === null);
  const saved = useAccountFiltersStore((s) => s.saved);
  const failed = useAccountFiltersStore((s) => s.failed);
  const load = useAccountFiltersStore((s) => s.load);

  useEffect(() => {
    if (needed && available) void load();
  }, [needed, available, load]);

  return available ? { saved, failed, available } : { saved: null, failed: false, available };
}

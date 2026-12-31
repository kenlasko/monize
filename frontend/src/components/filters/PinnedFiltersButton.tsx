'use client';

import { useFilterPanelStore } from '@/store/filterPanelStore';
import { FiltersButton } from './FiltersButton';

/**
 * The Filters button of a page whose own filter bar has scrolled away, for the
 * header that stays: far down a list, it is what still says the list is
 * filtered. Draws nothing while the bar can be seen. In a phone's header, which
 * has little room, only while a filter is on.
 */
export function PinnedFiltersButton({ compact = false }: { compact?: boolean }) {
  const away = useFilterPanelStore((s) => s.away);
  if (away === null || (compact && away === 0)) return null;
  return <FiltersButton count={away} compact={compact} />;
}

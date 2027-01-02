'use client';

import { useFilterPanelStore } from '@/store/filterPanelStore';

/**
 * Taking filters off from outside the bar, where the list came out empty. It
 * goes through the bar, so Undo is offered there as it is for a chip taken off.
 */
export function useFilterWayOut<F extends object>(
  filters: F,
  empty: F,
  onChange: (next: F) => void,
): { remove: (patch: Partial<F>, label: string) => void; clear: () => void } {
  const remover = useFilterPanelStore((state) => state.remover);
  return {
    remove: remover ? remover.remove : (patch) => onChange({ ...filters, ...patch }),
    clear: remover ? remover.clear : () => onChange(empty),
  };
}

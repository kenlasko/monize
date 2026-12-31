'use client';

import { useId, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { useFilterPanelStore } from '@/store/filterPanelStore';

interface FilterSectionProps {
  name: string;
  label: string;
  /** What the filter is set to; "Any" without one. */
  value?: string;
  /** Every name `value` is short for. */
  full?: string;
  children: ReactNode;
}

/** The `data-` attribute the panel finds a section's header by. */
export const FILTER_SECTION_ATTR = 'data-filter-section';

/**
 * One filter in the panel: a row naming it and its value, which unfolds its
 * controls. The others stay as they are, so the row just pressed stays under
 * the pointer; its controls mount only while it is open.
 */
export function FilterSection({ name, label, value, full, children }: FilterSectionProps) {
  const t = useTranslations('common');
  const open = useFilterPanelStore((s) => s.sections.includes(name));
  const contentId = useId();
  return (
    <section className="border-b border-gray-200 dark:border-gray-700">
      {/* In the sheet nothing scrolls but the sheet, so a long list keeps the
          row that folds it in view. */}
      <h3 className={open ? 'bg-white max-lg:sticky max-lg:top-0 max-lg:z-10 dark:bg-gray-800' : undefined}>
        <button
          type="button"
          onClick={() => useFilterPanelStore.getState().toggleSection(name)}
          aria-expanded={open}
          aria-controls={open ? contentId : undefined}
          {...{ [FILTER_SECTION_ATTR]: name }}
          className={`flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:min-h-11 sm:px-5 ${HOVER_ROW_ON_CARD}`}
        >
          <span className="shrink-0 font-medium text-gray-900 dark:text-gray-100">{label}</span>{' '}
          <span
            title={full ?? value}
            className={`min-w-0 flex-1 truncate text-right ${
              value ? 'text-blue-700 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            {value ?? t('filters.any')}
          </span>
          <ChevronDownIcon
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-gray-500 transition-transform motion-reduce:transition-none dark:text-gray-400 ${open ? 'rotate-180' : ''}`}
          />
        </button>
      </h3>
      {open && (
        <div id={contentId} className="px-4 pt-1 pb-4 sm:px-5">
          {children}
        </div>
      )}
    </section>
  );
}

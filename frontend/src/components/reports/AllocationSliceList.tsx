import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { INTERACTIVE_ROW_FOCUS_CLASS } from '@/components/ui/interactive-row';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { AllocationRow } from '@/lib/allocation-rows';
import type { AllocationView } from '@/types/investment';
import { AllocationItemTable } from './AllocationItemTable';

interface AllocationSliceListProps {
  view: AllocationView;
  rows: readonly AllocationRow[];
  currencyCode: string;
  /** The open slice's id; one inside Other opens Other with it. */
  openSlice: string | null;
  onToggle: (sliceId: string) => void;
  nested?: boolean;
}

/** The DOM id of a slice's row, for scrolling to it. */
export const allocationRowId = (sliceId: string) => `allocation-slice-${encodeURIComponent(sliceId)}`;

/** The slices of a view, each a button that opens what makes it up. */
export function AllocationSliceList({
  view,
  rows,
  currencyCode,
  openSlice,
  onToggle,
  nested = false,
}: AllocationSliceListProps) {
  const t = useTranslations('reports');
  const { formatCurrency, formatPercent } = useNumberFormat();

  return (
    <ul className={TABLE_BODY_CLASS}>
      {rows.map((row) => {
        const holdsOpenSlice = row.smaller.some((s) => s.id === openSlice);
        const isOpen = row.id === openSlice || holdsOpenSlice;
        const panelId = `${allocationRowId(row.id)}-items`;
        return (
          <li key={row.id} id={allocationRowId(row.id)} className="scroll-mt-20">
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={isOpen ? panelId : undefined}
              onClick={() => onToggle(row.id)}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm ${nested ? 'sm:pl-10' : ''} ${HOVER_ROW_ON_CARD} ${INTERACTIVE_ROW_FOCUS_CLASS}`}
            >
              <span
                aria-hidden="true"
                className="h-3 w-3 flex-shrink-0 rounded-full"
                style={{ backgroundColor: row.color }}
              />
              <span className="min-w-0 flex-1 break-words">
                <span className="font-medium text-gray-900 dark:text-gray-100">{row.label}</span>
                {row.detail && (
                  <span className="block text-xs text-gray-500 dark:text-gray-400">{row.detail}</span>
                )}
              </span>
              <span className="whitespace-nowrap text-right">
                <span className="block font-medium text-gray-900 dark:text-gray-100">
                  {formatCurrency(row.value, currencyCode)}
                </span>
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  {formatPercent(row.percentage, 1)}
                </span>
              </span>
              <ChevronDownIcon
                aria-hidden="true"
                className={`h-4 w-4 flex-shrink-0 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {isOpen && (
              <div id={panelId} className="border-t border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/30">
                {row.slice && (
                  <AllocationItemTable
                    view={view}
                    items={row.slice.items}
                    currencyCode={currencyCode}
                    label={row.label}
                  />
                )}
                {row.smaller.length > 0 && (
                  <section aria-label={t('assetAllocation.smallerSlices')}>
                    <GroupHeading>{t('assetAllocation.smallerSlices')}</GroupHeading>
                    <AllocationSliceList
                      view={view}
                      rows={row.smaller}
                      currencyCode={currencyCode}
                      openSlice={openSlice}
                      onToggle={onToggle}
                      nested
                    />
                  </section>
                )}
                {row.unclassified && (
                  <section aria-label={t('assetAllocation.notClassified')}>
                    <GroupHeading>{t('assetAllocation.notClassified')}</GroupHeading>
                    <AllocationItemTable
                      view={view}
                      items={row.unclassified.items}
                      currencyCode={currencyCode}
                      label={t('assetAllocation.notClassified')}
                    />
                  </section>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function GroupHeading({ children }: { children: React.ReactNode }) {
  return <h4 className="px-4 pt-3 pb-1 text-sm font-semibold text-gray-700 dark:text-gray-300">{children}</h4>;
}

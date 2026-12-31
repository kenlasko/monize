'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { SavedAsAccountFilter } from '@/components/accounts/picker/AccountFilterFoot';
import { SavedAccountFilterRows } from '@/components/accounts/picker/SavedAccountFilterRows';
import type { PanelAccounts } from './usePanelAccountFilters';

/**
 * The panel's account section: the saved account filters to put on above its
 * controls, and the one they add up to below. Saving another is the panel's
 * foot (`FilterPanelSave`).
 */
export function PanelAccountFilters({
  accounts: { available, saved, failed, offered, inForce, onPress },
  children,
}: {
  accounts: PanelAccounts;
  children: ReactNode;
}) {
  const t = useTranslations('common');
  if (!available) return children;
  return (
    <div className="space-y-3">
      {failed && (
        <p role="alert" className="text-xs text-gray-600 dark:text-gray-300">
          {t('savedFilters.loadFailed')}
        </p>
      )}
      {saved !== null && saved.length > 0 && (
        // The rows light up a little past the section's edges, so what is in
        // them lines up with the rest; the rule stays within them.
        <div className="border-b border-gray-200 pb-1 dark:border-gray-700">
          <div className="-mx-3">
            <SavedAccountFilterRows
              rows={saved}
              inForceId={inForce?.id}
              offered={offered}
              needsMatch
              onPress={onPress}
              className="[&_button]:rounded-md"
            />
          </div>
        </div>
      )}
      {children}
      {inForce && (
        <div className="border-t border-gray-200 pt-1 dark:border-gray-700">
          <SavedAsAccountFilter key={inForce.id} row={inForce} className="-mx-3" />
        </div>
      )}
    </div>
  );
}

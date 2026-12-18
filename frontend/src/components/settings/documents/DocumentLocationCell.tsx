'use client';

import { useTranslations } from 'next-intl';
import type { DocumentLocation } from '@/types/document-library';
import { useProviderLabel } from './useProviderLabel';

/**
 * Where a file is stored. A path is descriptive (the server never reads from
 * it) and says which view it is: the host folder, the container's, or an
 * object-store address. Only an administrator is sent the path; everyone else
 * sees the provider's name and a hint saying why there is no path.
 */
export function DocumentLocationCell({ location }: { location: DocumentLocation }) {
  const t = useTranslations('settings.documents.location');
  const providerLabel = useProviderLabel();

  if (location.provider === 'database' && location.path === null) {
    return <span className="text-gray-500 dark:text-gray-400">{t('database')}</span>;
  }

  if (location.pathWithheld) {
    return (
      <div className="min-w-0 max-w-[10rem]">
        <div className="truncate text-gray-700 dark:text-gray-300" title={t('withheld')}>
          {providerLabel(location.provider)}
        </div>
        <div className="text-xs text-gray-500 dark:text-gray-400">{t('withheld')}</div>
      </div>
    );
  }

  if (location.path === null) {
    return <span className="text-gray-500 dark:text-gray-400">{t('noPath')}</span>;
  }

  return (
    <div className="min-w-0 max-w-xs">
      {location.pathKind && (
        <div className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t(location.pathKind)}
        </div>
      )}
      <div
        className="truncate font-mono text-xs text-gray-700 dark:text-gray-300"
        title={location.path}
      >
        {location.path}
      </div>
    </div>
  );
}

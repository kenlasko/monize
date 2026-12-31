'use client';

import { useTranslations } from 'next-intl';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';

/** The rows for the filters now set could not be read, so none are shown for others. */
export function RegisterLoadError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('transactions');
  return (
    <div role="alert">
      <EmptyState
        icon={<ExclamationTriangleIcon />}
        title={t('list.loadError.title')}
        description={t('list.loadError.body')}
        action={
          <Button variant="outline" onClick={onRetry}>
            {t('list.loadError.retry')}
          </Button>
        }
      />
    </div>
  );
}

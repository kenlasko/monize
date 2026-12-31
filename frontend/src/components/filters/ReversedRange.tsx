'use client';

import { useTranslations } from 'next-intl';

/**
 * Under a range whose start is past its end: why nothing matches, and the one
 * press that puts it right. Not an error on the fields, because a range is
 * passed through on the way to typing another one.
 */
export function ReversedRange({ message, onSwap }: { message: string; onSwap: () => void }) {
  const t = useTranslations('common');
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm text-amber-800 dark:text-amber-300">
      <p role="status">{message}</p>
      <button
        type="button"
        onClick={onSwap}
        className="shrink-0 rounded font-medium text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300"
      >
        {t('filters.swap')}
      </button>
    </div>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowUturnLeftIcon } from '@heroicons/react/24/outline';
import { Button } from '@/components/ui/Button';
import { beginReportReturn, useReportReturnStore } from '@/store/reportReturnStore';

/**
 * Returns to the report this Transactions visit was drilled into from, with
 * its settings and scroll position as the reader left them (issue #3061).
 * Drawn only while that visit lasts: `ReportReturnTracker` forgets the report
 * on any other route, so a later visit to Transactions has no button.
 */
export function BackToReportButton() {
  const t = useTranslations('transactions');
  const router = useRouter();
  const hasOrigin = useReportReturnStore((s) => s.origin !== null);
  if (!hasOrigin) return null;
  return (
    <Button
      variant="outline"
      onClick={() => {
        const href = beginReportReturn(true);
        if (href) router.push(href, { scroll: false });
      }}
    >
      <ArrowUturnLeftIcon className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {t('page.backToReport')}
    </Button>
  );
}

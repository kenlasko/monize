'use client';

import dynamic from 'next/dynamic';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { chartSeriesColor } from '@/lib/chart-colors';
import type { BreakdownSlice } from './DocumentsDonut';

// recharts is large and only this card needs it, so it loads after the page.
const DocumentsDonut = dynamic(() => import('./DocumentsDonut'), {
  ssr: false,
  loading: () => <Skeleton className="h-[260px] w-full" />,
});

interface DocumentsBreakdownProps {
  title: string;
  hint?: string;
  slices: BreakdownSlice[];
  emptyLabel: string;
  /** "3 files, 4.0 kB" for one slice. */
  countAndSize: (slice: BreakdownSlice) => string;
}

/**
 * One breakdown: a donut by size whose labels name each slice with its count
 * and size. With no bytes to size a donut by, the same figures are a list.
 */
export function DocumentsBreakdown({
  title,
  hint,
  slices,
  emptyLabel,
  countAndSize,
}: DocumentsBreakdownProps) {
  const hasBytes = slices.some((slice) => slice.bytes > 0);
  return (
    <Card as="section" padding="md" aria-label={title} className="min-w-0">
      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      {slices.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">{emptyLabel}</p>
      ) : (
        hasBytes ? (
          <div className="mt-2 flex min-h-[260px] flex-col">
            <DocumentsDonut title={title} slices={slices} countAndSize={countAndSize} />
          </div>
        ) : (
          <ul className="mt-3 space-y-1.5">
            {slices.map((slice, index) => (
              <li key={slice.key} className="flex items-start gap-2 text-sm">
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: chartSeriesColor(index) }}
                />
                <span className="min-w-0 flex-1 break-words text-gray-700 dark:text-gray-300">
                  {slice.label}
                </span>
                <span className="shrink-0 text-right text-gray-500 dark:text-gray-400">
                  {countAndSize(slice)}
                </span>
              </li>
            ))}
          </ul>
        )
      )}
    </Card>
  );
}

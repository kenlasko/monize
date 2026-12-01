import type { useTranslations } from 'next-intl';
import type { AggregatedDataPoint } from '@/types/custom-report';

/** Labels and exports keep an incomplete amount distinct from a known zero. */
export function reportRowValueText(
  t: ReturnType<typeof useTranslations<'reports'>>,
  item: AggregatedDataPoint,
  format: (value: number) => string,
  unavailable: string,
): string {
  const text =
    item.value === null
      ? item.knownValue !== undefined
        ? t('customReportViewer.unknownKnownPart', { amount: format(item.knownValue) })
        : unavailable
      : format(item.value);
  return item.incomplete ? `${text} ${t('customReportViewer.partialRow')}`.trim() : text;
}

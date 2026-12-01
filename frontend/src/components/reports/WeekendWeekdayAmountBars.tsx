import { useTranslations } from 'next-intl';
import { ChartTooltip } from '@/components/reports/ChartTooltip';
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { WeekendVsWeekdayResponse } from '@/types/built-in-reports';

/** A small refund may round to zero while its unrounded share stays negative. */
export function canShowWeekendWeekdayPie(weekend: number, weekday: number, summary?: WeekendVsWeekdayResponse['summary']) {
  return weekend >= 0 && weekday >= 0 && weekend + weekday > 0
    && (summary?.weekendShare ?? 0) >= 0 && (summary?.weekdayShare ?? 0) >= 0;
}

interface Props {
  data: { name: string; value: number; color: string }[];
  formatCurrency: (value: number) => string;
  formatCurrencyAxis: (value: number) => string;
}

/** Refunds can put a side below zero, where a part-of-whole chart has no slice. */
export function WeekendWeekdayAmountBars({ data, formatCurrency, formatCurrencyAxis }: Props) {
  const t = useTranslations('reports');
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      <BarChart data={data}>
        <XAxis dataKey="name" />
        <YAxis tickFormatter={formatCurrencyAxis} />
        <Tooltip content={<ChartTooltip formatValue={(value) => formatCurrency(value)} />} />
        <Bar dataKey="value" name={t('weekendVsWeekday.barTotalSpent')}>
          {data.map((side) => <Cell key={side.name} fill={side.color} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

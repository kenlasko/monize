'use client';

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { chartSeriesColor } from '@/lib/chart-colors';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';

export interface BreakdownSlice {
  key: string;
  label: string;
  count: number;
  bytes: number;
}

function DonutTooltip({
  active,
  payload,
  countAndSize,
}: {
  active?: boolean;
  payload?: Array<{ payload: BreakdownSlice }>;
  countAndSize: (slice: BreakdownSlice) => string;
}) {
  if (!active || !payload?.length) return null;
  const slice = payload[0].payload;
  return (
    <div className={CHART_TOOLTIP_CLASS}>
      <p className="font-medium text-gray-900 dark:text-gray-100">{slice.label}</p>
      <p className="text-gray-600 dark:text-gray-400">{countAndSize(slice)}</p>
    </div>
  );
}

/** A donut of one breakdown, each slice sized by its bytes and coloured by its legend position. */
export default function DocumentsDonut({
  slices,
  countAndSize,
}: {
  slices: BreakdownSlice[];
  countAndSize: (slice: BreakdownSlice) => string;
}) {
  return (
    <div className="h-44" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart>
          <Pie
            data={slices}
            dataKey="bytes"
            nameKey="label"
            cx="50%"
            cy="50%"
            innerRadius={42}
            outerRadius={70}
            paddingAngle={2}
          >
            {slices.map((slice, index) => (
              <Cell key={slice.key} fill={chartSeriesColor(index)} />
            ))}
          </Pie>
          <Tooltip content={<DonutTooltip countAndSize={countAndSize} />} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

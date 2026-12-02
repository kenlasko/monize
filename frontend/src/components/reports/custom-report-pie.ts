import { chartColors } from '@/lib/chart-colors';
import { moneyDecimalsForCurrency, sumMoney } from '@/lib/format';
import type { AggregatedDataPoint } from '@/types/custom-report';

type ColouredRow = AggregatedDataPoint & { color: string };
export type PieRow = ColouredRow & { members?: ColouredRow[] };

const MAX_SLICES = 15;

/** Group only visible sectors. Zero and unpriced rows keep their own legend entries. */
export function groupPieRows(
  rows: ColouredRow[],
  currency: string | undefined,
  otherLabel: (count: number) => string,
): PieRow[] {
  const sectors = rows.filter((row): row is ColouredRow & { value: number } =>
    row.value !== null && row.value !== 0);
  if (sectors.length <= MAX_SLICES || sectors.some(row => Math.sign(row.value) !== Math.sign(sectors[0].value))) {
    return rows;
  }

  sectors.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const members = sectors.slice(MAX_SLICES - 1);
  const other: PieRow = {
    label: otherLabel(members.length),
    value: sumMoney(members.map(row => row.value), moneyDecimalsForCurrency(currency)),
    color: chartColors.neutral,
    incomplete: members.some(row => row.incomplete) || undefined,
    members,
  };
  return [
    ...sectors.slice(0, MAX_SLICES - 1),
    other,
    ...rows.filter(row => row.value === null || row.value === 0),
  ];
}

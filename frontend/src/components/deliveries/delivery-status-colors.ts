import type { BadgeVariant } from '@/components/ui/Badge';
import { chartColors } from '@/lib/chart-colors';
import type { DeliveryStatus } from '@/types/delivery';

/**
 * The one colour of each delivery status, as a `Badge` variant (the pills on the
 * register, the widget and the Deliveries tab) and as the chart token of the same
 * hue (the Deliveries tab's tiles, donut slices, bars and card edges). Every
 * delivery surface reads its colour here, so a status looks the same everywhere.
 * The chart tokens follow the colour theme and light/dark mode (`lib/chart-colors.ts`).
 */
export const DELIVERY_STATUS_COLOR: Record<DeliveryStatus, { badge: BadgeVariant; chart: string }> = {
  order_received: { badge: 'gray', chart: chartColors.neutral },
  ready_to_ship: { badge: 'purple', chart: 'var(--chart-5)' },
  picked_up: { badge: 'blue', chart: 'var(--chart-10)' },
  in_transit: { badge: 'blue', chart: chartColors.primary },
  out_for_delivery: { badge: 'amber', chart: chartColors.warning },
  delivered: { badge: 'green', chart: chartColors.income },
  // Amber like out_for_delivery (both ask for something today), with a chart colour of its own.
  ready_for_pickup: { badge: 'amber', chart: 'var(--chart-9)' },
  collected: { badge: 'green', chart: chartColors.income },
};

/** What the "needs attention" figure is drawn in: a package gone quiet, or an email matched to nothing. */
export const DELIVERY_ATTENTION_COLOR = chartColors.expense;

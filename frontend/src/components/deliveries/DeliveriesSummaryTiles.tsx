'use client';

import type { ComponentType, CSSProperties, ReactNode, SVGProps } from 'react';
import { useTranslations } from 'next-intl';
import {
  BuildingStorefrontIcon,
  CheckCircleIcon,
  ClipboardDocumentListIcon,
  ExclamationTriangleIcon,
  MapPinIcon,
  TruckIcon,
} from '@heroicons/react/24/outline';
import { Card } from '@/components/ui/Card';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { TINT_CLASS } from '@/lib/tint-class';
import { tourAnchor, TOUR_ANCHORS } from '@/lib/tours/anchors';
import { UNMATCHED_LIST_LIMIT } from '@/types/delivery';
import { DELIVERY_ATTENTION_COLOR, DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { RECENT_DELIVERY_DAYS, type DeliverySummary } from './delivery-summary';

/**
 * Six tiles: one column on a phone, two across, then two rows of three. Six
 * across never fits the longest label ("Received, last 30 days") beside its
 * puck without truncating it, so there is no wider step.
 */
export const DELIVERY_TILES_GRID_CLASS = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';

interface TileProps {
  label: string;
  /** Already formatted; null reads as unknown. */
  value: string | null;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** A chart token: the puck's wash and glyph, and the tile's edge. */
  color: string;
  detail?: ReactNode;
}

/** One count on a tinted puck, with an edge in the same colour. */
function DeliveryStatTile({ label, value, Icon, color, detail }: TileProps) {
  return (
    <Card
      as="article"
      aria-label={label}
      padding="sm"
      className="flex flex-col gap-2 border-l-4"
      style={{ borderLeftColor: color }}
      data-testid="delivery-stat-tile"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg ${TINT_CLASS}`}
          style={{ '--widget-tint': color } as CSSProperties}
        >
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium text-gray-600 dark:text-gray-400">{label}</h3>
          <p className="text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">{value ?? '—'}</p>
        </div>
      </div>
      {detail}
    </Card>
  );
}

interface DeliveriesSummaryTilesProps {
  summary: DeliverySummary;
  /** The unmatched emails, or null while they load or after they failed. */
  unmatched: number | null;
  unmatchedFailed: boolean;
}

/**
 * The tiles across the top of the Deliveries tab, each in the colour of the
 * status it counts (`DELIVERY_STATUS_COLOR`). "Needs attention" is the packages
 * gone quiet plus the unmatched emails; while the unmatched list is unknown the
 * figure is unknown too, never the stale count alone.
 */
export function DeliveriesSummaryTiles({ summary, unmatched, unmatchedFailed }: DeliveriesSummaryTilesProps) {
  const t = useTranslations('deliveries.tab.summary');
  const { formatNumber } = useNumberFormat();
  const count = (value: number) => formatNumber(value, 0);
  // The API lists at most UNMATCHED_LIST_LIMIT; a full list may have more behind it.
  const unmatchedText =
    unmatched === null
      ? null
      : unmatched >= UNMATCHED_LIST_LIMIT
        ? t('atLeast', { count: count(unmatched) })
        : count(unmatched);
  const attention =
    unmatched === null
      ? null
      : unmatched >= UNMATCHED_LIST_LIMIT
        ? t('atLeast', { count: count(summary.stale + unmatched) })
        : count(summary.stale + unmatched);

  return (
    <section
      aria-label={t('label')}
      className={DELIVERY_TILES_GRID_CLASS}
      {...tourAnchor(TOUR_ANCHORS.deliveriesSummary)}
    >
      <DeliveryStatTile
        label={t('awaitingShipment')}
        value={count(summary.awaitingShipment)}
        Icon={ClipboardDocumentListIcon}
        color={DELIVERY_STATUS_COLOR.ready_to_ship.chart}
      />
      <DeliveryStatTile
        label={t('inTransit')}
        value={count(summary.inTransit)}
        Icon={TruckIcon}
        color={DELIVERY_STATUS_COLOR.in_transit.chart}
      />
      <DeliveryStatTile
        label={t('outForDelivery')}
        value={count(summary.outForDelivery)}
        Icon={MapPinIcon}
        color={DELIVERY_STATUS_COLOR.out_for_delivery.chart}
      />
      <DeliveryStatTile
        label={t('readyForPickup')}
        value={count(summary.readyForPickup)}
        Icon={BuildingStorefrontIcon}
        color={DELIVERY_STATUS_COLOR.ready_for_pickup.chart}
      />
      <DeliveryStatTile
        label={t('deliveredRecently', { days: RECENT_DELIVERY_DAYS })}
        value={count(summary.receivedRecently)}
        Icon={CheckCircleIcon}
        color={DELIVERY_STATUS_COLOR.delivered.chart}
      />
      <DeliveryStatTile
        label={t('needsAttention')}
        value={attention}
        Icon={ExclamationTriangleIcon}
        color={DELIVERY_ATTENTION_COLOR}
        detail={
          <p className="text-xs text-gray-600 dark:text-gray-400">
            {unmatchedText === null
              ? unmatchedFailed
                ? t('needsAttentionUnknown')
                : null
              : t('needsAttentionHint', { stale: count(summary.stale), unmatched: unmatchedText })}
          </p>
        }
      />
    </section>
  );
}

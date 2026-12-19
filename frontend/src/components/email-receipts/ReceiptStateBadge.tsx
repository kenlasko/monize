'use client';

import { useTranslations } from 'next-intl';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { listedReceiptState, type EmailReceiptListedState } from '@/lib/email-receipts-format';
import type { EmailReceiptListItem } from '@/types/email-receipts';

const STATE_VARIANT: Record<EmailReceiptListedState, BadgeVariant> = {
  pending: 'gray',
  skipped: 'gray',
  no_parser: 'amber',
  parse_failed: 'red',
  unmatched: 'amber',
  ambiguous: 'amber',
  review_conflict: 'red',
  ignored: 'gray',
  component: 'blue',
  proposed: 'purple',
  applied: 'green',
  dismissed: 'gray',
  expired: 'amber',
  pending_ai: 'blue',
  request_missing: 'red',
  tracking: 'blue',
};

interface ReceiptStateBadgeProps {
  receipt: Pick<EmailReceiptListItem, 'status' | 'displayState' | 'delivery'>;
}

/**
 * The state of a stored email as a pill; a `review` email shows what its request says.
 * An email matched to a delivery always says Tracking: in place of a receipt state a
 * person has nothing left to do with (`listedReceiptState`), beside one that still
 * matters (an applied or waiting receipt that also feeds a delivery).
 */
export function ReceiptStateBadge({ receipt }: ReceiptStateBadgeProps) {
  const t = useTranslations('emailReceipts.state');
  const state = listedReceiptState(receipt);
  const alsoTracking = state !== 'tracking' && Boolean(receipt.delivery);
  if (!alsoTracking) return <Badge variant={STATE_VARIANT[state]}>{t(state)}</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={STATE_VARIANT[state]}>{t(state)}</Badge>
      <Badge variant={STATE_VARIANT.tracking}>{t('tracking')}</Badge>
    </span>
  );
}

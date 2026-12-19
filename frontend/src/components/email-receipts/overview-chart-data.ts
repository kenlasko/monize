import type { BadgeVariant } from '@/components/ui/Badge';
import { CHART_SERIES, chartColors } from '@/lib/chart-colors';
import { EMAIL_RECEIPT_STATUSES, type EmailReceiptStatus, type EmailReceiptsOverview } from '@/types/email-receipts';

/**
 * One colour per stored-email status, in the hue family of the pill the Emails
 * tab draws for it (`ReceiptStateBadge`): red for a failure, amber and its
 * neighbours for an email that needs a person, blue for a component, violet for
 * one in review (the pill's "Waiting for approval"), recessive for one that is
 * done with. The badge has three greys and three ambers, so each status takes its
 * own palette slot nearest that family rather than sharing one colour: two
 * slices in one colour could not be told apart. Tokens, so a palette recolours them.
 */
export const STATUS_CHART_COLOR: Readonly<Record<EmailReceiptStatus, string>> = {
  pending: CHART_SERIES[6],
  skipped: chartColors.neutral,
  no_parser: CHART_SERIES[2],
  parse_failed: CHART_SERIES[3],
  unmatched: CHART_SERIES[8],
  ambiguous: CHART_SERIES[7],
  review_conflict: CHART_SERIES[5],
  review: CHART_SERIES[4],
  ignored: CHART_SERIES[9],
  component: CHART_SERIES[0],
};

export interface StatusSlice {
  status: EmailReceiptStatus;
  count: number;
  color: string;
}

/**
 * Stored emails of every status the server counted, including one this client
 * does not know yet: the total is the server's, even where the donut cannot
 * name a slice. A status the server left out has none.
 */
export function storedEmailCount(emailsByStatus: EmailReceiptsOverview['emailsByStatus']): number {
  return Object.values(emailsByStatus).reduce<number>((sum, count) => sum + (count ?? 0), 0);
}

/**
 * The donut's slices: every status holding at least one email, in the order the
 * Emails tab's filter lists them, so a status keeps its place and its colour
 * from one visit to the next. A status with none draws no slice.
 */
export function statusSlices(emailsByStatus: EmailReceiptsOverview['emailsByStatus']): StatusSlice[] {
  return EMAIL_RECEIPT_STATUSES.flatMap((status) => {
    const count = emailsByStatus[status] ?? 0;
    return count > 0 ? [{ status, count, color: STATUS_CHART_COLOR[status] }] : [];
  });
}

export interface DomainBar {
  domain: string;
  count: number;
  /** The bar's length as a share (0 to 1) of the longest, the domain with the most emails. */
  share: number;
}

/** The uncovered sender domains as bars scaled to the busiest one, in the server's order (most emails first). */
export function domainBars(domains: EmailReceiptsOverview['domainsWithoutProfile']): DomainBar[] {
  const max = domains.reduce((most, entry) => Math.max(most, entry.count), 0);
  return domains.map((entry) => ({
    domain: entry.domain,
    count: entry.count,
    share: max > 0 ? entry.count / max : 0,
  }));
}

export type MailboxStateKey = 'notConnected' | 'failing' | 'off' | 'polling';

export interface MailboxState {
  key: MailboxStateKey;
  variant: BadgeVariant;
}

/** The mailbox's state in one word and the colour it is drawn in; `failing` outranks "off" because a failing poll is the news. */
export function mailboxState(mailbox: NonNullable<EmailReceiptsOverview['mailbox']>): MailboxState {
  if (!mailbox.connected) return { key: 'notConnected', variant: 'red' };
  if (mailbox.lastError !== null && (mailbox.lastSuccessAt === null || (mailbox.lastErrorAt ?? '') > mailbox.lastSuccessAt)) {
    return { key: 'failing', variant: 'red' };
  }
  if (!mailbox.enabled) return { key: 'off', variant: 'gray' };
  return { key: 'polling', variant: 'green' };
}

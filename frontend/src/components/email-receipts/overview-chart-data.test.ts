import { describe, it, expect } from 'vitest';
import { CHART_SERIES, chartColors } from '@/lib/chart-colors';
import { EMAIL_RECEIPT_STATUSES } from '@/types/email-receipts';
import { makeOverview } from './email-receipts-fixtures';
import { domainBars, mailboxState, STATUS_CHART_COLOR, statusSlices, storedEmailCount } from './overview-chart-data';

const mailbox = makeOverview().mailbox!;

describe('storedEmailCount', () => {
  it('sums every status the server counted', () => {
    expect(storedEmailCount({ review: 4, unmatched: 2, no_parser: 3 })).toBe(9);
  });

  it('is a real zero for an account with no emails', () => {
    expect(storedEmailCount({})).toBe(0);
  });

  it('keeps a status this client does not know in the total', () => {
    expect(storedEmailCount({ review: 1, ...({ archived: 2 } as Record<string, number>) })).toBe(3);
  });
});

describe('statusSlices', () => {
  it('draws only statuses holding an email, in the filter order, each in its own colour', () => {
    expect(statusSlices({ review: 4, no_parser: 3, unmatched: 2, skipped: 0 })).toEqual([
      { status: 'no_parser', count: 3, color: STATUS_CHART_COLOR.no_parser },
      { status: 'unmatched', count: 2, color: STATUS_CHART_COLOR.unmatched },
      { status: 'review', count: 4, color: STATUS_CHART_COLOR.review },
    ]);
  });

  it('has no slice when nothing is stored', () => {
    expect(statusSlices({})).toEqual([]);
  });
});

describe('STATUS_CHART_COLOR', () => {
  it('gives every status a distinct theme token', () => {
    const colours = EMAIL_RECEIPT_STATUSES.map((status) => STATUS_CHART_COLOR[status]);
    expect(new Set(colours).size).toBe(EMAIL_RECEIPT_STATUSES.length);
    const tokens = new Set<string>([...CHART_SERIES, ...Object.values(chartColors)]);
    for (const colour of colours) expect(tokens.has(colour)).toBe(true);
  });

  it('follows the pill: a failure red, a review violet, a skipped email recessive', () => {
    expect(STATUS_CHART_COLOR.parse_failed).toBe(CHART_SERIES[3]);
    expect(STATUS_CHART_COLOR.review).toBe(CHART_SERIES[4]);
    expect(STATUS_CHART_COLOR.skipped).toBe(chartColors.neutral);
  });
});

describe('domainBars', () => {
  it('scales each bar to the busiest domain', () => {
    expect(
      domainBars([
        { domain: 'a.example', count: 4 },
        { domain: 'b.example', count: 1 },
      ]),
    ).toEqual([
      { domain: 'a.example', count: 4, share: 1 },
      { domain: 'b.example', count: 1, share: 0.25 },
    ]);
  });

  it('draws an empty bar, not a division by zero, for a domain counted at zero', () => {
    expect(domainBars([{ domain: 'a.example', count: 0 }])).toEqual([{ domain: 'a.example', count: 0, share: 0 }]);
  });
});

describe('mailboxState', () => {
  it('says polling for a connected, enabled mailbox', () => {
    expect(mailboxState(mailbox)).toEqual({ key: 'polling', variant: 'green' });
  });

  it('says not connected before anything else', () => {
    expect(mailboxState({ ...mailbox, connected: false, enabled: false })).toEqual({ key: 'notConnected', variant: 'red' });
  });

  it('says failing when the error is newer than the last success, even when switched off', () => {
    expect(
      mailboxState({ ...mailbox, enabled: false, lastError: 'x', lastErrorAt: '2026-10-05T00:00:00.000Z' }),
    ).toEqual({ key: 'failing', variant: 'red' });
  });

  it('says failing when there never was a success', () => {
    expect(mailboxState({ ...mailbox, lastSuccessAt: null, lastError: 'x', lastErrorAt: null })).toEqual({
      key: 'failing',
      variant: 'red',
    });
  });

  it('says off for a mailbox switched off whose old error was followed by a success', () => {
    expect(
      mailboxState({ ...mailbox, enabled: false, lastError: 'x', lastErrorAt: '2026-10-01T00:00:00.000Z' }),
    ).toEqual({ key: 'off', variant: 'gray' });
  });
});

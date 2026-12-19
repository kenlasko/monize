import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { EmailReceiptsOverview } from './EmailReceiptsOverview';
import { makeOverview } from './email-receipts-fixtures';

const api = vi.hoisted(() => ({ overview: vi.fn() }));
vi.mock('@/lib/email-receipts-api', () => ({ emailReceiptsApi: { receipts: api } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

async function renderOverview() {
  await act(async () => {
    render(<EmailReceiptsOverview />);
  });
  await act(async () => {});
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
  await act(async () => {});
}

/** Report the donut's area at a laptop card's size, as the browser's layout would. */
function measureChartsAt(width: number, height: number) {
  class FakeResizeObserver {
    constructor(private readonly callback: (entries: unknown[]) => void) {}
    observe() {
      this.callback([{ contentRect: { width, height } }]);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
}

const established = (over: Parameters<typeof makeOverview>[0] = {}) =>
  makeOverview({
    emailsByStatus: { review: 4, unmatched: 2, no_parser: 3 },
    processable: 5,
    proposalsToApprove: 4,
    parsers: { approved: 2, draft: 1 },
    ...over,
  });

/** The stat tile captioned `label`, by its heading. */
const tile = (label: string) => screen.getByRole('heading', { name: label }).closest('.ui-card') as HTMLElement;

describe('EmailReceiptsOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Measured, the donut draws at a fixed size; unmeasured, Recharts warns of a 0x0 chart.
    measureChartsAt(700, 320);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says it is loading until the one request answers, and draws no count meanwhile', async () => {
    api.overview.mockReturnValue(new Promise(() => {}));
    await renderOverview();
    expect(screen.getByText('Loading the overview...')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stored emails' })).not.toBeInTheDocument();
  });

  it('draws the mailbox, the four tiles and both charts from the one request', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(api.overview).toHaveBeenCalledTimes(1);
    for (const name of [
      'Mailbox',
      'Stored emails',
      'Can be processed again',
      'Proposals waiting',
      'Approved profiles',
      'Emails by status',
      'Senders without a profile',
    ]) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
  });

  it('counts the stored emails of every status and links each tile where it acts', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(within(tile('Stored emails')).getByText('9')).toBeInTheDocument();
    expect(within(tile('Can be processed again')).getByText('5')).toBeInTheDocument();
    expect(within(tile('Proposals waiting')).getByText('4')).toBeInTheDocument();
    expect(within(tile('Approved profiles')).getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the emails' })).toHaveAttribute('href', '/email-receipts?tab=emails');
    expect(screen.getByRole('link', { name: 'Review the proposals' })).toHaveAttribute('href', '/ai-reviews?kind=email_receipt');
    expect(screen.getByRole('link', { name: 'Open the profiles' })).toHaveAttribute('href', '/email-receipts?tab=profiles');
  });

  it('offers the review inbox, not a review, when no proposal waits', async () => {
    api.overview.mockResolvedValue(established({ proposalsToApprove: 0 }));
    await renderOverview();
    expect(within(tile('Proposals waiting')).getByText('0')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the review inbox' })).toHaveAttribute('href', '/ai-reviews?kind=email_receipt');
  });

  it('mentions the drafts waiting for approval', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(screen.getByText('1 draft waits for your approval.')).toBeInTheDocument();
  });

  it('names every stored status on its slice of the donut, with the total in the hole', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    const labels = screen.getByRole('list', { name: 'Emails by status' });
    expect(within(labels).getAllByRole('listitem')).toHaveLength(3);
    // The Emails tab's filter labels, each with its count.
    expect(screen.getByTitle('No profile: 3 emails')).toBeInTheDocument();
    expect(screen.getByTitle('No transaction found: 2 emails')).toBeInTheDocument();
    expect(screen.getByTitle('In review: 4 emails')).toBeInTheDocument();
    expect(screen.getByText('Stored')).toBeInTheDocument();
  });

  it('says polling is on, with the last success', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(screen.getByText('Polling')).toBeInTheDocument();
    expect(screen.getByText(/Last successful poll/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the mailbox settings' })).toHaveAttribute('href', '/email-receipts?tab=mailbox');
  });

  it('says the last poll failed, with the error, when the error is newer than the last success', async () => {
    const base = established();
    api.overview.mockResolvedValue({
      ...base,
      mailbox: { ...base.mailbox!, lastError: 'Login refused', lastErrorAt: '2026-10-04T10:00:00.000Z' },
    });
    await renderOverview();
    expect(screen.getByText('Last poll failed')).toBeInTheDocument();
    expect(screen.getByText('Last error: Login refused')).toBeInTheDocument();
  });

  it.each([
    ['not connected', { connected: false }, 'Not connected'],
    ['switched off', { enabled: false }, 'Polling is off'],
  ])('says so when the mailbox is %s', async (_name, patch, text) => {
    const base = established();
    api.overview.mockResolvedValue({ ...base, mailbox: { ...base.mailbox!, ...patch } });
    await renderOverview();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows a new account as zeros, with no mailbox and no emails, never as a failure', async () => {
    api.overview.mockResolvedValue(makeOverview({ mailbox: null }));
    await renderOverview();
    expect(screen.getByText('No mailbox is connected yet.')).toBeInTheDocument();
    // The wizard and the mailbox strip both point at the mailbox.
    expect(screen.getAllByRole('link', { name: 'Connect a mailbox' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Get started with email receipts' })).toBeInTheDocument();
    expect(within(tile('Stored emails')).getByText('0')).toBeInTheDocument();
    expect(within(tile('Approved profiles')).getByText('0')).toBeInTheDocument();
    expect(screen.getByText('No emails are stored yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Emails by status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('has no wizard for an established account', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(screen.queryByRole('heading', { name: 'Get started with email receipts' })).not.toBeInTheDocument();
  });

  it('draws a bar per uncovered sender, scaled to the busiest, each linking to the profile wizard', async () => {
    api.overview.mockResolvedValue(
      established({ domainsWithoutProfile: [{ domain: 'shop.example.com', count: 4 }, { domain: 'x.example', count: 1 }] }),
    );
    await renderOverview();
    const rows = within(screen.getByRole('list', { name: 'Senders without a profile' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('shop.example.com')).toBeInTheDocument();
    expect(within(rows[0]).getByText('4 emails')).toBeInTheDocument();
    expect(within(rows[1]).getByText('1 email')).toBeInTheDocument();
    expect(screen.getByTestId('domain-bar-shop.example.com')).toHaveStyle({ width: '100%' });
    expect(screen.getByTestId('domain-bar-x.example')).toHaveStyle({ width: '25%' });
    expect(screen.getByRole('link', { name: 'Create a profile for shop.example.com' })).toHaveAttribute(
      'href',
      '/email-receipts?tab=profiles&wizard=shop.example.com',
    );
    expect(screen.getByRole('link', { name: 'Create a profile for x.example' })).toHaveAttribute(
      'href',
      '/email-receipts?tab=profiles&wizard=x.example',
    );
  });

  it('says every sender is covered when none is listed', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(screen.getByText('Every sender of the stored emails is covered by a profile.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Senders without a profile' })).not.toBeInTheDocument();
  });

  it('marks the charts for the guided tour', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    const charts = document.querySelector('[data-tour-id="email-receipts-overview-charts"]');
    expect(charts).not.toBeNull();
    expect(within(charts as HTMLElement).getByRole('heading', { name: 'Emails by status' })).toBeInTheDocument();
  });

  it('has no manual processing button: parsing is automatic', async () => {
    api.overview.mockResolvedValue(established());
    await renderOverview();
    expect(screen.queryByRole('button', { name: /Process all/ })).not.toBeInTheDocument();
  });

  it('shows a failed load as an error with a retry, never as an empty account', async () => {
    api.overview.mockRejectedValueOnce(new Error('down'));
    await renderOverview();
    expect(screen.getByRole('alert')).toHaveTextContent('The overview could not be loaded');
    expect(screen.queryByRole('heading', { name: 'Get started with email receipts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stored emails' })).not.toBeInTheDocument();
    api.overview.mockResolvedValue(established());
    await click(screen.getByRole('button', { name: 'Try again' }));
    expect(api.overview).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('heading', { name: 'Mailbox' })).toBeInTheDocument();
  });
});

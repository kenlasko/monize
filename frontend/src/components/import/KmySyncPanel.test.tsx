import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@/test/render';
import {
  KmySyncPanel,
  kmySyncStartBlocked,
  kmySyncStartChoice,
} from './KmySyncPanel';
import type { KmySyncResult } from '@/lib/import-mny';

function sync(overrides: Partial<KmySyncResult> = {}): KmySyncResult {
  return {
    mode: 'sync',
    lastSyncedAt: '2026-11-30T12:00:00.000Z',
    otherFileSyncedAt: null,
    needsStartFresh: false,
    counts: { new: 1, updated: 1, unchanged: 1, conflicts: 1, deletedInKmy: 1 },
    conflicts: [
      {
        reason: 'changedInMonize',
        date: '2026-11-05',
        accountName: 'Chequing',
        amount: -121,
        currencyCode: 'CAD',
        payeeName: 'Hydro',
        kmyDate: '2026-11-05',
        kmyAmount: -125.4,
        kmyPayeeName: 'Hydro',
      },
    ],
    deletedInKmy: [
      {
        reason: 'deletedInKmy',
        date: '2026-11-10',
        accountName: 'Chequing',
        amount: 2000,
        currencyCode: 'CAD',
        payeeName: null,
        kmyDate: null,
        kmyAmount: null,
        kmyPayeeName: null,
      },
    ],
    openingBalanceDiffers: [],
    schedulesBehind: [],
    ...overrides,
  };
}

describe('KmySyncPanel', () => {
  it('names the file it synced and counts what the sync does', () => {
    render(<KmySyncPanel sync={sync()} variant="preview" />);

    expect(screen.getByText(/You synced this KMyMoney file on/)).toBeInTheDocument();
    expect(screen.getByText('Updated')).toBeInTheDocument();
    expect(screen.getByText('Deleted in KMyMoney', { selector: 'div' })).toBeInTheDocument();
  });

  it('lists each kept transaction with what Monize and KMyMoney now have', () => {
    render(<KmySyncPanel sync={sync()} variant="preview" />);

    expect(
      screen.getByRole('heading', { name: 'Transactions kept as they are in Monize' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Edited in Monize')).toBeInTheDocument();
    expect(screen.getByText(/-125\.40|125\.40/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Transactions deleted in KMyMoney' }),
    ).toBeInTheDocument();
  });

  it('leaves an unknown Monize amount blank rather than zero', () => {
    render(
      <KmySyncPanel
        sync={sync({
          conflicts: [{ ...sync().conflicts[0], reason: 'investmentChanged', amount: null }],
        })}
        variant="preview"
      />,
    );
    expect(screen.getByText('Investment transaction')).toBeInTheDocument();
    expect(screen.queryByText(/^\$?0\.00/)).not.toBeInTheDocument();
  });

  it('says when a list is capped', () => {
    render(
      <KmySyncPanel
        sync={sync({ counts: { ...sync().counts, conflicts: 250 } })}
        variant="result"
      />,
    );
    expect(screen.getByText(/Showing the first 1 of 250/)).toBeInTheDocument();
    expect(screen.getByText(/legitimate difference/)).toBeInTheDocument();
  });

  it('warns about a file with no identity and about another synced file', () => {
    const { unmount } = render(
      <KmySyncPanel
        sync={sync({ mode: 'withoutKeys', lastSyncedAt: null })}
        variant="preview"
      />,
    );
    expect(screen.getByText(/has no file identity/)).toBeInTheDocument();
    unmount();

    render(
      <KmySyncPanel
        sync={sync({
          mode: 'firstImport',
          lastSyncedAt: null,
          otherFileSyncedAt: '2026-10-01T00:00:00.000Z',
          conflicts: [],
          deletedInKmy: [],
        })}
        variant="preview"
      />,
    );
    expect(screen.getByText(/This is not the KMyMoney file you synced on/)).toBeInTheDocument();
    // A first import shows no sync counts: nothing is in Monize yet.
    expect(screen.queryByText('Unchanged')).not.toBeInTheDocument();
  });

  it('offers start fresh or import alongside when the start is gated', () => {
    const onSetOption = vi.fn();
    render(
      <KmySyncPanel
        sync={sync({ mode: 'firstImport', needsStartFresh: true })}
        variant="preview"
        options={{ wipeExistingData: false }}
        onSetOption={onSetOption}
      />,
    );

    expect(screen.getByText('Choose how to import this file before starting.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/import it alongside/));
    expect(onSetOption).toHaveBeenCalledWith('wipeExistingData', false);
    expect(onSetOption).toHaveBeenCalledWith('importAlongside', true);
  });

  it('reports opening balances that differ and schedules behind KMyMoney', () => {
    render(
      <KmySyncPanel
        sync={sync({
          openingBalanceDiffers: [
            { accountName: 'Savings', kmyAmount: 100, monizeAmount: 50, currencyCode: 'CAD' },
          ],
          schedulesBehind: [
            { name: 'Rent', kmyNextDueDate: '2026-12-01', monizeNextDueDate: '2026-11-01' },
          ],
        })}
        variant="result"
      />,
    );
    expect(screen.getByText(/Savings: .* in KMyMoney, .* in Monize/)).toBeInTheDocument();
    expect(screen.getByText(/Rent: next due/)).toBeInTheDocument();
  });
});

describe('kmySyncStartBlocked', () => {
  it('blocks a gated start until one of the two is chosen', () => {
    const gated = sync({ needsStartFresh: true });
    expect(kmySyncStartBlocked(gated, {})).toBe(true);
    expect(kmySyncStartBlocked(gated, { wipeExistingData: true })).toBe(false);
    expect(kmySyncStartBlocked(gated, { importAlongside: true })).toBe(false);
    expect(kmySyncStartBlocked(sync(), {})).toBe(false);
    expect(kmySyncStartBlocked(undefined, {})).toBe(false);
    expect(kmySyncStartChoice({ importAlongside: true })).toBe('alongside');
  });
});

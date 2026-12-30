import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@/test/render';
import type { ImportDuplicateReviewFile } from '@/app/import/import-utils';
import type { ImportDuplicateRow, ImportScheduledMatch } from '@/lib/import';
import { DuplicatesStep } from './DuplicatesStep';

function pair(over: Partial<ImportDuplicateRow> = {}): ImportDuplicateRow {
  return {
    row: 0,
    transactionDate: '2026-01-15',
    amount: -80,
    payee: 'HYDRO ONE',
    memo: 'Statement line',
    referenceNumber: 'CHQ 1042',
    existingTransaction: {
      id: 'tx-manual',
      transactionDate: '2026-01-13',
      amount: '-80.0000',
      payeeName: 'Hydro bill',
      categoryName: 'Utilities',
      description: null,
      referenceNumber: null,
      status: 'UNRECONCILED',
      isTransfer: false,
      isSplit: false,
      transferAccountName: null,
    },
    duplicateActions: ['import', 'merge', 'keep', 'replace'],
    ...over,
  };
}

const review = (
  rows: ImportDuplicateRow[],
  fileIndex = 0,
  over: Partial<ImportDuplicateReviewFile> = {},
): ImportDuplicateReviewFile => ({
  fileIndex,
  fileName: `file-${fileIndex}.ofx`,
  accountName: 'Checking',
  otherAccountIds: [],
  currencyCode: 'USD',
  rows,
  scheduledMatches: [],
  scheduledBlocked: [],
  ...over,
});

type MatchOver = Partial<Omit<ImportScheduledMatch, 'scheduled'>> & {
  scheduled?: Partial<ImportScheduledMatch['scheduled']>;
};
/** A mortgage payment of 1,000.00: 600.00 to the loan, 400.00 of interest. */
function mortgage({ scheduled, ...over }: MatchOver = {}): ImportScheduledMatch {
  return {
    row: 5,
    transactionDate: '2026-02-03',
    amount: -1010,
    payee: 'BANK LOAN PMT',
    memo: null,
    referenceNumber: null,
    exact: false,
    ...over,
    scheduled: {
      scheduledTransactionId: 'sched-mortgage',
      name: 'Mortgage',
      occurrenceDate: '2026-02-01',
      overrideId: null,
      dueDate: '2026-02-01',
      amount: -1000,
      estimated: false,
      payeeName: 'Bank Loan',
      categoryName: null,
      transferAccountIds: ['loan-1'],
      transferAccountName: null,
      lines: [
        { id: 'principal', categoryName: null, transferAccountName: 'Home Loan', memo: null, amount: -600 },
        { id: 'interest', categoryName: 'Interest', transferAccountName: null, memo: null, amount: -400 },
      ],
      differenceLineId: 'interest',
      ...scheduled,
    },
  };
}

describe('DuplicatesStep', () => {
  it('shows each row of the file beside the transaction it looks like', () => {
    render(<DuplicatesStep review={[review([pair()])]} isLoading={false} onBack={vi.fn()} onImport={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '1 possible duplicate' })).toBeInTheDocument();
    expect(screen.getByText('HYDRO ONE')).toBeInTheDocument();
    expect(screen.getByText('Statement line')).toBeInTheDocument();
    // The file row's check number, which often tells two equal amounts apart.
    expect(screen.getByText('CHQ 1042')).toBeInTheDocument();
    expect(screen.getByText('Hydro bill')).toBeInTheDocument();
    expect(screen.getByText('Utilities')).toBeInTheDocument();
  });

  it('keeps every row unless the person chooses otherwise, and sends a decision for each', () => {
    const onImport = vi.fn();
    render(
      <DuplicatesStep
        review={[review([pair(), pair({ row: 3, existingTransaction: { ...pair().existingTransaction, id: 'tx-2' } })])]}
        isLoading={false}
        onBack={vi.fn()}
        onImport={onImport}
      />,
    );
    const groups = screen.getAllByRole('group');
    expect(within(groups[0]).getByRole('radio', { name: /Keep mine/ })).toBeChecked();
    fireEvent.click(within(groups[1]).getByRole('radio', { name: /^Merge/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(onImport).toHaveBeenCalledWith(
      new Map([
        [
          0,
          {
            duplicateDecisions: [
              { row: 0, transactionId: 'tx-manual', action: 'keep' },
              { row: 3, transactionId: 'tx-2', action: 'merge' },
            ],
            scheduledPosts: [],
          },
        ],
      ]),
    );
  });

  it('offers only the actions the pair allows, and has no "later" for a file', () => {
    render(
      <DuplicatesStep
        review={[review([pair({ duplicateActions: ['import', 'keep'] })])]}
        isLoading={false}
        onBack={vi.fn()}
        onImport={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: /Decide later/ })).not.toBeInTheDocument();
  });

  it('names each file when several have pairs, and goes back on Back', () => {
    const onBack = vi.fn();
    render(
      <DuplicatesStep
        review={[review([pair()], 0), review([pair()], 2)]}
        isLoading={false}
        onBack={onBack}
        onImport={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'file-0.ofx into Checking' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'file-2.ofx into Checking' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('DuplicatesStep: rows that look like a scheduled transaction (docs/specs/import-scheduled-match.md)', () => {
  const step = (scheduledMatches: ImportScheduledMatch[], over: Partial<ImportDuplicateReviewFile> = {}) => {
    const onImport = vi.fn();
    render(
      <DuplicatesStep
        review={[review([], 0, { scheduledMatches, ...over })]}
        isLoading={false}
        onBack={vi.fn()}
        onImport={onImport}
      />,
    );
    return {
      posts: () => {
        fireEvent.click(screen.getByRole('button', { name: 'Import' }));
        return onImport.mock.lastCall![0].get(0).scheduledPosts;
      },
    };
  };
  const postRadio = (index = 0) => screen.getAllByRole('radio', { name: /^Post the scheduled transaction/ })[index];
  const importRadio = (index = 0) => screen.getAllByRole('radio', { name: /^Not the same/ })[index];

  it('shows the row beside the scheduled transaction, without a list of duplicates', () => {
    step([mortgage()]);
    expect(screen.getByRole('heading', { name: '1 row looks like a scheduled transaction' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /possible duplicate/ })).not.toBeInTheDocument();
    expect(screen.getByText('BANK LOAN PMT')).toBeInTheDocument();
    expect(screen.getByText('Mortgage')).toBeInTheDocument();
    expect(screen.getByText('Bank Loan')).toBeInTheDocument();
  });

  it('starts a possible match as an ordinary row, and an exact one as posted', () => {
    const { posts } = step([
      mortgage(),
      mortgage({ row: 6, exact: true, amount: -1000, scheduled: { scheduledTransactionId: 'sched-rent' } }),
    ]);
    expect(importRadio(0)).toBeChecked();
    expect(postRadio(1)).toBeChecked();
    expect(posts()).toEqual([
      {
        row: 6,
        scheduledTransactionId: 'sched-rent',
        occurrenceDate: '2026-02-01',
        overrideId: null,
        lines: [
          { id: 'principal', amount: -600 },
          { id: 'interest', amount: -400 },
        ],
      },
    ]);
  });

  it('puts the difference on the largest category line until another is picked', () => {
    const { posts } = step([mortgage()]);
    fireEvent.click(postRadio());
    expect(screen.getByText('-$410.00')).toBeInTheDocument();
    expect(posts()[0].lines).toEqual([
      { id: 'principal', amount: -600 },
      { id: 'interest', amount: -410 },
    ]);
    fireEvent.change(screen.getByRole('combobox', { name: /Put the Difference of -\$10.00 On/ }), {
      target: { value: 'principal' },
    });
    expect(posts()[0].lines).toEqual([
      { id: 'principal', amount: -610 },
      { id: 'interest', amount: -400 },
    ]);
  });

  it('asks for no line when the amounts agree', () => {
    step([mortgage({ exact: true, amount: -1000 })]);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('holds a later occurrence back until the earlier one is posted', () => {
    const { posts } = step([
      mortgage({ row: 1, amount: -1000 }),
      mortgage({
        row: 2,
        amount: -1000,
        exact: true,
        scheduled: { occurrenceDate: '2026-03-01', dueDate: '2026-03-01' },
      }),
    ]);
    expect(postRadio(1)).toBeDisabled();
    expect(importRadio(1)).toBeChecked();
    expect(screen.getByText(/Occurrences are posted in order/)).toBeInTheDocument();
    expect(posts()).toEqual([]);
    fireEvent.click(postRadio(0));
    expect(postRadio(1)).toBeChecked();
    expect(posts().map((post: { row: number }) => post.row)).toEqual([1, 2]);
  });

  it('names the occurrence to post or skip first for a row it cannot offer', () => {
    step([], {
      scheduledBlocked: [
        {
          row: 9,
          transactionDate: '2026-03-01',
          amount: -1500,
          payee: 'OAKWOOD 4471',
          memo: null,
          referenceNumber: null,
          scheduledTransactionId: 'sched-rent',
          name: 'Rent',
          dueDate: '2026-03-01',
          blockedByDueDate: '2026-02-01',
        },
      ],
    });
    expect(screen.getByText(/OAKWOOD 4471 on .*looks like Rent due .*still open/)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('says to import the files one at a time when an earlier file has the schedule', () => {
    const blocked = {
      row: 9,
      transactionDate: '2026-03-01',
      amount: -1000,
      payee: 'BANK LOAN PMT',
      memo: null,
      referenceNumber: null,
      scheduledTransactionId: mortgage().scheduled.scheduledTransactionId,
      name: 'Mortgage',
      dueDate: '2026-03-01',
      blockedByDueDate: '2026-02-01',
    };
    render(
      <DuplicatesStep
        review={[
          review([], 0, { scheduledMatches: [mortgage({ exact: true })] }),
          review([], 1, { scheduledMatches: [mortgage({ exact: true })], scheduledBlocked: [blocked] }),
        ]}
        isLoading={false}
        onBack={vi.fn()}
        onImport={vi.fn()}
      />,
    );
    expect(postRadio(0)).toBeChecked();
    expect(postRadio(1)).toBeDisabled();
    expect(screen.getByText(/Import the files one at a time to post this one/)).toBeInTheDocument();
    expect(screen.getByText(/Import the files one at a time to match its rows/)).toBeInTheDocument();
  });
});

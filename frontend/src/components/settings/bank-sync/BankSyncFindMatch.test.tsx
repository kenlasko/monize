import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { __resetModalStateForTesting } from '@/components/ui/Modal';
import type {
  BankSyncPreview,
  BankSyncPreviewRow,
  BankSyncRegisterEntries,
  BankSyncRegisterEntry,
} from '@/types/bank-sync';
import { BankSyncPreviewModal } from './BankSyncPreviewModal';

const api = vi.hoisted(() => ({
  previewAccount: vi.fn(),
  syncAccount: vi.fn(),
  listRegisterEntries: vi.fn(),
}));
vi.mock('@/lib/bank-sync', () => ({ bankSyncApi: api }));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (amount: number, code?: string) => `${code ?? '???'} ${amount.toFixed(2)}`,
    }),
  };
});
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => `on ${d}`, formatDateTime: (d: string) => `at ${d}` }),
}));

const row = (key: string, over: Partial<BankSyncPreviewRow> = {}): BankSyncPreviewRow => ({
  outcome: 'new',
  externalKey: key,
  refusalReason: null,
  transactionDate: '2026-09-10',
  amount: '-50.0000',
  currencyCode: 'PLN',
  payeeText: key,
  description: null,
  referenceNumber: null,
  payeeName: key,
  categoryName: null,
  tagNames: [],
  payee: null,
  rules: [],
  operationTag: null,
  ruleInput: null,
  balanceEffects: { import: over.amount ?? '-50.0000', merge: '0.0000', replace: '0.0000' },
  ...over,
});

const entry = (id: string, over: Partial<BankSyncRegisterEntry> = {}): BankSyncRegisterEntry => ({
  id,
  transactionDate: '2026-09-10',
  amount: '-50.0000',
  payeeName: id,
  categoryName: 'Food',
  description: null,
  referenceNumber: null,
  status: 'UNRECONCILED',
  isTransfer: false,
  isSplit: false,
  transferAccountName: null,
  version: `v-${id}`,
  actions: ['keep', 'merge'],
  mergeMovesDate: true,
  mergeBalanceEffect: '0.0000',
  ...over,
});

const PAIRED = entry('Paired');
const ROWS = () => [
  row('Alpha'),
  row('Beta', { amount: '-20.0000' }),
  row('Gamma', {
    outcome: 'possible_duplicate',
    existingTransaction: PAIRED,
    duplicateActions: ['import', 'merge', 'keep', 'replace'],
  }),
];
const preview = (rows = ROWS()): BankSyncPreview => ({
  bankAccountId: 'ba-1',
  currencyCode: 'PLN',
  rows,
  labels: { categories: {}, payees: {}, tags: {} },
  summary: {
    new: rows.length,
    duplicate: 0,
    excluded: 0,
    refused: 0,
    refusedByReason: {},
    pending: 0,
    beforeCutoff: 0,
  },
  monizeBalance: '1000.0000',
  balanceAfter: '930.0000',
  bankBalance: { amount: '900.0000', currencyCode: 'PLN', referenceDate: null },
  difference: '-30.0000',
  planFingerprint: 'f',
});

const page = (items: BankSyncRegisterEntry[], over: Partial<BankSyncRegisterEntries> = {}): BankSyncRegisterEntries => ({
  currencyCode: 'PLN',
  items,
  nextOffset: null,
  window: { dateFrom: '2026-08-27', dateTo: '2026-09-24' },
  ...over,
});

const refusal = (status: number, data: object) =>
  new AxiosError('failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data,
  });

async function openPreview(mode: 'preview' | 'review' = 'preview') {
  const props = { onClose: vi.fn(), onImported: vi.fn(), onOutcomeUnknown: vi.fn() };
  await act(async () => {
    render(<BankSyncPreviewModal isOpen mode={mode} bankAccountId="ba-1" accountName="Checking" {...props} />);
  });
  const all = screen.queryByRole('button', { name: /^All \(/ });
  if (all) fireEvent.click(all);
  return props;
}
const findMatch = (key: string) => screen.getByRole('button', { name: `Find a match for ${key}` });
const openDialog = async (key: string) => {
  await act(async () => {
    fireEvent.click(findMatch(key));
  });
  return screen.getByRole('dialog', { name: 'Find a Match' });
};
const pickIn = async (dialog: HTMLElement, name: RegExp, button: 'Merge' | 'Keep Mine') => {
  fireEvent.click(within(dialog).getByRole('radio', { name }));
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: button }));
  });
};
const confirm = (name: RegExp | string = /^(Import|Confirm|Apply)/) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const balanceAfter = () => screen.getByText('Monize balance after the import').closest('div')?.textContent;

beforeEach(() => {
  vi.clearAllMocks();
  __resetModalStateForTesting();
  api.previewAccount.mockResolvedValue(preview());
  api.listRegisterEntries.mockResolvedValue(page([entry('Rent'), entry('Shop', { amount: '-60.0000' })]));
  api.syncAccount.mockResolvedValue({ imported: 0 });
});

describe('Find a Match', () => {
  it('is offered on new rows and possible duplicates, and on no other', async () => {
    api.previewAccount.mockResolvedValue(
      preview([...ROWS(), row('Done', { outcome: 'duplicate' }), row('Never', { outcome: 'excluded' })]),
    );
    await openPreview();
    expect(screen.getAllByRole('button', { name: /^Find a match for/ }).map((each) => each.getAttribute('aria-label'))).toEqual([
      'Find a match for Alpha',
      'Find a match for Beta',
      'Find a match for Gamma',
    ]);
  });

  it('lists what the server answers for the bank row, in its order, and names the days', async () => {
    await openPreview();
    const dialog = await openDialog('Beta');
    expect(api.listRegisterEntries).toHaveBeenCalledWith('ba-1', { date: '2026-09-10', amount: -20 });
    expect(within(dialog).getAllByRole('radio').map((radio) => radio.closest('li')?.textContent)).toEqual([
      expect.stringContaining('Rent'),
      expect.stringContaining('Shop'),
    ]);
    expect(within(dialog).getByText(/From on 2026-08-27 to on 2026-09-24/)).toBeInTheDocument();
  });

  it('searches every date on the server, and walks the pages it names', async () => {
    await openPreview();
    const dialog = await openDialog('Alpha');
    api.listRegisterEntries.mockResolvedValue(page([entry('Old')], { window: null, nextOffset: 20 }));
    fireEvent.change(within(dialog).getByRole('searchbox'), { target: { value: ' old ' } });
    expect(await within(dialog).findByText('Old')).toBeInTheDocument();
    expect(api.listRegisterEntries).toHaveBeenLastCalledWith('ba-1', { date: '2026-09-10', amount: -50, search: 'old' });
    expect(within(dialog).getByText(/Every date, closest amount first/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('radio', { name: /Old/ }));
    api.listRegisterEntries.mockResolvedValue(page([entry('Older')], { window: null }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    });
    expect(api.listRegisterEntries).toHaveBeenLastCalledWith('ba-1', expect.objectContaining({ offset: 20 }));
    // The transaction picked on the page before is not on screen, so nothing can be done with it.
    expect(within(dialog).getByRole('button', { name: 'Merge' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Next' })).toBeDisabled();
    // The button pressed is gone while the page loads. Focus left on the document
    // would let one Escape close the review behind the dialog too.
    expect(within(dialog).getByRole('region')).toHaveFocus();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Previous' }));
    });
    expect(api.listRegisterEntries.mock.lastCall?.[1]).not.toHaveProperty('offset');
  });

  it('says a failed read failed, never that there is nothing to match', async () => {
    api.listRegisterEntries.mockRejectedValueOnce(refusal(500, {}));
    await openPreview();
    const dialog = await openDialog('Alpha');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Failed to load the transactions');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Try Again' }));
    });
    expect(within(dialog).getByText('Rent')).toBeInTheDocument();
  });

  it('says which days it looked at when there is nothing, and that a search reaches further', async () => {
    api.listRegisterEntries.mockResolvedValue(page([]));
    await openPreview();
    const dialog = await openDialog('Alpha');
    expect(within(dialog).getByText('Nothing to match from on 2026-08-27 to on 2026-09-24')).toBeInTheDocument();
    expect(within(dialog).getByText(/Search to look at every date/)).toBeInTheDocument();
  });

  describe('what a match changes is said before it is decided', () => {
    it('shows both amounts and the difference, and that the register amount stays', async () => {
      await openPreview();
      const dialog = await openDialog('Alpha');
      fireEvent.click(within(dialog).getByRole('radio', { name: /Shop/ }));
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        "The bank's amount is PLN -50.00 and yours is PLN -60.00, a difference of PLN 10.00. Your amount stays as it is.",
      );
      fireEvent.click(within(dialog).getByRole('radio', { name: /Rent/ }));
      expect(within(dialog).getByRole('status')).toHaveTextContent('');
    });

    it('shows the date a merge moves, both ways, and that a transfer keeps its own', async () => {
      api.listRegisterEntries.mockResolvedValue(
        page([
          entry('Early', { transactionDate: '2026-09-07' }),
          entry('Late', { transactionDate: '2026-09-11' }),
          entry('Transfer', { transactionDate: '2026-09-09', isTransfer: true, mergeMovesDate: false }),
        ]),
      );
      await openPreview();
      const dialog = await openDialog('Alpha');
      const says = (name: RegExp) => {
        fireEvent.click(within(dialog).getByRole('radio', { name }));
        return within(dialog).getByRole('status').textContent;
      };
      expect(says(/Early/)).toBe('Merge moves your transaction from on 2026-09-07 to on 2026-09-10, 3 days later.');
      expect(says(/Late/)).toBe('Merge moves your transaction from on 2026-09-11 to on 2026-09-10, 1 day earlier.');
      expect(says(/Transfer/)).toContain('so Merge leaves its date at on 2026-09-09');
    });

    it('only keeps a reconciled or a shared transaction, and says why', async () => {
      api.listRegisterEntries.mockResolvedValue(
        page([
          entry('Closed', { status: 'RECONCILED', actions: ['keep'], mergeBalanceEffect: null }),
          entry('Dinner', { actions: ['keep'], mergeBalanceEffect: null }),
        ]),
      );
      await openPreview();
      const dialog = await openDialog('Alpha');
      fireEvent.click(within(dialog).getByRole('radio', { name: /Closed/ }));
      expect(within(dialog).getByRole('status')).toHaveTextContent('Your transaction is reconciled');
      expect(within(dialog).getByRole('button', { name: 'Merge' })).toBeDisabled();
      expect(within(dialog).getByRole('button', { name: 'Keep Mine' })).toBeEnabled();
      fireEvent.click(within(dialog).getByRole('radio', { name: /Dinner/ }));
      expect(within(dialog).getByRole('status')).toHaveTextContent('booked in Shared expenses');
    });
  });

  it.each(['button', 'escape', 'back'])('keeps every other choice in the review when closed by %s', async (way) => {
    const props = await openPreview();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Beta' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Merge/ }));
    const dialog = await openDialog('Alpha');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Rent/ }));
    await act(async () => {
      if (way === 'button') fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      else if (way === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
      else window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Find a Match' })).not.toBeInTheDocument());
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.queryByText('Unsaved Changes')).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Import Alpha' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Import Beta' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^Merge/ })).toBeChecked();
    expect(api.previewAccount).toHaveBeenCalledTimes(1);
  });
});

describe('a row matched by hand', () => {
  it('is sent as a pair with the version shown, and as nothing else', async () => {
    const props = await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    expect(screen.getByText('You matched it to this transaction')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Import Alpha' })).not.toBeInTheDocument();
    expect(screen.getByText('Matched by hand: 1 merged, 0 kept, 0 to match again')).toBeInTheDocument();
    await confirm('Import 1 transaction');
    expect(api.syncAccount).toHaveBeenCalledWith('ba-1', 'f', {
      importKeys: ['Beta'],
      excludeKeys: [],
      mergeKeys: [],
      keepKeys: [],
      replaceKeys: [],
      handPicks: [{ key: 'Alpha', bankDate: '2026-09-10', transactionId: 'Rent', version: 'v-Rent', action: 'merge' }],
    }, undefined);
    expect(props.onImported).toHaveBeenCalled();
  });

  it('can change between the two decisions, and has its former choice back when the match is removed', async () => {
    await openPreview();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Alpha' }));
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    const panel = screen.getByText('You matched it to this transaction').parentElement!;
    expect(within(panel).getByRole('radio', { name: /^Merge/ })).toBeChecked();
    fireEvent.click(within(panel).getByRole('radio', { name: /^Keep mine/ }));
    expect(screen.getByText('Matched by hand: 0 merged, 1 kept, 0 to match again')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Match' }));
    expect(screen.getByRole('checkbox', { name: 'Import Alpha' })).not.toBeChecked();
    expect(screen.queryByText(/Matched by hand/)).not.toBeInTheDocument();
  });

  it('is left out of the box that checks every new row', async () => {
    await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Keep Mine');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all new transactions in this list' }));
    await confirm('Apply decisions');
    expect(api.syncAccount.mock.calls[0][2]).toMatchObject({ importKeys: [], handPicks: [{ key: 'Alpha', action: 'keep' }] });
  });

  it('moves the balance by what the server says a merge does, and by nothing when kept', async () => {
    api.listRegisterEntries.mockResolvedValue(page([entry('Ahead', { mergeBalanceEffect: '-60.0000', amount: '-60.0000' })]));
    await openPreview();
    expect(balanceAfter()).toContain('PLN 930.00');
    await pickIn(await openDialog('Alpha'), /Ahead/, 'Merge');
    expect(balanceAfter()).toContain('PLN 920.00');
    expect(screen.getByText('PLN -20.00', { selector: 'dd' })).toBeInTheDocument();
    const panel = screen.getByText('You matched it to this transaction').parentElement!;
    fireEvent.click(within(panel).getByRole('radio', { name: /^Keep mine/ }));
    expect(balanceAfter()).toContain('PLN 980.00');
  });

  it('asks before the review is closed', async () => {
    const props = await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('Unsaved Changes')).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('keeps its transaction, and one another row was decided with, out of the next list', async () => {
    await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    fireEvent.click(screen.getByRole('radio', { name: /Delete mine and import/ }));
    await openDialog('Beta');
    expect(api.listRegisterEntries.mock.lastCall?.[1]).toMatchObject({ excludeTransactionIds: ['Rent', 'Paired'] });
  });

  it('sets a possible duplicate free when its transaction is matched to another row, leaving it undecided', async () => {
    api.listRegisterEntries.mockResolvedValue(page([PAIRED]));
    await openPreview();
    const dialog = await openDialog('Alpha');
    expect(api.listRegisterEntries.mock.lastCall?.[1]).not.toHaveProperty('excludeTransactionIds');
    await pickIn(dialog, /Paired/, 'Merge');
    const freed = screen.getByText('Looks like this transaction already in the account').parentElement!;
    expect(within(freed).getByText(/You matched this transaction to another bank transaction/)).toBeInTheDocument();
    expect(within(freed).getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      expect.stringMatching(/^Decide later/),
      expect.stringMatching(/^Import anyway/),
      expect.stringMatching(/^Add to exceptions/),
    ]);
    expect(within(freed).getByRole('radio', { name: /Decide later/ })).toBeChecked();
    // "Merge all exact matches" has nothing to set on it, and it is not one blocked by a reconciliation.
    fireEvent.click(screen.getByRole('button', { name: /^Possible duplicates \(/ }));
    expect(screen.getByRole('button', { name: 'Merge all exact matches' })).toBeDisabled();
    await confirm();
    expect(api.syncAccount.mock.calls[0][2]).toMatchObject({ importKeys: ['Beta'], mergeKeys: [], keepKeys: [], replaceKeys: [] });
  });

  it('asks for the match again when the server says the transaction changed, and imports nothing in its place', async () => {
    api.syncAccount.mockRejectedValueOnce(
      refusal(400, { message: 'Changed since.', errorCode: 'BANK_SYNC_HAND_PICK_CHANGED', errors: [{ key: 'Alpha' }] }),
    );
    const props = await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    await pickIn(await openDialog('Beta'), /Shop/, 'Keep Mine');
    await confirm();
    expect(props.onImported).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('This match no longer stands');
    expect(screen.getByText('Matched by hand: 0 merged, 1 kept, 1 to match again')).toBeInTheDocument();
    await confirm();
    expect(api.syncAccount.mock.calls[1][2]).toMatchObject({
      importKeys: [],
      handPicks: [{ key: 'Beta', transactionId: 'Shop' }],
    });
  });

  it('stands after the bank is read again unless the bank changed the row', async () => {
    api.syncAccount.mockRejectedValueOnce(refusal(409, { message: 'Plan changed.' }));
    await openPreview();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
    await pickIn(await openDialog('Beta'), /Shop/, 'Keep Mine');
    const rows = ROWS();
    rows[1] = { ...rows[1], amount: '-21.0000' };
    api.previewAccount.mockResolvedValue(preview(rows));
    await confirm();
    expect(api.previewAccount).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Matched by hand: 1 merged, 0 kept, 1 to match again')).toBeInTheDocument();
  });
});

it('stays on the list of a review when a new read finds the row needs no decision any more', async () => {
  const waiting = ROWS().map((each) => ({ ...each, needsDecision: true }));
  api.previewAccount.mockResolvedValue(preview(waiting));
  api.syncAccount.mockRejectedValueOnce(refusal(409, { message: 'Plan changed.' }));
  await openPreview('review');
  await pickIn(await openDialog('Alpha'), /Rent/, 'Merge');
  api.previewAccount.mockResolvedValue(preview(waiting.map((each) => ({ ...each, needsDecision: false }))));
  await confirm();
  expect(screen.getByText('You matched it to this transaction')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove Match' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Find a match for Beta' })).not.toBeInTheDocument();
});

it('is offered in a review and on a phone card, where the match shows its decision too', async () => {
  const original = window.matchMedia;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(max-width: 639px)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  try {
    api.previewAccount.mockResolvedValue(preview(ROWS().map((each) => ({ ...each, needsDecision: true }))));
    await openPreview('review');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await pickIn(await openDialog('Alpha'), /Rent/, 'Keep Mine');
    expect(screen.getByText('You matched it to this transaction')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find a match for Alpha' })).not.toBeInTheDocument();
  } finally {
    window.matchMedia = original;
  }
});

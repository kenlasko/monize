import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { qaField, qaMissing, qaPaymentReading } from '@/test/quick-add-fixtures';
import type { Payee } from '@/types/payee';
import type { Account } from '@/types/account';
import { QuickAddFieldControl, quickAddEligibleAccounts } from './QuickAddFieldControls';

const payee = (id: string, name: string): Payee => ({ id, name, isActive: true }) as Payee;

const PAYEES = [
  payee('payee-acme', 'Acme'),
  payee('payee-bakery', 'Bakery'),
  payee('payee-lob', 'Loblaws'),
  payee('payee-metro', 'Metro'),
  payee('payee-zehrs', 'Zehrs'),
];

async function openPayeePicker(reading: ReturnType<typeof qaPaymentReading>) {
  render(
    <QuickAddFieldControl
      id="qa-payee"
      field="payee"
      fieldLabel="Payee"
      reading={reading}
      accounts={[]}
      payees={PAYEES}
      categories={[]}
      onPin={vi.fn()}
    />,
  );
  await act(async () => {
    fireEvent.focus(screen.getByRole('textbox'));
  });
  return screen.getAllByText(/^(Acme|Bakery|Loblaws|Metro|Zehrs)$/).map((node) => node.textContent);
}

describe('quickAddEligibleAccounts', () => {
  it("offers an investment account as its cash half, with the pair's star", () => {
    const half = (id: string, accountSubType: string, linkedAccountId: string, isFavourite: boolean) =>
      ({ id, accountType: 'INVESTMENT', accountSubType, linkedAccountId, isFavourite }) as Account;
    const offered = quickAddEligibleAccounts([
      half('main', 'INVESTMENT_BROKERAGE', 'cash', true),
      half('cash', 'INVESTMENT_CASH', 'main', false),
    ]);
    expect(offered).toEqual([expect.objectContaining({ id: 'cash', isFavourite: true })]);
  });
});

describe('QuickAddFieldControl: the payee', () => {
  // `44.55 groceries`: the server guessed the payee last used for Groceries and
  // listed the category's other recent payees as alternatives (#3192).
  it('lists the guessed payee, then its alternatives, before the rest', async () => {
    const names = await openPayeePicker(
      qaPaymentReading({
        payee: qaField({ id: 'payee-zehrs', name: 'Zehrs' }, 'inferred', {
          alternatives: [
            { id: 'payee-metro', name: 'Metro' },
            { id: 'payee-lob', name: 'Loblaws' },
          ],
        }),
      }),
    );
    expect(names.slice(0, 3)).toEqual(['Zehrs', 'Metro', 'Loblaws']);
    expect(names.slice(3)).toEqual(['Acme', 'Bakery']);
  });

  it('lists the alternatives first when no payee was read', async () => {
    const names = await openPayeePicker(
      qaPaymentReading({
        payee: { ...qaMissing(), alternatives: [{ id: 'payee-metro', name: 'Metro' }] },
      }),
    );
    expect(names[0]).toBe('Metro');
    expect(names.slice(1)).toEqual(['Acme', 'Bakery', 'Loblaws', 'Zehrs']);
  });

  it('skips a new payee, which has no id to list', async () => {
    const names = await openPayeePicker(
      qaPaymentReading({
        payee: qaField({ id: null, name: 'Corner Store' }, 'typed', {
          alternatives: [{ id: 'payee-zehrs', name: 'Zehrs' }],
        }),
      }),
    );
    expect(names[0]).toBe('Zehrs');
  });
});

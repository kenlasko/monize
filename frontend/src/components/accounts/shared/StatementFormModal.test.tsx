import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@/test/render';
import { StatementFormModal } from './StatementFormModal';
import type { AccountType } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';

vi.mock('@/components/transactions/AttachmentsSection', () => ({
  AttachmentsSection: (props: any) =>
    props.accountStatementId ? (
      <div data-testid="saved-files" data-statement={props.accountStatementId} />
    ) : (
      <div data-testid="staged-files" data-for={props.stagedFor} />
    ),
}));

function setup(accountType: AccountType) {
  const onSubmit = vi.fn().mockResolvedValue(null);
  render(
    <StatementFormModal
      isOpen
      statement={null}
      currencyCode="CAD"
      accountType={accountType}
      onSubmit={onSubmit}
      onClose={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByLabelText(/Statement date/), { target: { value: '2026-10-31' } });
  const balance = screen.getByLabelText(/Statement balance/);
  const type = (value: string) => {
    fireEvent.change(balance, { target: { value } });
    fireEvent.blur(balance);
  };
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  return { onSubmit, type, save };
}

describe('StatementFormModal balance sign', () => {
  afterEach(() => cleanup());

  it('stores a positive figure typed for a credit card as negative', async () => {
    const { onSubmit, type, save } = setup('CREDIT_CARD');
    type('1234.56');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        statementDate: '2026-10-31',
        statementBalance: -1234.56,
        stagedFiles: [],
      }),
    );
  });

  it('keeps a re-typed sign flip of the same value', async () => {
    const { onSubmit, type, save } = setup('CREDIT_CARD');
    type('1234.56');
    type('1234.56');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        statementDate: '2026-10-31',
        statementBalance: 1234.56,
        stagedFiles: [],
      }),
    );
  });

  it('sends the figure as typed for a chequing account', async () => {
    const { onSubmit, type, save } = setup('CHEQUING');
    type('1234.56');
    save();
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        statementDate: '2026-10-31',
        statementBalance: 1234.56,
        stagedFiles: [],
      }),
    );
  });
});

describe('StatementFormModal files', () => {
  afterEach(() => cleanup());

  const modal = (statement: AccountStatement | null) => (
    <StatementFormModal
      isOpen
      statement={statement}
      currencyCode="CAD"
      accountType="CHEQUING"
      onSubmit={vi.fn()}
      onClose={vi.fn()}
    />
  );

  it('stages files in add mode for the statement being created', () => {
    render(modal(null));
    expect(screen.getByTestId('staged-files')).toHaveAttribute('data-for', 'accountStatement');
    expect(screen.queryByTestId('saved-files')).not.toBeInTheDocument();
  });

  it('manages the saved files in edit mode', () => {
    const row = {
      id: 's9',
      accountId: 'a',
      statementDate: '2026-10-31',
      periodStart: null,
      statementBalance: null,
      currencyCode: 'CAD',
      attachmentCount: 1,
      createdAt: '',
      updatedAt: '',
    } as AccountStatement;
    render(modal(row));
    expect(screen.getByTestId('saved-files')).toHaveAttribute('data-statement', 's9');
    expect(screen.queryByTestId('staged-files')).not.toBeInTheDocument();
  });
});

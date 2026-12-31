import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import TermDepositsPage from './page';
import { termDepositRegisterApi, type TermDepositRegisterRow } from '@/lib/term-deposit-register';

const identity = vi.hoisted(() => ({
  user: { id: 'u1' },
  actingAsUserId: null as string | null,
}));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (select: (state: typeof identity) => unknown) => select(identity),
}));
vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/lib/term-deposit-register', () => ({
  termDepositRegisterApi: { list: vi.fn() },
}));

const active: TermDepositRegisterRow = {
  positionKey: 't1:a1',
  id: 't1',
  previousId: null,
  nextIds: [],
  source: 'SECURITY',
  securityId: 's1',
  securityName: 'Alpha GIC',
  accountId: 'a1',
  accountName: 'Savings',
  institutionId: 'b1',
  institutionName: 'Bank One',
  currencyCode: 'CAD',
  originalPrincipal: 10000,
  remainingPrincipal: 10000,
  originalPrincipalReason: null,
  remainingPrincipalReason: null,
  contractNumber: null,
  annualRate: 3.5,
  issueDate: '2025-01-01',
  maturityDate: '2027-01-01',
  paymentFrequency: null,
  paymentDay: null,
  compounding: null,
  dayCount: null,
  closedOn: null,
  status: 'ACTIVE',
};
const matured: TermDepositRegisterRow = {
  ...active,
  id: 't2',
  positionKey: 't2:a2',
  securityId: 's2',
  securityName: 'Beta GIC',
  accountId: 'a2',
  institutionId: 'b2',
  institutionName: 'Bank Two',
  currencyCode: 'USD',
  status: 'MATURED',
  maturityDate: '2026-01-01',
  annualRate: null,
  originalPrincipal: null,
  remainingPrincipal: null,
  originalPrincipalReason: 'unknown_acquisition',
  remainingPrincipalReason: 'transferred_basis_unknown',
};
const closed: TermDepositRegisterRow = {
  ...active,
  positionKey: 't3:a1',
  id: 't3',
  securityId: 's3',
  securityName: 'Gamma GIC',
  status: 'CLOSED',
  remainingPrincipal: 0,
  maturityDate: '2025-12-01',
};

beforeEach(() => {
  vi.clearAllMocks();
  identity.actingAsUserId = null;
  vi.mocked(termDepositRegisterApi.list).mockResolvedValue([closed, matured, active]);
});

describe('term deposit register page', () => {
  it('shows positions, currencies and unknown amounts without inventing a zero', async () => {
    render(<TermDepositsPage />);
    const link = await screen.findByRole('link', { name: 'Beta GIC' });
    const row = link.closest('tr')!;
    expect(within(row).getByText(/Bank Two · USD/)).toBeInTheDocument();
    expect(within(row).getByText('Acquisition cost unknown')).toBeInTheDocument();
    expect(within(row).getByText('Transferred basis unknown')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alpha GIC' })).toHaveAttribute('href', '/securities/s1');
    expect(screen.getByRole('link', { name: 'Gamma GIC' })).toBeInTheDocument();
  });

  it('always labels principal amounts with their currency', async () => {
    vi.mocked(termDepositRegisterApi.list).mockResolvedValue([
      { ...matured, originalPrincipal: 7000, remainingPrincipal: 7000 },
    ]);
    render(<TermDepositsPage />);
    const row = (await screen.findByRole('link', { name: 'Beta GIC' })).closest('tr')!;
    expect(within(row).getAllByText(/7,000.*USD/)).toHaveLength(2);
  });

  it('filters the same register by status and institution', async () => {
    render(<TermDepositsPage />);
    await screen.findByRole('link', { name: 'Alpha GIC' });
    fireEvent.click(screen.getByRole('button', { name: /^Active/ }));
    expect(screen.queryByRole('link', { name: 'Beta GIC' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Institution' }), {
      target: { value: 'id:b2' },
    });
    expect(screen.getByRole('link', { name: 'Beta GIC' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Alpha GIC' })).not.toBeInTheDocument();
    expect(termDepositRegisterApi.list).toHaveBeenCalledTimes(1);
  });

  it('uses the authorized holding account instead of owner-only security details for a delegate', async () => {
    identity.actingAsUserId = 'owner';
    vi.mocked(termDepositRegisterApi.list).mockResolvedValue([active]);
    render(<TermDepositsPage />);
    expect(await screen.findByRole('link', { name: 'Alpha GIC' })).toHaveAttribute('href', '/accounts/a1');
  });

  it('does not display a delayed answer from the previous owner context', async () => {
    let finish!: (rows: TermDepositRegisterRow[]) => void;
    vi.mocked(termDepositRegisterApi.list)
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce([matured]);
    const { rerender } = render(<TermDepositsPage />);
    identity.actingAsUserId = 'owner';
    rerender(<TermDepositsPage />);
    expect(await screen.findByRole('link', { name: 'Beta GIC' })).toBeInTheDocument();
    await act(async () => finish([active]));
    expect(screen.queryByRole('link', { name: 'Alpha GIC' })).not.toBeInTheDocument();
  });

  it('distinguishes failure from an empty register and allows retry', async () => {
    vi.mocked(termDepositRegisterApi.list)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([]);
    render(<TermDepositsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Term deposits could not be loaded.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No term deposits with recorded terms and positions')).toBeInTheDocument();
    expect(screen.queryByText(/Showing 1/)).not.toBeInTheDocument();
  });
});

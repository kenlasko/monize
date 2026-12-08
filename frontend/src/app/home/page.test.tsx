import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@/test/render';
import HomePage from './page';

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const { authState } = vi.hoisted(() => ({
  authState: {
    current: {
      _hasHydrated: true,
      actingAsUserId: null as string | null,
      delegateSections: null as Record<string, boolean> | null,
    },
  },
}));
vi.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: (s: unknown) => unknown) => (selector ? selector(authState.current) : authState.current),
    { getState: () => authState.current },
  ),
}));

const mockGetAccounts = vi.fn();
const mockGetScheduled = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: (...args: unknown[]) => mockGetAccounts(...args) },
}));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { getAll: (...args: unknown[]) => mockGetScheduled(...args) },
}));

vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title, help }: { title: string; help: string }) => <h1 data-help={help}>{title}</h1>,
}));

const forecastProps = vi.fn();
vi.mock('@/components/dashboard/CashFlowForecastWidget', () => ({
  CashFlowForecastWidget: (props: Record<string, unknown>) => {
    forecastProps(props);
    return <div data-testid="forecast" />;
  },
}));
const billsProps = vi.fn();
vi.mock('@/components/dashboard/UpcomingBills', () => ({
  UpcomingBills: (props: Record<string, unknown>) => {
    billsProps(props);
    return <div data-testid="bills" />;
  },
}));
vi.mock('@/components/notifications/NotificationsSection', () => ({
  NotificationsSection: () => <div data-testid="notifications" />,
}));

const open = { id: 'a1', isClosed: false };
const closed = { id: 'a2', isClosed: true };

describe('HomePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.current = { _hasHydrated: true, actingAsUserId: null, delegateSections: null };
    mockGetAccounts.mockResolvedValue([open, closed]);
    mockGetScheduled.mockResolvedValue([{ id: 's1' }]);
  });

  it('shows the forecast first, then the week of bills, then the notifications', async () => {
    await act(async () => {
      render(<HomePage />);
    });
    expect(screen.getByRole('heading', { name: 'Home' })).toHaveAttribute('data-help', 'dashboard');
    const sections = screen.getByTestId('home-sections');
    const order = [...sections.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid'));
    expect(order).toEqual(['forecast', 'bills', 'notifications']);
  });

  it('gives the sections the open accounts and the schedules, and the bills its own week setting', async () => {
    await act(async () => {
      render(<HomePage />);
    });
    expect(mockGetAccounts).toHaveBeenCalledWith(true);
    const lastForecast = forecastProps.mock.calls.at(-1)![0];
    expect(lastForecast).toMatchObject({
      accounts: [open],
      scheduledTransactions: [{ id: 's1' }],
      isLoading: false,
      accountsError: false,
      scheduledError: false,
    });
    const lastBills = billsProps.mock.calls.at(-1)![0];
    expect(lastBills).toMatchObject({
      accounts: [open],
      configId: 'home-upcoming-bills',
      defaultConfig: { scope: 'week', view: 'list' },
      scopes: ['week', 'all'],
    });
  });

  it('passes a failed load on as a failure, never as an empty list', async () => {
    mockGetScheduled.mockRejectedValue(new Error('boom'));
    await act(async () => {
      render(<HomePage />);
    });
    expect(billsProps.mock.calls.at(-1)![0]).toMatchObject({ error: true, scheduledTransactions: [] });
    expect(forecastProps.mock.calls.at(-1)![0]).toMatchObject({ scheduledError: true });
  });

  it('shows a delegate without the Bills & Deposits grant only the notifications', async () => {
    authState.current = { _hasHydrated: true, actingAsUserId: 'owner-1', delegateSections: {} };
    await act(async () => {
      render(<HomePage />);
    });
    expect(screen.queryByTestId('forecast')).not.toBeInTheDocument();
    expect(screen.queryByTestId('bills')).not.toBeInTheDocument();
    expect(screen.getByTestId('notifications')).toBeInTheDocument();
    expect(mockGetScheduled).not.toHaveBeenCalled();
  });
});

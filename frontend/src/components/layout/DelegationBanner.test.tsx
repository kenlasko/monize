import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import { DelegationBanner } from './DelegationBanner';

vi.mock('@/lib/delegation', () => ({
  delegationApi: {
    getContexts: vi.fn(),
    switchContext: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import { delegationApi } from '@/lib/delegation';
import { INTRADAY_CACHE_PREFIX } from '@/components/investments/portfolio-chart-utils';
import { LAST_TRANSACTION_DATE_KEY } from '@/lib/lastTransactionDate';

const state: {
  isAuthenticated: boolean;
  user: { mustChangePassword: boolean } | null;
  actingAsUserId: string | null;
  availableContexts: any[];
  setDelegation: (a: string | null, c: any[]) => void;
} = {
  isAuthenticated: true,
  user: null,
  actingAsUserId: null,
  availableContexts: [],
  setDelegation: vi.fn((a, c) => {
    state.actingAsUserId = a;
    state.availableContexts = c;
  }),
};

vi.mock('@/store/authStore', () => ({
  useAuthStore: (selector: any) => selector(state),
}));

const reloadMock = vi.fn();

describe('DelegationBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.isAuthenticated = true;
    state.user = null;
    state.actingAsUserId = null;
    state.availableContexts = [];
    state.setDelegation = vi.fn((a, c) => {
      state.actingAsUserId = a;
      state.availableContexts = c;
    });
    Object.defineProperty(window, 'location', {
      value: { reload: reloadMock, pathname: '/transactions' },
      writable: true,
    });
  });

  it('renders nothing when there are no contexts', async () => {
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: [],
    });
    await act(async () => {
      render(<DelegationBanner />);
    });
    expect(screen.queryByText(/Viewing:/)).not.toBeInTheDocument();
  });

  it('renders nothing for a delegate with a single context', async () => {
    state.availableContexts = [
      { userId: 'o1', label: 'Owner', isSelf: false, ownerHas2FA: false },
    ];
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: 'o1',
      contexts: state.availableContexts,
    });
    await act(async () => {
      render(<DelegationBanner />);
    });
    expect(screen.queryByText(/Viewing:/)).not.toBeInTheDocument();
  });

  it('renders nothing when unauthenticated and does not call the API', async () => {
    state.isAuthenticated = false;
    await act(async () => {
      render(<DelegationBanner />);
    });
    expect(delegationApi.getContexts).not.toHaveBeenCalled();
    expect(screen.queryByText(/Viewing:/)).not.toBeInTheDocument();
  });

  it('shows the switcher and switches context on selection', async () => {
    state.availableContexts = [
      { userId: 'u1', label: 'Me', isSelf: true, ownerHas2FA: false },
      { userId: 'o1', label: 'Owner One', isSelf: false, ownerHas2FA: false },
    ];
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: state.availableContexts,
    });
    vi.mocked(delegationApi.switchContext).mockResolvedValue({
      actingAsUserId: 'o1',
    });

    await act(async () => {
      render(<DelegationBanner />);
    });
    expect(await screen.findByText(/Viewing:/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Switch account'), {
        target: { value: 'o1' },
      });
    });

    await waitFor(() =>
      expect(delegationApi.switchContext).toHaveBeenCalledWith('o1'),
    );
    // Reload in place rather than bouncing to /dashboard so the
    // delegate stays on whatever page they were already viewing.
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  // INV-SHARE-003: the reload keeps sessionStorage, so the owner's series
  // would otherwise be drawn under the delegate's own context.
  it('clears identity-scoped session storage before the reload', async () => {
    state.availableContexts = [
      { userId: 'u1', label: 'Me', isSelf: true, ownerHas2FA: false },
      { userId: 'o1', label: 'Owner One', isSelf: false, ownerHas2FA: false },
    ];
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: state.availableContexts,
    });
    const intradayKey = `${INTRADAY_CACHE_PREFIX}u:u1|a:self|1d||USD`;
    window.sessionStorage.setItem(intradayKey, '{"fetchedAt":1}');
    window.sessionStorage.setItem(LAST_TRANSACTION_DATE_KEY, '{"savedAt":1}');
    let presentAtReload: [string | null, string | null] | null = null;
    reloadMock.mockImplementation(() => {
      presentAtReload = [
        window.sessionStorage.getItem(intradayKey),
        window.sessionStorage.getItem(LAST_TRANSACTION_DATE_KEY),
      ];
    });
    vi.mocked(delegationApi.switchContext).mockResolvedValue({
      actingAsUserId: 'o1',
    });

    await act(async () => {
      render(<DelegationBanner />);
    });
    await screen.findByText(/Viewing:/);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Switch account'), {
        target: { value: 'o1' },
      });
    });

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    expect(presentAtReload).toEqual([null, null]);
  });

  it('keeps identity-scoped session storage when the switch is refused', async () => {
    state.availableContexts = [
      { userId: 'u1', label: 'Me', isSelf: true, ownerHas2FA: false },
      { userId: 'o1', label: 'Owner', isSelf: false, ownerHas2FA: true },
    ];
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: state.availableContexts,
    });
    vi.mocked(delegationApi.switchContext).mockRejectedValue({
      response: { data: { message: 'DELEGATE_2FA_REQUIRED' } },
    });
    const key = `${INTRADAY_CACHE_PREFIX}u:u1|a:self|1d||USD`;
    window.sessionStorage.setItem(key, 'x');

    await act(async () => {
      render(<DelegationBanner />);
    });
    await screen.findByText(/Viewing:/);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Switch account'), {
        target: { value: 'o1' },
      });
    });

    await waitFor(() => expect(delegationApi.switchContext).toHaveBeenCalled());
    expect(window.sessionStorage.getItem(key)).toBe('x');
  });

  // Switched into the owner's account they could reach neither its data nor
  // their own password change (INV-AUTH-007).
  it('does not switch a delegate who must change their password first', async () => {
    state.user = { mustChangePassword: true };
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: [{ userId: 'o1', label: 'Owner', isSelf: false, ownerHas2FA: false }],
    });
    vi.mocked(delegationApi.switchContext).mockResolvedValue({ actingAsUserId: 'o1' });

    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<DelegationBanner />);
    });
    expect(delegationApi.getContexts).not.toHaveBeenCalled();
    expect(delegationApi.switchContext).not.toHaveBeenCalled();

    state.user = { mustChangePassword: false };
    await act(async () => {
      view.rerender(<DelegationBanner />);
    });
    await waitFor(() => expect(delegationApi.switchContext).toHaveBeenCalledWith('o1'));
  });

  it('auto-picks the only owner context for a pure delegate', async () => {
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: [
        { userId: 'o1', label: 'Owner', isSelf: false, ownerHas2FA: false },
      ],
    });
    vi.mocked(delegationApi.switchContext).mockResolvedValue({
      actingAsUserId: 'o1',
    });

    await act(async () => {
      render(<DelegationBanner />);
    });

    await waitFor(() =>
      expect(delegationApi.switchContext).toHaveBeenCalledWith('o1'),
    );
  });

  it('surfaces a 2FA-required error without switching', async () => {
    state.availableContexts = [
      { userId: 'u1', label: 'Me', isSelf: true, ownerHas2FA: false },
      { userId: 'o1', label: 'Owner', isSelf: false, ownerHas2FA: true },
    ];
    vi.mocked(delegationApi.getContexts).mockResolvedValue({
      capabilities: null,
      sections: null,
      actingAsUserId: null,
      contexts: state.availableContexts,
    });
    vi.mocked(delegationApi.switchContext).mockRejectedValue({
      response: { data: { message: 'DELEGATE_2FA_REQUIRED' } },
    });
    const toast = (await import('react-hot-toast')).default;

    await act(async () => {
      render(<DelegationBanner />);
    });
    await screen.findByText(/Viewing:/);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Switch account'), {
        target: { value: 'o1' },
      });
    });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(reloadMock).not.toHaveBeenCalled();
  });
});

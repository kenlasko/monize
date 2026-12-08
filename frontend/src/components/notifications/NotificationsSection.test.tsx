import { useAuthStore } from '@/store/authStore';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@/test/render';
import { NotificationsSection } from './NotificationsSection';
import { NotificationBell } from './NotificationBell';
import { NOTIFICATIONS_CHANGED_EVENT } from './useNotificationFeed';
import type { Notification } from '@/types/notification';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/home',
  useSearchParams: () => new URLSearchParams(),
}));

const mockList = vi.fn();
const mockMarkRead = vi.fn();
const mockMarkAllRead = vi.fn();
const mockDismiss = vi.fn();
const mockDismissAll = vi.fn();

vi.mock('@/lib/notifications', () => ({
  notificationsApi: {
    list: (...args: unknown[]) => mockList(...args),
    markRead: (...args: unknown[]) => mockMarkRead(...args),
    markAllRead: (...args: unknown[]) => mockMarkAllRead(...args),
    dismiss: (...args: unknown[]) => mockDismiss(...args),
    dismissAll: (...args: unknown[]) => mockDismissAll(...args),
  },
}));

const makeNotification = (overrides: Partial<Notification> = {}): Notification => ({
  id: 'notification-1',
  userId: 'user-1',
  budgetId: null,
  budgetCategoryId: null,
  type: 'PROVIDER_OUTAGE',
  severity: 'warning',
  title: 'Price provider is down',
  message: 'Prices could not be refreshed.',
  data: {},
  isRead: false,
  isEmailSent: false,
  periodStart: '2026-02-01',
  createdAt: new Date().toISOString(),
  ...overrides,
} as Notification);

describe('NotificationsSection', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    useAuthStore.setState({ actingAsUserId: null, delegateSections: null });
    mockList.mockResolvedValue([makeNotification()]);
    mockMarkRead.mockResolvedValue({});
    mockMarkAllRead.mockResolvedValue({ updated: 1 });
    mockDismiss.mockResolvedValue(undefined);
    mockDismissAll.mockResolvedValue({ dismissed: 1 });
  });

  it('shows the feed in the page, without the dropdown close button', async () => {
    await act(async () => {
      render(<NotificationsSection />);
    });
    expect(screen.getByTestId('home-notifications')).toBeInTheDocument();
    expect(screen.getByTestId('notification-section-list')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-list')).not.toBeInTheDocument();
    expect(screen.getByText('Price provider is down')).toBeInTheDocument();
    expect(screen.queryByTestId('close-notifications')).not.toBeInTheDocument();
  });

  it('renders nothing for a delegate without Budgets access', async () => {
    useAuthStore.setState({ actingAsUserId: 'owner-1', delegateSections: null });
    await act(async () => {
      render(<NotificationsSection />);
    });
    expect(screen.queryByTestId('home-notifications')).not.toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('marks every notification read and tells the other feeds to read again', async () => {
    const onChanged = vi.fn();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    await act(async () => {
      render(<NotificationsSection />);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('mark-all-read'));
    });
    expect(mockMarkAllRead).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('unread-dot')).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
  });

  it('keeps the header bell in step: a read in the section refreshes the bell', async () => {
    await act(async () => {
      render(
        <>
          <NotificationBell />
          <NotificationsSection />
        </>,
      );
    });
    expect(screen.getByTestId('unread-count')).toHaveTextContent('1');
    expect(mockList).toHaveBeenCalledTimes(2);

    mockList.mockResolvedValue([makeNotification({ isRead: true })]);
    await act(async () => {
      fireEvent.click(screen.getByTestId('mark-all-read'));
    });
    // Only the bell reads again: the section that wrote skips its own event.
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByTestId('unread-count')).not.toBeInTheDocument());
  });

  it('asks before deleting everything, then deletes', async () => {
    await act(async () => {
      render(<NotificationsSection />);
    });
    fireEvent.click(screen.getByTestId('delete-all-notifications'));
    expect(screen.getByText('Delete notifications')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    });
    expect(mockDismissAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Price provider is down')).not.toBeInTheDocument();
  });
});

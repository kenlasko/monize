'use client';

import { useState, useRef, useCallback, useMemo } from 'react';
import { useAuthStore } from '@/store/authStore';
import { useTranslations } from 'next-intl';
import { useClickOutside } from '@/hooks/useClickOutside';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { useTourOpensNotificationBell } from '@/store/tourStore';
import { hasActiveNotificationFilters } from '@/lib/notification-filters';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { NotificationList } from './NotificationList';
import { useNotificationFeed } from './useNotificationFeed';
import {
  NotificationChildModalContext,
  type NotificationChildModalRegistry,
} from './RemindMeButton';

export function NotificationBell() {
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const userId = useAuthStore((s) => s.user?.id);
  const budgetsGranted = useAuthStore((s) => s.delegateSections?.budgets);
  if (actingAsUserId && !budgetsGranted) return null;
  // Changing identity unmounts the old feed and cancels its delayed dismissals.
  return <NotificationBellContent key={`${userId}:${actingAsUserId}`} canManage={!actingAsUserId} />;
}

function NotificationBellContent({ canManage }: { canManage: boolean }) {
  const t = useTranslations('notifications');
  const feed = useNotificationFeed();
  const [isOpen, setIsOpen] = useState(false);
  // A child modal opened from a row (the Remind me dialog) portals to
  // document.body, so its own clicks land outside this panel. Count the open
  // ones and treat the panel as owning them: while any is open, the panel's
  // click-outside is off, so dismissing the dialog returns to the list rather
  // than closing the panel behind it -- the same boundary the ConfirmDialog
  // already gets through `confirmingDeleteAll`.
  const [openChildModalCount, setOpenChildModalCount] = useState(0);
  const registerOpenModal = useCallback<
    NotificationChildModalRegistry['registerOpenModal']
  >(() => {
    setOpenChildModalCount((count) => count + 1);
    return () => setOpenChildModalCount((count) => Math.max(0, count - 1));
  }, []);
  const childModalRegistry = useMemo<NotificationChildModalRegistry>(
    () => ({ registerOpenModal }),
    [registerOpenModal],
  );
  const childModalOpen = openChildModalCount > 0;
  const dropdownRef = useRef<HTMLDivElement>(null);
  // A tour step can ask for the panel to stay open so it can describe what is
  // inside; that wins over local state (and over the click-outside close), the
  // same way the header's Tools dropdown handles it.
  const tourOpensPanel = useTourOpensNotificationBell();
  const panelOpen = isOpen || tourOpensPanel;
  const { unreadCount, filters, confirmingDeleteAll, setConfirmingDeleteAll } = feed;

  // The confirm dialog portals to document.body, so its clicks land outside
  // the dropdown ref; without the gate, confirming would first close the panel.
  useClickOutside(dropdownRef, () => setIsOpen(false), {
    enabled: !confirmingDeleteAll && !childModalOpen,
  });

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        {...tourAnchor(TOUR_ANCHORS.notificationBell)}
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
        title={t('buttonTitle')}
        aria-label={t('buttonAriaLabel')}
        data-testid="notification-badge-button"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.5}
          stroke="currentColor"
          className="w-5 h-5"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"
          />
        </svg>
        {unreadCount > 0 && (
          <span
            className="absolute -top-0.5 -right-0.5 flex items-center justify-center w-4 h-4 text-[10px] font-bold text-white bg-red-500 rounded-full"
            data-testid="unread-count"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {panelOpen && (
        <NotificationChildModalContext.Provider value={childModalRegistry}>
          <NotificationList
            canManageNotifications={canManage}
            notifications={feed.visibleNotifications}
            isLoading={feed.isLoading}
            onMarkRead={feed.markRead}
            onMarkAllRead={feed.markAllRead}
            onDismiss={feed.dismiss}
            onUndoDismiss={feed.undoDismiss}
            dismissingIds={feed.dismissingIds}
            collapsingIds={feed.collapsingIds}
            onClose={() => setIsOpen(false)}
            filters={filters}
            onFiltersChange={feed.setFilters}
            onDeleteAll={() => setConfirmingDeleteAll(true)}
          />
        </NotificationChildModalContext.Provider>
      )}

      <ConfirmDialog
        isOpen={confirmingDeleteAll}
        title={t('deleteAllConfirmTitle')}
        message={
          hasActiveNotificationFilters(filters)
            ? t('deleteAllConfirmMessageFiltered')
            : t('deleteAllConfirmMessageAll')
        }
        variant="danger"
        onConfirm={feed.confirmDeleteAll}
        onCancel={() => setConfirmingDeleteAll(false)}
      />
    </div>
  );
}

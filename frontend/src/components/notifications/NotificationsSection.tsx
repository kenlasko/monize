'use client';

import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { hasActiveNotificationFilters } from '@/lib/notification-filters';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { NotificationList } from './NotificationList';
import { useNotificationFeed } from './useNotificationFeed';

/**
 * The header bell's notification list as a section of a page (the Home page).
 * The same feed hook and the same list component as the bell, so a row reads,
 * opens, dismisses and reminds identically in both places; a write in one tells
 * the other to read the list again. Shown to whoever the bell is shown to.
 */
export function NotificationsSection() {
  const actingAsUserId = useAuthStore((s) => s.actingAsUserId);
  const userId = useAuthStore((s) => s.user?.id);
  const budgetsGranted = useAuthStore((s) => s.delegateSections?.budgets);
  if (actingAsUserId && !budgetsGranted) return null;
  // Changing identity unmounts the old feed and cancels its delayed dismissals.
  return (
    <NotificationsSectionContent
      key={`${userId}:${actingAsUserId}`}
      canManage={!actingAsUserId}
    />
  );
}

function NotificationsSectionContent({ canManage }: { canManage: boolean }) {
  const t = useTranslations('notifications');
  const feed = useNotificationFeed();

  return (
    <Card padding="none" className="overflow-hidden" data-testid="home-notifications">
      <NotificationList
        variant="section"
        canManageNotifications={canManage}
        notifications={feed.visibleNotifications}
        isLoading={feed.isLoading}
        onMarkRead={feed.markRead}
        onMarkAllRead={feed.markAllRead}
        onDismiss={feed.dismiss}
        onUndoDismiss={feed.undoDismiss}
        dismissingIds={feed.dismissingIds}
        collapsingIds={feed.collapsingIds}
        onClose={() => {}}
        filters={feed.filters}
        onFiltersChange={feed.setFilters}
        onDeleteAll={() => feed.setConfirmingDeleteAll(true)}
      />
      <ConfirmDialog
        isOpen={feed.confirmingDeleteAll}
        title={t('deleteAllConfirmTitle')}
        message={
          hasActiveNotificationFilters(feed.filters)
            ? t('deleteAllConfirmMessageFiltered')
            : t('deleteAllConfirmMessageAll')
        }
        variant="danger"
        onConfirm={feed.confirmDeleteAll}
        onCancel={() => feed.setConfirmingDeleteAll(false)}
      />
    </Card>
  );
}

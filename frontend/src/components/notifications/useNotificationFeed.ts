'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { notificationsApi } from '@/lib/notifications';
import {
  NotificationFilters,
  NO_NOTIFICATION_FILTERS,
  matchesNotificationFilters,
} from '@/lib/notification-filters';
import { newClientId } from '@/lib/client-id';
import type { Notification } from '@/types/notification';

/**
 * Fired on `window` after a feed writes (read, dismiss, delete all), so every
 * other mounted feed -- the header bell and the Home page's notifications
 * section are two -- reads the list again instead of showing a row the other
 * one already read or removed. `detail` is the writer's own id, which it skips.
 */
export const NOTIFICATIONS_CHANGED_EVENT = 'monize:notifications-changed';

/** How long a dismissed row offers Undo before it collapses and is sent. */
const UNDO_WINDOW_MS = 5000;
/** The collapse animation, after which the row leaves the list. */
const COLLAPSE_MS = 300;

/**
 * The notification feed: the list, its filters and every action on it. Written
 * once so the header bell and the Home page's notifications section behave
 * identically (the same undo window, the same filtered "delete all").
 */
export function useNotificationFeed() {
  const t = useTranslations('notifications');
  const [feedId] = useState(() => newClientId());
  const [notifications, setAlerts] = useState<Notification[]>([]);
  // The feed is read on mount, so it starts out loading.
  const [isLoading, setIsLoading] = useState(true);
  const [dismissingIds, setDismissingIds] = useState<Set<string>>(new Set());
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<NotificationFilters>(NO_NOTIFICATION_FILTERS);
  const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false);
  const undoTimers = useRef<Map<string, NodeJS.Timeout>>(new Map());

  // The count is about every notification, not the filtered view.
  const unreadCount = notifications.filter((a) => !a.isRead && !dismissingIds.has(a.id)).length;
  const visibleNotifications = notifications.filter((a) => matchesNotificationFilters(a, filters));

  // The writes live in the inner `run`, so they happen after the request, not during the effect.
  const fetchAlerts = useCallback(() => {
    const run = async () => {
      try {
        const data = await notificationsApi.list();
        setAlerts(data);
      } catch {
        // Silently fail on notification fetch
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, []);

  useEffect(() => {
    fetchAlerts();
  }, [fetchAlerts]);

  const announceChange = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_CHANGED_EVENT, { detail: feedId }));
  }, [feedId]);

  useEffect(() => {
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail === feedId) return;
      fetchAlerts();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
  }, [feedId, fetchAlerts]);

  const markRead = async (notificationId: string) => {
    try {
      await notificationsApi.markRead(notificationId);
      setAlerts((prev) =>
        prev.map((a) => (a.id === notificationId ? { ...a, isRead: true } : a)),
      );
      announceChange();
    } catch {
      // Silently fail
    }
  };

  const markAllRead = async () => {
    try {
      await notificationsApi.markAllRead();
      setAlerts((prev) => prev.map((a) => ({ ...a, isRead: true })));
      announceChange();
    } catch {
      // Silently fail
    }
  };

  // Clean up timers on unmount
  useEffect(() => {
    const timers = undoTimers.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const dismiss = (notificationId: string) => {
    // Enter undo phase - show "Undo" in place of the notification content
    setDismissingIds((prev) => new Set(prev).add(notificationId));

    // After the undo window, start the collapse animation then remove
    const timer = setTimeout(() => {
      setDismissingIds((prev) => {
        const next = new Set(prev);
        next.delete(notificationId);
        return next;
      });
      setCollapsingIds((prev) => new Set(prev).add(notificationId));

      // After collapse animation completes, remove from array + API call.
      // Tracked under the same key, replacing the outer timer rather than
      // dropping it: the map is what unmount cleanup and "dismiss all" cancel
      // through, so an untracked timer ran on a torn-down component and sent a
      // dismiss for a row the bulk request had already covered.
      const collapse = setTimeout(() => {
        undoTimers.current.delete(notificationId);
        setCollapsingIds((prev) => {
          const next = new Set(prev);
          next.delete(notificationId);
          return next;
        });
        setAlerts((prev) => prev.filter((a) => a.id !== notificationId));
        notificationsApi
          .dismiss(notificationId)
          .then(announceChange)
          .catch(() => {});
      }, COLLAPSE_MS);
      undoTimers.current.set(notificationId, collapse);
    }, UNDO_WINDOW_MS);

    undoTimers.current.set(notificationId, timer);
  };

  const undoDismiss = (notificationId: string) => {
    const timer = undoTimers.current.get(notificationId);
    if (timer) {
      clearTimeout(timer);
      undoTimers.current.delete(notificationId);
    }
    setDismissingIds((prev) => {
      const next = new Set(prev);
      next.delete(notificationId);
      return next;
    });
  };

  /**
   * Dismiss everything matching the active filter, server-side. The filter
   * itself travels on the command, so it also reaches matching notifications beyond
   * the fetched window -- the toast reports the server's count, which can be
   * more than the rows that were on screen.
   */
  const confirmDeleteAll = async () => {
    setConfirmingDeleteAll(false);
    try {
      const { dismissed } = await notificationsApi.dismissAll({
        severity: filters.severity ?? undefined,
        category: filters.category ?? undefined,
      });
      const removed = notifications.filter((a) => matchesNotificationFilters(a, filters));
      for (const notification of removed) {
        const timer = undoTimers.current.get(notification.id);
        if (timer) {
          clearTimeout(timer);
          undoTimers.current.delete(notification.id);
        }
      }
      const removedIds = new Set(removed.map((a) => a.id));
      setDismissingIds((prev) => new Set([...prev].filter((id) => !removedIds.has(id))));
      setCollapsingIds((prev) => new Set([...prev].filter((id) => !removedIds.has(id))));
      setAlerts((prev) => prev.filter((a) => !matchesNotificationFilters(a, filters)));
      toast.success(t('deleted', { count: dismissed }));
      announceChange();
    } catch {
      toast.error(t('deleteFailed'));
    }
  };

  return {
    notifications,
    visibleNotifications,
    unreadCount,
    isLoading,
    dismissingIds,
    collapsingIds,
    filters,
    setFilters,
    confirmingDeleteAll,
    setConfirmingDeleteAll,
    markRead,
    markAllRead,
    dismiss,
    undoDismiss,
    confirmDeleteAll,
  };
}

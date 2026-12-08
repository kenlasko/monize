'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { notificationsApi } from '@/lib/notifications';
import { notificationPreferencesApi } from '@/lib/notification-preferences';
import type { NotificationCategory } from '@/types/notification';
import { publishNotificationsToShell, receivesNotificationsNatively } from '@/lib/shell';
import {
  bridgeIdentity,
  desktopMutedCategories,
  nextShellPollDelay,
  shellNotificationRows,
} from '@/lib/shell-notifications';
import { createLogger } from '@/lib/logger';

const logger = createLogger('ShellNotificationBridge');

/**
 * Feeds a native shell's notification bridge (`docs/frontend/shell-contract.md`,
 * "Native notifications"): while signed in, read the notification centre every
 * minute and hand the shell the unread rows; on sign-out, tell it nobody is.
 *
 * The page polls rather than the shell because the page holds the session:
 * these are the bell's own requests, through `apiClient` with its refresh and
 * CSRF handling, so the shell never touches a credential. The full list is
 * read, as the bell reads it, because that read is what materializes bill
 * reminders. Each poll also reads the notification matrix and leaves out the
 * categories whose Windows switch is off, so a change there applies within a
 * minute, and the administrator's instance switch: while that is off the
 * shell is handed no rows, so it raises nothing and closes what it showed.
 * Every read goes to the backend on this PC, never the internet. The shell decides what is new and keeps that across reloads; this
 * only reports what is there.
 *
 * Mounted once, in the authenticated shell; a no-op outside a shell that
 * receives notifications natively, so a browser makes no extra request.
 */
export function useShellNotificationBridge(): void {
  const enabled = receivesNotificationsNatively();
  const identity = useAuthStore((state) =>
    bridgeIdentity({
      hasHydrated: state._hasHydrated,
      isAuthenticated: state.isAuthenticated,
      userId: state.user?.id ?? null,
      actingAsUserId: state.actingAsUserId,
    }),
  );
  const t = useTranslations('notifications.native');
  // The copy follows the reader's language without restarting the poll.
  const copy = useRef<(key: string) => { title: string; body: string }>(() => ({
    title: '',
    body: '',
  }));
  useEffect(() => {
    copy.current = (key) => ({ title: t(`${key}.title`), body: t(`${key}.body`) });
  }, [t]);

  useEffect(() => {
    if (!enabled || identity === undefined) return;
    if (identity === null) {
      publishNotificationsToShell({ identity: null, rows: [] });
      return;
    }

    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The last matrix read that succeeded. A failed read keeps it rather than
    // dropping the filter, so a switched-off category does not start
    // interrupting because one request failed; before any read, nothing is off.
    let muted: ReadonlySet<NotificationCategory> = new Set();
    // The administrator's switch, kept across a failed read like the matrix.
    let instanceEnabled = true;

    const poll = async () => {
      try {
        const [notifications, preferences, channel] = await Promise.all([
          notificationsApi.list(),
          notificationPreferencesApi.list().catch((error) => {
            logger.debug('Could not read notification preferences for the shell', error);
            return null;
          }),
          notificationPreferencesApi.windowsChannel().catch((error) => {
            logger.debug('Could not read the Windows notifications switch', error);
            return null;
          }),
        ]);
        // Signed out or switched while the request was out: these rows are
        // the previous person's, and the next identity's effect publishes.
        if (cancelled) return;
        if (preferences !== null) muted = desktopMutedCategories(preferences);
        if (channel !== null) instanceEnabled = channel.enabled;
        publishNotificationsToShell({
          identity,
          rows: instanceEnabled
            ? shellNotificationRows(notifications, copy.current, muted)
            : [],
        });
        failures = 0;
      } catch (error) {
        failures += 1;
        logger.debug('Could not read notifications for the shell', error);
      }
      if (!cancelled) timer = setTimeout(() => void poll(), nextShellPollDelay(failures));
    };
    void poll();

    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [enabled, identity]);
}

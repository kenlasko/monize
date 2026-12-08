'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeftIcon, ArrowRightIcon } from '@heroicons/react/24/outline';
import { HOVER_TOOLBAR_BUTTON } from '@/components/ui/Card';

interface NavigationLike {
  canGoBack?: boolean;
  canGoForward?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

function windowNavigation(): NavigationLike | undefined {
  return (window as unknown as { navigation?: NavigationLike }).navigation;
}

/**
 * Whether the window has an earlier entry to return to. The Navigation API's
 * `canGoBack` is exact (Chromium, so the Electron shell has it); elsewhere
 * `history.length` is the best available proxy.
 */
export function canGoBack(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = windowNavigation();
  if (nav && typeof nav.canGoBack === 'boolean') return nav.canGoBack;
  return window.history.length > 1;
}

/**
 * Whether the window has a later entry to move forward to. Only the
 * Navigation API can tell; without it there is no way to know, so the
 * answer is no and the Forward button stays hidden.
 */
export function canGoForward(): boolean {
  if (typeof window === 'undefined') return false;
  return windowNavigation()?.canGoForward === true;
}

const HISTORY_BUTTON_CLASS = `mr-1 flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100 ${HOVER_TOOLBAR_BUTTON}`;

/** Fires when the current history entry changes, by link, Back or Forward. */
function subscribe(onChange: () => void): () => void {
  const nav = windowNavigation();
  nav?.addEventListener?.('currententrychange', onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    nav?.removeEventListener?.('currententrychange', onChange);
    window.removeEventListener('popstate', onChange);
  };
}

/**
 * Returns to the previous screen. The desktop app has no browser chrome, so
 * this is its only visible Back control; disabled on the first screen.
 */
export function BackButton() {
  const t = useTranslations('navigation');
  const router = useRouter();
  // Subscribing to the pathname re-renders on every route change, which
  // re-reads the snapshot even where the Navigation API is missing. The
  // server snapshot is disabled so the server and client markup agree.
  usePathname();
  const enabled = useSyncExternalStore(subscribe, canGoBack, () => false);

  return (
    <button
      type="button"
      onClick={() => router.back()}
      disabled={!enabled}
      aria-label={t('back')}
      title={t('back')}
      data-testid="header-back"
      className={`ui-header-back ${HISTORY_BUTTON_CLASS} disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-600 dark:disabled:hover:bg-transparent dark:disabled:hover:text-gray-300`}
    >
      <ArrowLeftIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/**
 * Moves forward to the screen that Back left. Drawn beside Back, and only
 * while there is somewhere to go: it is not rendered at all otherwise.
 */
export function ForwardButton() {
  const t = useTranslations('navigation');
  const router = useRouter();
  // Same reasons as BackButton: re-read on every route change, and absent
  // on the server so the markup agrees.
  usePathname();
  const enabled = useSyncExternalStore(subscribe, canGoForward, () => false);
  if (!enabled) return null;

  return (
    <button
      type="button"
      onClick={() => router.forward()}
      aria-label={t('forward')}
      title={t('forward')}
      data-testid="header-forward"
      className={`ui-header-forward ${HISTORY_BUTTON_CLASS}`}
    >
      <ArrowRightIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

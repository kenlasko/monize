'use client';


import { ReactNode, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { AppHeader } from './AppHeader';
import { DelegationBanner } from './DelegationBanner';
import { BackendDownBanner } from './BackendDownBanner';
import { DemoModeBanner } from './DemoModeBanner';
import { HttpWarningBanner } from './HttpWarningBanner';
import { SwipeIndicator } from './SwipeIndicator';
import { MobileTabBar } from './MobileTabBar';
import { PushEnableBanner } from './PushEnableBanner';
import { ShareStashSweeper } from '@/components/share/ShareStashSweeper';
import { UpdateAvailableBanner } from './UpdateAvailableBanner';
import { WeakJwtSecretBanner } from './WeakJwtSecretBanner';
import { AiChatBubble } from '@/components/ai/AiChatBubble';
import { HelpPanelLoader } from '@/components/help/HelpPanelLoader';
import { HelpSearchShortcut } from '@/components/help/HelpSearchShortcut';
import { CommandPaletteShortcut } from '@/components/command-palette/CommandPaletteShortcut';
import { KeyboardShortcutsHost } from '@/components/help/KeyboardShortcutsHost';
import { UnsplitCashLegHost } from '@/components/transactions/UnsplitCashLegHost';
import { useFilterPanelStore } from '@/store/filterPanelStore';
import { useHelpStore } from '@/store/helpStore';
import { useSwipeNavigation } from '@/hooks/useSwipeNavigation';
import { useScrollToTopOnNavigation } from '@/hooks/useScrollToTopOnNavigation';
import { usePushResumeOnSignIn } from '@/hooks/usePushResumeOnSignIn';
import { useShellNotificationBridge } from '@/hooks/useShellNotificationBridge';
import { cn } from '@/lib/utils';
import { renderForStyle, useUiStyle } from '@/hooks/useUiStyle';
import { SHELL_RAIL_VARIANTS, SHELL_STRIP_VARIANTS } from './variants/money-shell';
import { isPublicPath } from '@/lib/public-paths';

// Every public route draws its own sign-in-style screen and has no session, so
// none of them gets the app frame: the header and its widgets would ask for the
// signed-in user's data, and that 401 sends the visitor to /login (an emergency
// contact opening their claim link never reached the form). Two signed-in steps
// of the sign-in flow stand alone too.
const FRAMELESS_SIGNED_IN_ROUTES = ['/setup-2fa', '/change-password'];

function drawsNoAppFrame(pathname: string): boolean {
  return (
    isPublicPath(pathname) ||
    FRAMELESS_SIGNED_IN_ROUTES.some((r) => pathname === r || pathname.startsWith(r + '/'))
  );
}

interface SwipeShellProps {
  children: ReactNode;
  httpsHeadersActive?: boolean;
}

export function SwipeShell({ children, httpsHeadersActive = false }: SwipeShellProps) {
  const pathname = usePathname();
  const uiStyle = useUiStyle();
  const { contentRef, currentIndex, totalPages, isSwipePage } = useSwipeNavigation();
  // Land at the top of the page on forward tab/swipe navigation so the
  // title and action buttons are always in view. Back/Forward keep their
  // restored scroll position.
  useScrollToTopOnNavigation();
  // Push held across this account's own sign-out resumes here, whichever
  // sign-in path brought the reader in. A no-op without a held marker.
  usePushResumeOnSignIn();
  // The desktop app's native notifications: polls only inside a shell that
  // shows them, and tells it on sign-out (the sign-in pages mount this too).
  useShellNotificationBridge();

  const isAuthRoute = drawsNoAppFrame(pathname);

  // The help panel is not mounted on the sign-in screens, so an open (pinned)
  // panel must not wait there to reappear after the next sign-in.
  useEffect(() => {
    if (isAuthRoute) useHelpStore.getState().close();
  }, [isAuthRoute]);

  // Docked on a wide screen the help panel sits beside the page rather than
  // over it, so the page makes room for the panel's width, which the reader
  // can change. A dynamic width cannot be a Tailwind class, so the panel
  // publishes it as `--help-panel-width` on the root (`useHelpWidthVar`) and the
  // literal `xl:pr-(--help-panel-width)` reads it; this component measures
  // nothing and does not re-render while the panel is dragged. Narrower screens
  // leave the panel over the page, as the assistant sheet is.
  const helpDocked = useHelpStore((s) => s.open && !s.expanded);
  // The filter panel (`FilterPanel`, `w-94`) shares that edge and is never open
  // beside it. It exists to be used together with the list, so the page makes
  // room from `lg`, where it still keeps the width of a tablet. It hangs below
  // the app header, which stays as wide as the window (`AppHeader`).
  const filtersDocked = useFilterPanelStore((s) => s.open);

  if (isAuthRoute) {
    return (
      <>
        <HttpWarningBanner httpsHeadersActive={httpsHeadersActive} />
        <BackendDownBanner httpsHeadersActive={httpsHeadersActive} />
        {children}
      </>
    );
  }

  return (
    <div
      className={cn(
        'min-h-screen bg-gray-50 dark:bg-gray-900 overflow-x-clip',
        helpDocked && 'xl:pr-(--help-panel-width)',
        filtersDocked && 'lg:pr-94',
      )}
    >
      <AppHeader />
      {renderForStyle(uiStyle, SHELL_STRIP_VARIANTS, {})}
      <DelegationBanner />
      <HttpWarningBanner httpsHeadersActive={httpsHeadersActive} />
      <BackendDownBanner httpsHeadersActive={httpsHeadersActive} />
      <DemoModeBanner />
      <UpdateAvailableBanner />
      <WeakJwtSecretBanner />
      <PushEnableBanner />
      {/* Renders nothing: the stash lifetime sweep, all that is left of the
          share inbox banner that used to sit here. */}
      <ShareStashSweeper />
      <SwipeIndicator currentIndex={currentIndex} totalPages={totalPages} isSwipePage={isSwipePage} />
      {/* Keeps a page's last row clear of the fixed tab bar. */}
      <div ref={contentRef} className="pb-(--tab-bar-space)">
        {/* Always these two wrappers, so a change of UI style swaps only the
            rail slot (a pane in Money, nothing elsewhere) and never remounts
            the page. Money's sheet lays them side by side from xl. */}
        <div className="ui-shell-body">
          {renderForStyle(uiStyle, SHELL_RAIL_VARIANTS, {})}
          <div className="ui-shell-main">{children}</div>
        </div>
      </div>
      <MobileTabBar />
      <AiChatBubble />
      <HelpPanelLoader />
      <HelpSearchShortcut />
      <CommandPaletteShortcut />
      <KeyboardShortcutsHost />
      <UnsplitCashLegHost />
    </div>
  );
}

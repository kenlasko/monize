'use client';

import { ReactNode, useCallback, useContext, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { QuestionMarkCircleIcon } from '@heroicons/react/24/outline';
import { docsUrl, helpTarget, type DocsLink } from '@/lib/docs-links';
import { onHelpLinkClick, useHelpPrefetch } from '@/lib/help-open';
import { useHelpStore } from '@/store/helpStore';
import {
  CollapsingTitleContext,
  useCollapsingHeaderTitle,
} from '@/hooks/useCollapsingHeaderTitle';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import type { CollapsedHeaderSwitcher } from '@/store/mobileChromeStore';
import { useHasMobileTabBar } from '@/hooks/useIsMobile';
import { useScrolledPast } from '@/hooks/useScrolledPast';
import { FloatingPageBar } from '@/components/layout/FloatingPageBar';
import { FloatingAddButton } from '@/components/layout/FloatingAddButton';
import { PinnedFiltersButton } from '@/components/filters/PinnedFiltersButton';

interface PageHeaderProps {
  /** Page title */
  title: string;
  /** Optional subtitle/description */
  subtitle?: string;
  /**
   * A short line naming where the page sits ("TD Canada Trust · Chequing"),
   * printed above the title by the Folio and Pebble UI styles only. Standard
   * keeps it `hidden`, so passing one changes nothing there.
   */
  eyebrow?: string;
  /** Action buttons to render on the right side */
  actions?: ReactNode;
  /**
   * The page's "New ..." button, drawn after `actions`. Not drawn below `xl`,
   * where the mobile tab bar's add button runs the same action
   * (`useMobileAddAction`), so a phone does not spend a full-width row on it.
   */
  primaryAction?: ReactNode;
  /**
   * The guide's page for this feature, a key of `DOCS_LINKS`
   * (`@/lib/docs-links`). A click opens it in the help panel; a modified click
   * (new tab, copy link) goes to the same page on monize.net.
   */
  help?: DocsLink;
  /**
   * Keep the actions inline (on the same row as the title) on mobile instead
   * of stacking them full-width below it. Use for compact, icon-sized actions.
   */
  compactMobileActions?: boolean;
  /**
   * Optional leading element rendered to the left of the title (e.g. an
   * institution logo on account detail pages). Omitted by default.
   */
  icon?: ReactNode;
  /**
   * Optional element drawn on the title's line, after it (e.g. a status pill
   * on a detail page). Omitted by default.
   */
  titleAdornment?: ReactNode;
  /**
   * What the page is narrowed to, added after the title once it collapses
   * into the app header below `xl` ("Transactions - WS Chequing"). Not drawn
   * in the page's own heading.
   */
  collapsedContext?: string;
  /** A caret after `collapsedContext` in the app header that switches it. Memoize it. */
  collapsedSwitcher?: CollapsedHeaderSwitcher;
  /**
   * On a desktop, pin a bar with the section name and the page's "+" (the
   * action it registered with `useMobileAddAction`) to the top once the title
   * has scrolled away. On by default; a page that pins a richer bar of its own
   * (Investments, Transactions narrowed to one account) turns it off.
   */
  floatingBar?: boolean;
}

/**
 * Inline page header with title, subtitle, and action buttons.
 * Renders directly in the content area without a separate background bar.
 */
export function PageHeader({ title, subtitle, eyebrow, actions, primaryAction, help, compactMobileActions, icon, titleAdornment, collapsedContext, collapsedSwitcher, floatingBar = true }: PageHeaderProps) {
  const t = useTranslations('layout');
  // Below `xl` the title is drawn large and handed to the app header once it
  // scrolls away, unless something on the page collapses in its place.
  const collapses = useContext(CollapsingTitleContext);
  const titleRef = useCollapsingHeaderTitle<HTMLHeadingElement>(
    collapses ? { title, context: collapsedContext, switcher: collapsedSwitcher } : null,
  );
  // From `xl` up, where there is no tab bar and so no collapsed title, the
  // pinned bar takes the title's place once it has scrolled away.
  const hasMobileTabBar = useHasMobileTabBar();
  const pinsBar = floatingBar && !hasMobileTabBar;
  const [floatRef, titleScrolledAway] = useScrolledPast<HTMLHeadingElement>(pinsBar);
  // Both watchers on the one heading; stable, since both refs are.
  const headingRef = useCallback(
    (node: HTMLHeadingElement | null) => {
      titleRef(node);
      floatRef(node);
    },
    [titleRef, floatRef],
  );

  // Know whether the guide is bundled before the first click, so the click can
  // decide synchronously (see `onHelpLinkClick`).
  useHelpPrefetch(help !== undefined);

  // The search dialog's context: this screen's help page, while this header
  // is on screen. Cleared on unmount so leaving the page leaves no stale
  // context behind for the next screen to inherit.
  const contextSlug = help ? helpTarget(help).page : null;
  useEffect(() => {
    useHelpStore.getState().setContextPage(contextSlug);
    return () => {
      if (useHelpStore.getState().contextPage === contextSlug) {
        useHelpStore.getState().setContextPage(null);
      }
    };
  }, [contextSlug]);

  const hasActions = !!actions || !!primaryAction;
  const layoutClasses = hasActions
    ? compactMobileActions
      ? 'flex flex-row justify-between items-start sm:items-center gap-4'
      : 'flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4'
    : '';

  const titleBlock = (
    <div className="ui-page-heading">
      {eyebrow && <p className="ui-page-eyebrow hidden">{eyebrow}</p>}
      <div className="ui-page-title-row flex items-center gap-2">
        <h1
          ref={headingRef}
          className={`${
            collapses ? 'text-3xl' : 'text-2xl sm:text-3xl'
          } ui-page-title font-bold tracking-tight text-gray-900 dark:text-gray-100`}
        >
          {title}
        </h1>
        {titleAdornment}
        {help && (
            <span className="relative inline-flex items-center group/help">
              <a
                href={docsUrl(help)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => onHelpLinkClick(e, help)}
                {...tourAnchor(TOUR_ANCHORS.pageHelpButton)}
                className="text-gray-400 hover:text-blue-500 transition-colors"
                aria-label={t('pageHeader.helpAriaLabel')}
              >
                <QuestionMarkCircleIcon className="h-5 w-5" />
              </a>
              {/* Shown on hover and on keyboard focus at every width: help is
                  never hidden below a breakpoint. */}
              <span
                role="tooltip"
                className="pointer-events-none hidden group-hover/help:block group-focus-within/help:block absolute z-20 left-1/2 -translate-x-1/2 top-full mt-1 w-max max-w-56 whitespace-normal rounded-md bg-gray-900 dark:bg-gray-700 px-2.5 py-2 text-xs font-normal leading-snug text-white shadow-lg"
              >
                {t('pageHeader.helpTooltip')}
              </span>
            </span>
          )}
        </div>
      {subtitle && (
        <p className="ui-page-subtitle mt-0.5 text-sm sm:text-base text-gray-500 dark:text-gray-400">
          {subtitle}
        </p>
      )}
    </div>
  );

  const floating = pinsBar && (
    <FloatingPageBar visible={titleScrolledAway} testId="page-floating-bar">
      <div className="flex items-center justify-between gap-3 py-2">
        <p className="min-w-0 truncate text-base font-semibold text-gray-900 dark:text-gray-100">
          {title}
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <PinnedFiltersButton />
          <FloatingAddButton />
        </div>
      </div>
    </FloatingPageBar>
  );

  return (
    <>
    {floating}
    <div className={`ui-page-header ${layoutClasses} mb-6`}>
      {icon ? (
        <div className="flex items-center gap-3">
          {icon}
          {titleBlock}
        </div>
      ) : (
        titleBlock
      )}
      {hasActions && (
        <div
          className={`ui-page-actions ${
            // With nothing but the primary action, the whole row goes where it
            // goes, so a phone keeps no empty gap under the title.
            actions ? 'flex' : 'hidden xl:flex'
          } flex-wrap items-center gap-3 ${
            compactMobileActions
              ? 'w-auto'
              : 'w-full sm:w-auto [&>*]:w-full [&>*]:sm:w-auto'
          }`}
        >
          {actions}
          {primaryAction && <div className="hidden xl:contents">{primaryAction}</div>}
        </div>
      )}
    </div>
    </>
  );
}

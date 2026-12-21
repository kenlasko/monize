'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ArrowLeftIcon, ArrowRightIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { useCommandPaletteStore } from '@/store/commandPaletteStore';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import type { StyleVariants } from '@/hooks/useUiStyle';

/**
 * The app header's search slot and user button, per UI style. Every style's
 * search is the "search or jump to" field, which opens the command palette
 * (the same Ctrl/Cmd+K box, whose results include a transaction search);
 * Folio and Money draw a bordered box, Pebble a pill, and Standard a bare
 * magnifying glass that opens the same palette. The user button differs:
 * Standard keeps its settings gear, which `AppHeader` builds and hands over
 * unchanged, while Folio and Money show the reader's name and Pebble their
 * initial.
 *
 * Money adds two slots no other style fills: the Back and Forward buttons
 * beside the wordmark, and a Home tab at the head of the tabs, as Microsoft
 * Money's navigation bar had.
 */

/**
 * The guided tours' anchor for the search slot, spread on whichever trigger
 * the style draws, so a tour can point at search in every style.
 */
const HEADER_SEARCH_ANCHOR = tourAnchor(TOUR_ANCHORS.headerSearch);

/** The search slot takes no props: every style opens the same palette. */
export type HeaderSearchSlotProps = Record<never, never>;

/**
 * Standard's search is the magnifying glass alone: its nav links run on a
 * full-width row, and a labelled field made "Bills & Deposits" wrap onto two
 * lines. The label stays for a screen reader, and the palette it opens shows
 * the Ctrl/Cmd+K hint.
 */
function SearchIconTrigger() {
  const t = useTranslations('navigation');
  return (
    <button
      type="button"
      {...HEADER_SEARCH_ANCHOR}
      onClick={() => useCommandPaletteStore.getState().openPalette()}
      aria-keyshortcuts="Control+K Meta+K"
      className={`ui-search-trigger rounded-md p-2 text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100 ${HOVER_ROW_ON_PAGE} focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
    >
      <MagnifyingGlassIcon aria-hidden="true" className="h-5 w-5" />
      <span className="sr-only">{t('commandPalette.trigger')}</span>
    </button>
  );
}

/**
 * Folio and Pebble draw the "search or jump to" label only where the header
 * row has room for it: below md the right-hand controls already fill the row,
 * and from xl to 2xl the nav links compete for it (the same band where the
 * user's name is hidden in `AppHeader`). Elsewhere the label collapses to a
 * screen-reader-only name and the button is the magnifying glass alone.
 */
const PALETTE_LABEL_CLASS = 'whitespace-nowrap max-md:sr-only xl:max-2xl:sr-only';

function PaletteTrigger({ variant }: { variant: 'folio' | 'pebble' }) {
  const t = useTranslations('navigation');
  const tHelp = useTranslations('help');
  const pebble = variant === 'pebble';
  return (
    <button
      type="button"
      {...HEADER_SEARCH_ANCHOR}
      onClick={() => useCommandPaletteStore.getState().openPalette()}
      aria-keyshortcuts="Control+K Meta+K"
      className={
        pebble
          ? 'ui-search-trigger flex h-11 items-center gap-6 rounded-full bg-white pr-1.5 pl-4 text-sm text-gray-500 transition-colors hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 motion-reduce:transition-none max-2xl:pr-4 dark:bg-gray-800 dark:text-gray-400 dark:hover:text-gray-100'
          : 'ui-search-trigger flex h-10 items-center gap-6 rounded-(--ui-radius-control) border border-gray-200 bg-white px-3 text-sm text-gray-500 transition-colors hover:border-gray-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 motion-reduce:transition-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:border-gray-500'
      }
    >
      <span className="flex items-center gap-2">
        <MagnifyingGlassIcon aria-hidden="true" className="h-4 w-4 flex-shrink-0" />
        <span className={PALETTE_LABEL_CLASS}>{t('commandPalette.trigger')}</span>
      </span>
      <kbd
        aria-hidden="true"
        className={
          pebble
            ? 'hidden rounded-full bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-gray-900 2xl:inline dark:bg-gray-900 dark:text-gray-100'
            : 'hidden rounded-[3px] border border-gray-300 px-1.5 font-mono text-xs 2xl:inline dark:border-gray-600'
        }
      >
        {tHelp('shortcuts.paletteKeys')}
      </kbd>
    </button>
  );
}

export const HEADER_SEARCH_VARIANTS: StyleVariants<HeaderSearchSlotProps> = {
  standard: SearchIconTrigger,
  folio: () => <PaletteTrigger variant="folio" />,
  pebble: () => <PaletteTrigger variant="pebble" />,
  money: () => <PaletteTrigger variant="folio" />,
};

export interface HeaderUserSlotProps {
  /** The Standard header's settings button. */
  standard: ReactNode;
  /** The reader's first name, or their email. */
  name: string;
  /** On the settings page. */
  active: boolean;
  onOpen: () => void;
  /** The guided tour's anchor for Settings. */
  anchor: Record<string, string>;
}

function NameButton({ name, active, onOpen, anchor }: HeaderUserSlotProps) {
  const t = useTranslations('navigation');
  return (
    <button
      type="button"
      {...anchor}
      onClick={onOpen}
      aria-current={active ? 'page' : undefined}
      aria-label={t('accountButton', { name })}
      title={t('settings')}
      className="ui-nav-link flex h-10 items-center px-2 text-sm text-gray-900 max-sm:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-100"
    >
      {name}
    </button>
  );
}

function AvatarButton({ name, active, onOpen, anchor }: HeaderUserSlotProps) {
  const t = useTranslations('navigation');
  return (
    <button
      type="button"
      {...anchor}
      onClick={onOpen}
      aria-current={active ? 'page' : undefined}
      aria-label={t('accountButton', { name })}
      title={t('settings')}
      className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-gray-900 font-bold text-gray-50 max-sm:hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:bg-gray-100 dark:text-gray-900 dark:focus-visible:ring-offset-gray-900"
    >
      <span aria-hidden="true">{Array.from(name || '?')[0].toUpperCase()}</span>
    </button>
  );
}

export const HEADER_USER_VARIANTS: StyleVariants<HeaderUserSlotProps> = {
  standard: ({ standard }) => <>{standard}</>,
  folio: NameButton,
  pebble: AvatarButton,
  money: NameButton,
};

/** The history slot takes no props: it steps the browser's own history. */
export type HeaderHistorySlotProps = Record<never, never>;

const HISTORY_BUTTON_CLASS =
  'ui-money-history-btn inline-flex h-8 w-8 items-center justify-center rounded-(--ui-radius-control) focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/** Money's Back and Forward: the browser's history, one step each way. */
function HistoryButtons() {
  const t = useTranslations('navigation');
  const router = useRouter();
  return (
    <div className="ui-money-history hidden items-center gap-0.5 xl:ml-3 xl:flex">
      <button
        type="button"
        onClick={() => router.back()}
        aria-label={t('money.back')}
        title={t('money.back')}
        className={HISTORY_BUTTON_CLASS}
      >
        <ArrowLeftIcon aria-hidden="true" className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => router.forward()}
        aria-label={t('money.forward')}
        title={t('money.forward')}
        className={HISTORY_BUTTON_CLASS}
      >
        <ArrowRightIcon aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}

export const HEADER_HISTORY_VARIANTS: StyleVariants<HeaderHistorySlotProps> = {
  standard: () => null,
  money: HistoryButtons,
};

export interface HeaderHomeTabProps {
  /** On the dashboard. */
  active: boolean;
  onOpen: () => void;
}

/** Money's first tab: Home, the dashboard, which the other styles reach through the wordmark. */
function HomeTab({ active, onOpen }: HeaderHomeTabProps) {
  const t = useTranslations('navigation');
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'page' : undefined}
      className="ui-nav-link px-3 py-2 text-sm font-medium"
    >
      {t('home')}
    </button>
  );
}

export const HEADER_HOME_TAB_VARIANTS: StyleVariants<HeaderHomeTabProps> = {
  standard: () => null,
  money: HomeTab,
};

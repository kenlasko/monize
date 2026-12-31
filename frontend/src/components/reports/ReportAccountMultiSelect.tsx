'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BookmarkIcon } from '@heroicons/react/24/outline';
import { AccountPickerList } from '@/components/accounts/picker/AccountPickerList';
import { useAccountFacetText } from '@/components/accounts/picker/useAccountFacetText';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import { MultiSelect, type MultiSelectOption } from '@/components/ui/MultiSelect';
import type { AccountPick } from '@/hooks/useAccountPick';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  currentAccountChoice,
  followedFilter,
  isAccountRule,
  sameAccountChoice,
  sameAccountRule,
  type AccountChoice,
  type OfferedAccount,
} from '@/lib/account-choice';
import { NO_ACCOUNT_ID } from '@/lib/account-scope';
import { orderForPicker } from '@/lib/account-utils';
import type { Account } from '@/types/account';

// Rapid checkbox toggles (the typical multi-account selection flow) should
// collapse into a single reload once the user pauses. Without it, every
// checkbox click immediately re-renders the host report into its loading
// skeleton, unmounting this dropdown and forcing the user to re-open it for
// each account.
const ACCOUNT_DEBOUNCE_MS = 350;

/** Room for the picker's own line of criteria, the three tax choices beside each other included. */
const MENU_MIN_WIDTH = 368;

interface ReportAccountMultiSelectProps {
  /**
   * The choice and what it is offered over, from the hook that keeps it:
   * `usePersistedAccountFilter`, `useWidgetAccountPick` or `useFixedAccountPick`.
   */
  pick: AccountPick;
  className?: string;
  label?: string;
  /**
   * What the button is announced as: the `label` or "Filter by account" unless
   * given. `null` leaves it to the button's own text, which says what is chosen.
   */
  ariaLabel?: string | null;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  /** An account's text where its name alone is not enough: "US Savings (USD)", "Old Card (Closed)". */
  optionLabel?: (account: Account) => string;
  /** `caret` is the bare chevron beside text that already names the accounts. */
  variant?: 'field' | 'caret';
  /** Changed by a button that clears the accounts: a tick not told yet goes too. */
  resetKey?: number;
}

/** The account picker of every report, widget and page that covers several accounts. */
export function ReportAccountMultiSelect({
  pick,
  className = 'w-48',
  label,
  ariaLabel,
  placeholder,
  error,
  disabled,
  optionLabel,
  variant,
  resetKey,
}: ReportAccountMultiSelectProps) {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const accountIcon = useAccountPickerIcon();
  const { facetsText } = useAccountFacetText();
  const { offered } = pick;

  // Favourites first, in the user's own arrangement, then the rest
  // alphabetically -- the order every account picker uses
  // (`orderForPicker`). A pair's star lives on its primary row, as in the
  // account switcher, and the name sorted on is the one shown.
  const buildOptions = (entries: readonly OfferedAccount[]): MultiSelectOption[] => {
    const { favourites, rest } = orderForPicker(entries, ({ logical }) => ({
      isFavourite: logical.primary.isFavourite === true,
      favouriteSortOrder: logical.primary.favouriteSortOrder ?? 0,
      name: logical.displayName,
    }));
    return [...favourites, ...rest].map(({ id, account, logical }, index) => ({
      value: id,
      label: optionLabel?.(account) ?? logical.displayName,
      icon: accountIcon(logical.primary),
      // A rule between the favourites and the rest, when there are both.
      ...(index === favourites.length - 1 && rest.length > 0 ? { separatorAfter: true } : {}),
    }));
  };

  // Local draft so checkbox toggles render instantly and the dropdown stays
  // open while selecting. The host report (which reloads its data from this
  // selection) is only notified after the user pauses.
  const [draft, setDraft] = useState(pick.choice);
  const [synced, setSynced] = useState(pick.choice);
  // What the host was told last, until it hands that back.
  const [told, setTold] = useState<AccountChoice | null>(null);
  const [replaced, setReplaced] = useState(0);
  // Select All names no account, so the picker opened again would draw no tick.
  const [everyTicked, setEveryTicked] = useState(false);
  const [seenReset, setSeenReset] = useState(resetKey);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; next: AccountChoice } | null>(null);
  const tell = useRef(pick.onChange);
  useEffect(() => {
    tell.current = pick.onChange;
  }, [pick.onChange]);

  // Adopt external changes (e.g. a reset) without a setState-in-effect. A rule
  // the host only brought up to date leaves what the reader is changing it to,
  // and so does the host's answer to a tick: the next one may be made already.
  if (pick.choice !== synced && !sameAccountChoice(pick.choice, synced)) {
    setSynced(pick.choice);
    setTold(null);
    const answered = told !== null && sameAccountChoice(pick.choice, told);
    if (!answered && (draft === synced || !sameAccountRule(pick.choice, synced))) {
      setDraft(pick.choice);
      setEveryTicked(false);
      setReplaced((n) => n + 1);
    }
  }

  if (resetKey !== seenReset) {
    setSeenReset(resetKey);
    setTold(null);
    setDraft(pick.choice);
    setEveryTicked(false);
    setReplaced((n) => n + 1);
  }

  // Cancel any pending debounced notification when the parent replaces the
  // choice. Without it, a toggle made just before an external reset would
  // still fire its (now stale) onChange after the reset and clobber it.
  useEffect(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current = null;
  }, [replaced]);

  // Told on the way out rather than forgotten: a link followed, or a widget's
  // settings closed, straight after a tick.
  useEffect(
    () => () => {
      if (!pending.current) return;
      const { timer, next } = pending.current;
      clearTimeout(timer);
      pending.current = null;
      tell.current(next);
    },
    [],
  );

  const handleChoose = (next: AccountChoice, every = false) => {
    setDraft(next);
    setEveryTicked(every);
    // A field of a form: Save may be the next click.
    if (pick.fixed) {
      pick.onChange(next);
      return;
    }
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = {
      next,
      timer: setTimeout(() => {
        pending.current = null;
        setTold(next);
        tell.current(next);
      }, ACCOUNT_DEBOUNCE_MS),
    };
  };

  const { saved } = useSavedAccountFilters(draft.filterId !== undefined);
  const choice = useMemo(
    () => currentAccountChoice(draft, offered, saved),
    [draft, offered, saved],
  );
  const ticked = useMemo(
    () => choice.accountIds.filter((id) => id !== NO_ACCOUNT_ID),
    [choice],
  );

  // A saved filter reads by its name and criteria read as themselves, so the
  // trigger says what is covered and not only how many accounts that is.
  const inForce = followedFilter(choice, saved);
  const matchesNone = ticked.length === 0 && choice.accountIds.length > 0;
  const allText = placeholder ?? t('reportAccountMultiSelect.placeholder');
  const summary = inForce
    ? {
        text: inForce.name,
        icon: (
          <BookmarkIcon
            className="mr-1.5 h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400"
            aria-hidden="true"
          />
        ),
      }
    : matchesNone
      ? { text: tc('accountPicker.noAccounts') }
      : isAccountRule(choice) && choice.facets
        ? { text: facetsText(choice.facets) }
        : ticked.length === 0 && !pick.fixed
          ? // Every account is a choice, not a field left empty.
            { text: allText }
          : undefined;

  return (
    <div className={variant === 'caret' ? undefined : className}>
      <MultiSelect
        label={label}
        ariaLabel={
          ariaLabel === null ? undefined : (ariaLabel ?? label ?? t('reportAccountMultiSelect.ariaLabel'))
        }
        placeholder={allText}
        error={error}
        disabled={disabled}
        variant={variant}
        options={buildOptions(offered)}
        value={ticked}
        onChange={(accountIds) => handleChoose({ accountIds })}
        summary={summary}
        menuFitsOptions
        menuMinWidth={MENU_MIN_WIDTH}
        renderList={(list) => (
          <AccountPickerList
            list={list}
            pick={pick}
            choice={choice}
            everyTicked={everyTicked}
            buildOptions={buildOptions}
            onChoose={handleChoose}
          />
        )}
      />
    </div>
  );
}

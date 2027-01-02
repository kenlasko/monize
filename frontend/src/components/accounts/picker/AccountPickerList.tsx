'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon } from '@heroicons/react/20/solid';
import {
  MultiSelectList,
  type ListSearch,
  type MultiSelectListProps,
  type MultiSelectOption,
} from '@/components/ui/MultiSelectList';
import type { AccountPick } from '@/hooks/useAccountPick';
import { useSavedAccountFilters } from '@/hooks/useSavedAccountFilters';
import {
  currentAccountChoice,
  EVERY_ACCOUNT,
  facetCount,
  followedFilter,
  isAccountRule,
  matchingAccountIds,
  NO_FACETS,
  replacementFor,
  savedFilterSaying,
  savedFilterTicking,
  savedFromContent,
  saysTheSame,
  type AccountChoice,
  type AccountChoiceContent,
  type OfferedAccount,
} from '@/lib/account-choice';
import { hasAccountFacets, type AccountFacets } from '@/lib/account-scope';
import type { SavedFilter } from '@/lib/saved-filters';
import { cn } from '@/lib/utils';
import { accountCriteria } from './account-criteria';
import { AccountCriteriaChips } from './AccountCriteriaChips';
import { SaveAccountFilter, SavedAsAccountFilter } from './AccountFilterFoot';
import { SavedAccountFilterRows } from './SavedAccountFilterRows';

const NONE_SAVED: readonly SavedFilter[] = [];

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

const following = (row: SavedFilter): AccountChoice => ({ accountIds: [], filterId: row.id });

/**
 * The open account picker: the standard list, with the saved account filters
 * over the accounts and the criteria behind the word "Filter" until they are
 * called upon.
 *
 * Criteria are a rule: every account that matches is in, one opened later
 * included. Unticking one of them leaves the reader with a list of their own,
 * and ticking it again gives the rule back. In a `fixed` place, which cannot
 * hold a rule, they tick what matches now and the list is all that is kept.
 */
export function AccountPickerList({
  list,
  pick: { offered, fixed, partialDefault = false },
  choice,
  everyTicked,
  buildOptions,
  onChoose,
}: {
  /** What the dropdown would give the standard list. Its `value` is the ticked accounts. */
  list: MultiSelectListProps;
  pick: AccountPick;
  /** The choice as it stands on screen, brought up to date with its saved filter. */
  choice: AccountChoice;
  /** Select All was the last thing pressed: every box is drawn ticked while no account is named. */
  everyTicked: boolean;
  buildOptions: (offered: readonly OfferedAccount[]) => MultiSelectOption[];
  onChoose: (choice: AccountChoice, everyTicked?: boolean) => void;
}) {
  const t = useTranslations('common');
  const { saved, failed, available } = useSavedAccountFilters(true);
  const [unfolded, setUnfolded] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  // Criteria that shorten the list while the accounts under them are ticked by hand.
  const [narrowing, setNarrowing] = useState<AccountFacets>(NO_FACETS);

  // The one last put on, whose name "save" offers to replace once it is
  // changed. Never one the ticks only happen to match on their way elsewhere.
  const [changedFrom, setChangedFrom] = useState<SavedFilter | null>(null);
  // Ticks on screen that are not the choice: every box while no account is named
  // (which is every account), or none while the last choice still stands.
  const [unticked, setUnticked] = useState(false);
  const showsEvery = everyTicked && !isAccountRule(choice) && choice.accountIds.length === 0;
  // Ticks taken out since Select All; all of them put back mean every account again.
  const [fromEvery, setFromEvery] = useState(showsEvery);
  const facets = choice.facets ?? narrowing;
  const narrowed = hasAccountFacets(facets);
  const fromFilter = narrowed || choice.filterId !== undefined || changedFrom !== null;
  const showsNone =
    unticked &&
    fromFilter &&
    (isAccountRule(choice) || choice.accountIds.length > 0);
  const ticked = showsNone ? [] : showsEvery ? offered.map((entry) => entry.id) : list.value;
  const matching = narrowed ? matchingAccountIds({ accountIds: [], facets }, offered) : [];
  const everyMatch = narrowed && matching.length > 0 && sameSet(ticked, matching);
  const criteria = accountCriteria(offered, facets);

  /** What the picker says now, as a saved filter would say it. */
  const content: AccountChoiceContent = showsNone
    ? { accountIds: [] }
    : choice.facets || everyMatch
      ? { accountIds: [], facets }
      : { accountIds: showsEvery ? [] : ticked };
  const values = savedFromContent(content, offered);
  // A plain list does not say which filter it came from, so there it is the one
  // that ticks the same accounts, unless the criteria on screen say otherwise.
  const inForce = !fixed
    ? followedFilter(choice, saved)
    : narrowed
      ? savedFilterSaying(content, offered, saved, changedFrom?.id)
      : savedFilterTicking(ticked, offered, saved, changedFrom?.id);
  if (!fixed && inForce && inForce !== changedFrom) setChangedFrom(inForce);

  /**
   * What the reader spelled out, as the choice it makes. Put back to what the
   * filter last on says, it follows that one again; any other saved filter has
   * to be pressed, since it may name accounts this place does not show.
   */
  const choiceOf = (said: AccountChoiceContent): AccountChoice => {
    if (fixed) return said;
    const row = saved?.find((one) => one.id === changedFrom?.id);
    return row && saysTheSame(row, said, offered)
      ? currentAccountChoice(following(row), offered, [row])
      : currentAccountChoice(said, offered, null);
  };

  const choose = (next: AccountChoice, every = false) => {
    setUnticked(false);
    setNarrowing(NO_FACETS);
    setShowOthers(false);
    onChoose(next, every);
  };
  const clear = (every = false) => {
    setChangedFrom(null);
    setFromEvery(every);
    choose(EVERY_ACCOUNT, every);
  };
  // The accounts listed can be fewer than every account (closed ones, investment
  // accounts on some reports), so ticking them all would be a smaller figure
  // under a name that promises the whole.
  const listsAll = !narrowed || showOthers;
  const selectEvery = () => clear(true);

  const changeFacets = (next: AccountFacets, search: ListSearch) => {
    search.clear();
    setUnticked(false);
    setFromEvery(false);
    if (!hasAccountFacets(next)) {
      // Criteria that only shorten the list leave the ticks as they are.
      if (choice.facets) clear();
      else setNarrowing(NO_FACETS);
      return;
    }
    if (!fixed) {
      choose(choiceOf({ accountIds: [], facets: next }));
      return;
    }
    const ids = matchingAccountIds({ accountIds: [], facets: next }, offered);
    // With nothing to tick the ticks stay: none at all can mean every account.
    if (ids.length > 0) choose({ accountIds: ids });
    setNarrowing(next);
  };

  const changeTicks = (ids: string[]) => {
    if (ids.length === 0) {
      // A filter never turns into every account by its last match being unticked:
      // that is on the way to ticking another, and the last choice stands till then.
      if (fromFilter) setUnticked(true);
      else clear();
      return;
    }
    setUnticked(false);
    if (fromEvery && sameSet(ids, offered.map((entry) => entry.id))) {
      selectEvery();
      return;
    }
    if (!narrowed || !ids.every((id) => matching.includes(id))) {
      choose(choiceOf({ accountIds: ids }));
      return;
    }
    if (!fixed && sameSet(ids, matching)) {
      choose(choiceOf({ accountIds: [], facets }));
      return;
    }
    onChoose(choiceOf({ accountIds: ids }));
    setNarrowing(facets);
  };

  const applySaved = (row: SavedFilter) => {
    const next = currentAccountChoice(following(row), offered, [row]);
    setChangedFrom(row);
    setFromEvery(false);
    choose(fixed ? { accountIds: next.accountIds } : next);
  };

  const shown =
    narrowed && !showOthers
      ? buildOptions(offered.filter((entry) => matching.includes(entry.id)))
      : list.options;
  // A search looks at every account: one the criteria leave out is still the reader's.
  const searched =
    narrowed && !showOthers
      ? [
          ...shown,
          ...buildOptions(offered.filter((entry) => !matching.includes(entry.id))).map((option) => ({
            ...option,
            group: t('accountPicker.notInFilter'),
          })),
        ]
      : undefined;
  const others = offered.length - matching.length;
  const canSave =
    available &&
    !inForce &&
    (saved !== null || failed) &&
    (content.facets ? matching.length > 0 : content.accountIds.length > 1);
  const on = facetCount(facets);

  /** What the ticks mean, where the boxes alone do not say it. */
  const note = showsNone
    ? t('accountPicker.noneTicked')
    : showsEvery
      ? t('accountPicker.everyAccount')
      : !narrowed || showOthers || matching.length === 0
        ? null
        : !everyMatch
          ? t('accountPicker.onlyTicked')
          : fixed
            ? t('accountPicker.matchesNow')
            : t('accountPicker.everyMatch');

  // A control that goes as it is pressed ("Show the other accounts") leaves the
  // keyboard on the page, where Escape would reach a dialog around the picker.
  const insideRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    insideRef.current?.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true });
  });

  return (
    <MultiSelectList
      {...list}
      value={ticked}
      onSelectionChange={undefined}
      onChange={changeTicks}
      onClear={() => clear()}
      onSelectAll={!fixed && !partialDefault && listsAll ? selectEvery : undefined}
      options={shown}
      searchOptions={searched}
      noOptionsLabel={narrowed && matching.length === 0 ? t('accountPicker.noMatch') : undefined}
      action={
        criteria.length > 0 && (
          <button
            type="button"
            aria-expanded={unfolded}
            onClick={() => setUnfolded((was) => !was)}
            className={cn(
              'inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
              on > 0
                ? 'font-medium text-blue-700 dark:text-blue-300'
                : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-gray-100',
            )}
          >
            {on > 0 ? t('accountPicker.filterCount', { count: on }) : t('accountPicker.filter')}
            <ChevronDownIcon className={cn('h-4 w-4', unfolded && 'rotate-180')} aria-hidden="true" />
          </button>
        )
      }
      above={(search) => (
        // The list is as wide as its longest account name; a long filter name
        // or a line of criteria fits itself into that.
        <div ref={insideRef} className="-mt-1 w-0 min-w-full">
          {unfolded ? (
            <AccountCriteriaChips
              criteria={criteria}
              facets={facets}
              onChange={(next) => changeFacets(next, search)}
            />
          ) : (
            available && (
              <>
                {failed && (
                  <p role="alert" className="px-3 py-2 text-xs text-gray-600 dark:text-gray-300">
                    {t('savedFilters.loadFailed')}
                  </p>
                )}
                <SavedAccountFilterRows
                  rows={(saved ?? NONE_SAVED).filter((row) => search.matches(row.name))}
                  inForceId={inForce?.id}
                  offered={offered}
                  needsMatch={fixed}
                  onPress={(row) => {
                    search.clear();
                    // With nothing ticked, a press on it asks for its accounts back.
                    if (row.id === inForce?.id && !showsNone) clear();
                    else applySaved(row);
                  }}
                />
              </>
            )
          )}
          {/* Always there, so a change of what it says is announced. */}
          <p
            role="status"
            className={note === null || (search.text && !showsNone) ? 'sr-only' : 'px-3 pt-2 pb-1 text-xs text-gray-600 dark:text-gray-300'}
          >
            {search.text && !showsNone ? null : note}
          </p>
        </div>
      )}
      below={(search) =>
        narrowed &&
        !showOthers &&
        !search.text &&
        others > 0 && (
          <button
            type="button"
            onClick={() => setShowOthers(true)}
            className="mx-3 my-1.5 rounded text-left text-sm text-gray-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-300"
          >
            {t('accountPicker.showOthers', { count: others })}
          </button>
        )
      }
      foot={
        // As wide as the list, whatever the name in it.
        <div className="w-0 min-w-full shrink-0">
          {inForce ? (
            <SavedAsAccountFilter
              key={inForce.id}
              row={inForce}
              onDeleted={() => {
                if (fixed) return;
                const { filterId: _filterId, ...kept } = choice;
                // Nothing left of a list whose accounts are all gone but an empty
                // one, which is every account; the reference keeps it at none.
                onChoose(kept.facets || list.value.length > 0 ? kept : choice);
              }}
            />
          ) : (
            canSave && (
              <SaveAccountFilter
                // Other accounts than the ones being named: the form starts again.
                key={JSON.stringify(values)}
                className="shrink-0 border-t border-gray-200 dark:border-gray-700"
                values={values}
                saved={saved ?? NONE_SAVED}
                changedFrom={changedFrom ?? undefined}
                replacement={(row) =>
                  row.id === changedFrom?.id ? replacementFor(row, content, offered) : values
                }
                // A plain list stays as it was ticked: a filter names both halves of
                // a pair, and this place may have only one of them.
                onSaved={fixed ? setChangedFrom : applySaved}
              />
            )
          )}
        </div>
      }
    />
  );
}

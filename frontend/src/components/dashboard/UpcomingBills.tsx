'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import {
  addMonths,
  differenceInDays,
  startOfMonth,
  subMonths,
} from 'date-fns';
import { CalendarDaysIcon, ListBulletIcon } from '@heroicons/react/24/outline';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { Account } from '@/types/account';
import { parseLocalDate } from '@/lib/utils';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import {
  SCHEDULED_KIND_AMOUNT_CLASSES,
  occurrenceKind,
  type ScheduledKind,
} from '@/lib/scheduled-kind';
import {
  nextOccurrenceAutoPosts,
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
  occurrenceFollowsEstimate,
} from '@/lib/scheduled-effective-amount';
import { buildScheduledCalendarDays } from '@/lib/scheduled-calendar';
import { ScheduledCalendarGrid } from '@/components/bills/ScheduledCalendarGrid';
import { useReportData } from '@/hooks/useReportData';
import { useWidgetConfig } from '@/hooks/useWidgetConfig';
import { loadEveryFutureTransaction } from '@/lib/future-transactions';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { WidgetHeading } from './widget-meta';
import { WidgetSegmentedControl } from './WidgetSegmentedControl';
import { CARD_CLASS } from '@/components/ui/Card';
import { UPCOMING_BILLS_DEFAULT, UpcomingBillsConfig } from './widget-config';
import { alwaysListedIds, firstToOverdraw, projectOverdrafts } from './overdraft-projection';
import { buildUpcomingStrip, dueDatePattern, fitOccurrences, upcomingOccurrences } from './upcoming-occurrences';
import { renderForStyle, useUiStyle, type StyleVariants } from '@/hooks/useUiStyle';
import type { UpcomingBillRow, UpcomingBillsListProps } from './variants/upcoming-bills-view';
import { UpcomingBillsListStandard } from './variants/UpcomingBillsListStandard';
import { UpcomingBillsListFolio } from './variants/UpcomingBillsListFolio';
import { UpcomingBillsListPebble } from './variants/UpcomingBillsListPebble';

const WIDGET_ID = 'upcoming-bills';

const UPCOMING_LIST_VARIANTS: StyleVariants<UpcomingBillsListProps> = {
  standard: UpcomingBillsListStandard,
  folio: UpcomingBillsListFolio,
  pebble: UpcomingBillsListPebble,
};

interface UpcomingBillsProps {
  scheduledTransactions: ScheduledTransaction[];
  accounts: Account[];
  isLoading: boolean;
  maxItems: number;
  /** The scheduled transactions request failed; the list is then unknown, not empty. */
  error?: boolean;
  /** The accounts request failed: a different request, so a different message. */
  accountsError?: boolean;
}

export function UpcomingBills({ scheduledTransactions, accounts, isLoading, maxItems, error = false, accountsError = false }: UpcomingBillsProps) {
  const t = useTranslations('dashboard');
  const format = useFormatter();
  const uiStyle = useUiStyle();
  const router = useRouter();
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const formatChartDate = useChartDateFormat();
  const { config, updateConfig } = useWidgetConfig<UpcomingBillsConfig>(
    WIDGET_ID,
    UPCOMING_BILLS_DEFAULT,
  );
  // Which month the calendar is showing. A view position rather than a setting:
  // reopening the dashboard should land on the current month, not on whichever
  // month was last paged to.
  const financialToday = useFinancialToday();
  const [calendarMonth, setCalendarMonth] = useState(() => startOfMonth(parseLocalDate(financialToday)));

  const today = useMemo(() => parseLocalDate(financialToday), [financialToday]);
  const accountMap = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);

  // The transactions already entered for a later day. The balance leaves them
  // out, and a warning that names a day needs them on theirs. Loaded once the
  // dashboard's own data has, and again with every new set of balances or a new
  // day, so the balances and the rows come from the same moment.
  const {
    data,
    dataKey,
    error: futureError,
  } = useReportData(
    () => (isLoading ? Promise.resolve(null) : loadEveryFutureTransaction()),
    [isLoading, accounts, financialToday],
    { requestKey: financialToday },
  );
  // `null` until they are known: a failed load is not an account without any,
  // and yesterday's rows are not today's.
  const futureRows = futureError || dataKey !== financialToday ? null : data;

  // The projection comes before the list because it adds to it: a bill that
  // takes its account below zero is listed before its reminder window opens.
  const { overdrafts, unchecked } = useMemo(
    () => projectOverdrafts(scheduledTransactions, accountMap, today, futureRows),
    [scheduledTransactions, accountMap, today, futureRows],
  );
  const alwaysListed = useMemo(
    () => alwaysListedIds(scheduledTransactions, overdrafts, today),
    [scheduledTransactions, overdrafts, today],
  );

  // Active bills, deposits, transfers and reminders. Under `dueSoon` the list is
  // what is overdue, what has entered its own reminder window, and what overdraws
  // an account; under `all` it is every active schedule's next occurrence,
  // however far off.
  const showAll = config.scope === 'all';
  const upcomingItems = useMemo(
    () => upcomingOccurrences(scheduledTransactions, today, showAll, alwaysListed),
    [scheduledTransactions, today, showAll, alwaysListed],
  );

  // The two weeks from today as the Folio and Pebble styles draw them: the
  // same scoped occurrences as the list, placed on their own due dates.
  const strip = useMemo(() => buildUpcomingStrip(upcomingItems, today), [upcomingItems, today]);

  const isOverdue = (dateStr: string) => {
    const date = parseLocalDate(dateStr);
    return date < today;
  };

  const getDueDateLabel = (dateStr: string) => {
    const date = parseLocalDate(dateStr);
    const days = differenceInDays(date, today);
    if (days < 0) return t('upcomingBills.overdue');
    if (days === 0) return t('upcomingBills.today');
    if (days === 1) return t('upcomingBills.tomorrow');
    if (days <= 14) return t('upcomingBills.daysUntil', { count: days });
    return formatDate(dateStr);
  };

  const getDueDateColour = (dateStr: string) => {
    const date = parseLocalDate(dateStr);
    const days = differenceInDays(date, today);
    if (days <= 0) return 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/30';
    if (days <= 2) return 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-900/30';
    return 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30';
  };

  // The amount this occurrence would post TODAY, from the server's
  // effective-amount contract -- `null` when it cannot be determined (issue
  // #1247). Never `nextOverride?.amount ?? amount`: for an FX-sensitive schedule
  // that scalar was written at an older rate, which is how this widget came to
  // disagree with the cash-flow forecast about the same bill.
  const getEffective = (item: ScheduledTransaction) =>
    nextOccurrenceEffectiveAmount(item);

  const getItemType = (item: ScheduledTransaction): ScheduledKind =>
    occurrenceKind(getEffective(item), item);

  const getTypeBadge = (type: ScheduledKind) => {
    switch (type) {
      case 'bill':
        return <span className="px-1.5 py-0.5 bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 text-xs rounded font-medium">{t('upcomingBills.typeBadge.bill')}</span>;
      case 'deposit':
        return <span className="px-1.5 py-0.5 bg-green-50 text-green-600 dark:bg-green-900/30 dark:text-green-400 text-xs rounded font-medium">{t('upcomingBills.typeBadge.deposit')}</span>;
      case 'transfer':
        return <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 text-xs rounded font-medium">{t('upcomingBills.typeBadge.transfer')}</span>;
      case 'reminder':
        return <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 text-xs rounded font-medium">{t('upcomingBills.typeBadge.reminder')}</span>;
      case 'unknown':
        // The server could not derive which way this occurrence goes, so the
        // badge says that rather than picking a colour: red would read as money
        // out and green as money in (issue #1247 re-audit).
        return <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 text-xs rounded font-medium">{t('upcomingBills.typeBadge.unknown')}</span>;
    }
  };

  const getAmountDisplay = (item: ScheduledTransaction) => {
    const effective = getEffective(item);
    const type = getItemType(item);
    // A reminder carries no sign: its amount is a placeholder the user will fill
    // in when the real one arrives, so it is neither money out nor money in.
    const sign = type === 'bill' ? '-' : type === 'deposit' ? '+' : '';
    return {
      text:
        effective.amount === null
          ? null
          : `${sign}${formatCurrency(Math.abs(effective.amount), effective.currencyCode)}`,
      className: SCHEDULED_KIND_AMOUNT_CLASSES[type],
    };
  };

  // Which account the occurrence overdraws, by how much and when. An overdue one
  // has no day to name: it moves the money when it is posted.
  const getOverdraftNotes = (item: ScheduledTransaction, dueDate: string): string[] =>
    (overdrafts.get(item.id) ?? []).map(({ name, currencyCode, balance }) => {
      const values = { account: name, balance: formatCurrency(balance, currencyCode) };
      return isOverdue(dueDate)
        ? t('upcomingBills.overdraftWhenPosted', values)
        : t('upcomingBills.overdraftOn', { ...values, date: formatChartDate(dueDate, dueDatePattern(dueDate, today)) });
    });

  const goToPost = (id: string) => {
    router.push(`/bills?postBillId=${encodeURIComponent(id)}`);
  };

  const sectionTitle = t('upcomingBills.title');

  // The calendar draws from the same filtered set as the list, so switching
  // views never changes which schedules are in scope -- only how they are laid
  // out. A month with nothing in it is still a month, so the calendar has no
  // empty state of its own.
  const calendarDays = buildScheduledCalendarDays(upcomingItems, calendarMonth);

  // Scope and view on one row: the view switch is icons so both fit beside the
  // heading on a phone instead of the second one wrapping to its own line. The
  // labels stay as the accessible name and the tooltip.
  //
  // On a phone the row takes the header's own line (`w-full sm:w-auto`, the
  // toolbar convention) and holds its two ends apart: scope against the left
  // edge, view against the right. Not `sm:ml-auto` on the view switch -- the
  // two groups are one row here, not a toolbar's leading and trailing groups,
  // and the scope pair must stay left whichever line the row lands on.
  const viewControls = (
    <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start">
      <WidgetSegmentedControl
        value={config.scope}
        onChange={(scope) => updateConfig({ scope })}
        options={[
          { value: 'dueSoon', label: t('upcomingBills.scope.dueSoon') },
          { value: 'all', label: t('upcomingBills.scope.all') },
        ]}
      />
      <WidgetSegmentedControl
        value={config.view}
        onChange={(view) => updateConfig({ view })}
        ariaLabel={t('upcomingBills.viewLabel')}
        options={[
          {
            value: 'list',
            label: t('upcomingBills.viewList'),
            icon: <ListBulletIcon className="w-4 h-4" aria-hidden="true" />,
          },
          {
            value: 'calendar',
            label: t('upcomingBills.viewCalendar'),
            icon: <CalendarDaysIcon className="w-4 h-4" aria-hidden="true" />,
          },
        ]}
      />
    </div>
  );

  // Until the rows arrive a bill may yet turn out to overdraw its account: the
  // list shows what it has, but does not say that nothing is upcoming.
  const futurePending = futureRows === null && !futureError;

  if (isLoading || (futurePending && unchecked.length > 0 && upcomingItems.length === 0)) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        <WidgetHeading id="upcoming-bills" href="/bills" className="mb-4">
          {sectionTitle}
        </WidgetHeading>
        <div className="animate-pulse skeleton-shimmer space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-gray-200 dark:bg-gray-700 rounded" />
          ))}
        </div>
      </div>
    );
  }

  if (error || accountsError) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        <WidgetHeading id="upcoming-bills" href="/bills" className="mb-4">
          {sectionTitle}
        </WidgetHeading>
        <p role="alert" className="text-gray-500 dark:text-gray-400 text-sm">
          {accountsError ? t('accountsLoadFailed') : t('upcomingBills.loadFailed')}
        </p>
      </div>
    );
  }

  // A missing warning reads as "covered", so an account whose later transactions
  // failed to load is named.
  const uncheckedNote = futureError && unchecked.length > 0 && (
    <p role="alert" className="mt-3 text-xs text-gray-500 dark:text-gray-400">
      {t('upcomingBills.overdraftUnchecked', { accounts: format.list(unchecked, { type: 'conjunction' }) })}
    </p>
  );

  if (upcomingItems.length === 0) {
    return (
      <div className={`${CARD_CLASS} p-3 sm:p-6`}>
        {/* The controls stay on screen: a scope that emptied the list is the
            most likely reason it is empty, and the way back out of it. */}
        <div className="ui-widget-head flex flex-wrap items-start justify-between gap-2 mb-4">
          <WidgetHeading id="upcoming-bills" href="/bills">
            {sectionTitle}
          </WidgetHeading>
          {viewControls}
        </div>
        <p className="text-gray-500 dark:text-gray-400 text-sm">
          {showAll ? t('upcomingBills.emptyAll') : t('upcomingBills.empty')}
        </p>
        {uncheckedNote}
      </div>
    );
  }

  // This widget lists occurrences and nothing else: the summed "Total due" row
  // went in #1264 and "Total incoming" followed it, so no figure here stands for
  // more than the one occurrence printed beside it. Do not reintroduce a summary
  // row -- a per-row amount needs no completeness flag, no cross-currency
  // conversion and no subtotal marking, which is why the widget no longer reads
  // exchange rates at all.
  const visibleItems = fitOccurrences(
    upcomingItems,
    maxItems,
    firstToOverdraw(upcomingItems, overdrafts, alwaysListed),
  );
  const hiddenCount = upcomingItems.length - visibleItems.length;
  const visibleRows: UpcomingBillRow[] = visibleItems.map((item) => {
    const dueDate = nextOccurrenceDueDate(item);
    const amountDisplay = getAmountDisplay(item);
    const type = getItemType(item);
    return {
      id: item.id,
      name: item.name,
      payee: item.payeeName || item.payee?.name || null,
      dueDate,
      overdue: isOverdue(dueDate),
      dueLabel: getDueDateLabel(dueDate),
      dueClass: getDueDateColour(dueDate),
      kind: type,
      typeBadge: getTypeBadge(type),
      amountText: amountDisplay.text,
      amountClass: amountDisplay.className,
      manual: !nextOccurrenceAutoPosts(item),
      estimated: occurrenceFollowsEstimate(item, item.nextOverride),
      overdraftNotes: getOverdraftNotes(item, dueDate),
    };
  });

  return (
    <div className={`${CARD_CLASS} p-3 sm:p-6`}>
      <div className="ui-widget-head flex flex-wrap items-start justify-between gap-2 mb-4">
        <WidgetHeading id="upcoming-bills" href="/bills">
          {sectionTitle}
        </WidgetHeading>
        {viewControls}
      </div>
      {config.view === 'calendar' ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setCalendarMonth((month) => subMonths(month, 1))}
              aria-label={t('upcomingBills.previousMonth')}
              className="rounded-md px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
            >
              {'<'}
            </button>
            <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {formatChartDate(calendarMonth, 'MMMM yyyy')}
            </span>
            <button
              type="button"
              onClick={() => setCalendarMonth((month) => addMonths(month, 1))}
              aria-label={t('upcomingBills.nextMonth')}
              className="rounded-md px-2 py-1 text-sm text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700"
            >
              {'>'}
            </button>
          </div>
          <ScheduledCalendarGrid
            days={calendarDays}
            onSelect={(item) => goToPost(item.id)}
            maxChipsPerDay={2}
            dayMinHeightClass="min-h-[64px]"
          />
        </div>
      ) : (
        renderForStyle(uiStyle, UPCOMING_LIST_VARIANTS, {
          rows: visibleRows,
          hiddenCount,
          strip,
          onOpen: goToPost,
          onShowAll: () => router.push('/bills'),
        })
      )}
      {uncheckedNote}
    </div>
  );
}

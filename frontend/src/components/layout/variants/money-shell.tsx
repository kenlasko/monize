'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { startNewTransaction, useCommandPaletteStore } from '@/store/commandPaletteStore';
import { useMobileAddActionStore } from '@/store/mobileAddActionStore';
import { useHelpMenuEntries } from '@/hooks/useHelpMenuEntries';
import { useVisibleNavLinks } from '@/hooks/useVisibleNavLinks';
import type { StyleVariants } from '@/hooks/useUiStyle';
import { ADMIN_LINKS } from '@/lib/nav-links';
import { isNavSectionActive } from '@/lib/nav-section';
import { moneyCanReconcile, moneySectionLinks } from '@/lib/money-sections';
import { moneyRelatedReports } from '@/lib/money-related-reports';

/**
 * The Money UI style's frame around every page: the section strip under the
 * header's tabs and the task rail down the left edge, after Microsoft Money's
 * navigation bar and its "Common tasks" pane. Both are drawn from `xl`, where
 * the header shows its tabs; below that the tab bar and drawer navigate, as
 * they do in every style.
 *
 * Neither holds data of its own. The strip lists routes the header already
 * offers (`useVisibleNavLinks`), and the rail's tasks are the page's own
 * "new" action (`useMobileAddActionStore`, the same one the tab bar's add
 * button runs), the command palette, the built-in reports that read what the
 * page shows (`moneyRelatedReports`, where Reports is one of the reader's
 * pages), and the Help menu's entries.
 */

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

/** The strip under the tabs: the lit section's pages, the current one marked. */
function MoneySectionStrip() {
  const t = useTranslations('navigation');
  const pathname = usePathname();
  const user = useAuthStore((s) => s.user);
  const { isDelegateView, visibleNavLinks, visibleToolsLinks, visibleAiLinks, showAiMenu } =
    useVisibleNavLinks();
  const links = moneySectionLinks({
    pathname,
    navLinks: visibleNavLinks,
    groups: [
      visibleToolsLinks,
      showAiMenu ? visibleAiLinks : [],
      !isDelegateView && user?.role === 'admin' ? ADMIN_LINKS : [],
    ],
    canReconcile: moneyCanReconcile(isDelegateView, visibleNavLinks),
  });

  return (
    <nav
      aria-label={t('money.sectionPages')}
      className="ui-money-strip hidden min-h-7 flex-wrap items-center gap-x-1 px-4 sm:px-6 lg:px-12 xl:flex"
    >
      {links.map((link) => {
        const current = isNavSectionActive(pathname, link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={current ? 'page' : undefined}
            className={`ui-money-strip-link px-2.5 py-1 text-[0.8125rem] ${FOCUS_RING}`}
          >
            {t(link.labelKey)}
          </Link>
        );
      })}
    </nav>
  );
}

interface RailTask {
  key: string;
  label: string;
  run?: () => void;
  href?: string;
}

function RailGroup({ id, heading, tasks }: { id: string; heading: string; tasks: RailTask[] }) {
  if (tasks.length === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col">
      <h2 id={id} className="ui-money-rail-head px-3 pt-2 pb-1 text-[0.8125rem] font-bold">
        {heading}
      </h2>
      <ul className="flex flex-col">
        {tasks.map((task) => (
          <li key={task.key}>
            {task.href ? (
              <Link href={task.href} className={`ui-money-rail-link block px-3 py-0.5 text-[0.8125rem] ${FOCUS_RING}`}>
                {task.label}
              </Link>
            ) : (
              <button
                type="button"
                onClick={task.run}
                className={`ui-money-rail-link block w-full px-3 py-0.5 text-left text-[0.8125rem] ${FOCUS_RING}`}
              >
                {task.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The left pane: this page's common tasks, the reports related to it, then
 * what to learn about it.
 */
function MoneyTaskRail() {
  const t = useTranslations('navigation');
  // Report titles from `reportNames`, the shell's slice of the `reports`
  // catalog (client-messages.ts).
  const tReportNames = useTranslations('reportNames');
  const router = useRouter();
  const pathname = usePathname();
  const action = useMobileAddActionStore((s) => s.action);
  const { isDelegateView, visibleNavLinks, visibleToolsLinks } = useVisibleNavLinks();
  const help = useHelpMenuEntries();

  const canEnterTransactions = visibleNavLinks.some((l) => l.href === '/transactions');
  const choices = action?.choices?.() ?? null;
  const pageTasks: RailTask[] = choices
    ? choices.map((choice) => ({ key: `add-${choice.key}`, label: choice.taskLabel ?? choice.label, run: choice.run }))
    : action
      ? [{ key: 'add', label: action.label, run: action.run }]
      : canEnterTransactions
        ? [
            {
              key: 'newTransaction',
              label: t('commandPalette.newTransaction'),
              run: () => startNewTransaction(pathname, router.push),
            },
          ]
        : [];

  // Microsoft Money's register offered its bills beside the new-transaction
  // task; here that is the Transactions page, and only where Bills &
  // Deposits is one of the reader's pages.
  const billsTasks: RailTask[] =
    pathname.startsWith('/transactions') && visibleNavLinks.some((l) => l.href === '/bills')
      ? [{ key: 'bills', label: t('money.recordOrPayBills'), href: '/bills' }]
      : [];

  const commonTasks: RailTask[] = [
    ...pageTasks,
    ...billsTasks,
    {
      key: 'find',
      label: t('money.find'),
      run: () => useCommandPaletteStore.getState().openPalette(),
    },
    ...(moneyCanReconcile(isDelegateView, visibleNavLinks)
      ? [{ key: 'reconcile', label: t('money.balanceAccount'), href: '/reconcile' }]
      : []),
    ...(visibleToolsLinks.some((l) => l.href === '/import')
      ? [{ key: 'import', label: t('money.importStatement'), href: '/import' }]
      : []),
  ];

  // Microsoft Money listed a screen's reports under its tasks. A delegate
  // without the Reports page is offered none.
  const relatedReports: RailTask[] = visibleNavLinks.some((l) => l.href === '/reports')
    ? moneyRelatedReports(pathname).map((id) => ({
        key: `report-${id}`,
        label: tReportNames(id),
        href: `/reports/${id}`,
      }))
    : [];

  const learnTasks: RailTask[] = [
    ...(help.helpForPage ? [help.helpForPage] : []),
    ...help.actions,
  ].map(({ key, label, onClick }) => ({ key: `help-${key}`, label, run: onClick }));

  return (
    <aside
      aria-label={t('money.railLabel')}
      className="ui-money-rail hidden w-52 shrink-0 flex-col gap-2 pt-1 pb-6 xl:flex"
    >
      <RailGroup id="money-rail-tasks" heading={t('money.commonTasks')} tasks={commonTasks} />
      <RailGroup id="money-rail-reports" heading={t('money.relatedReports')} tasks={relatedReports} />
      <RailGroup id="money-rail-learn" heading={t('money.learnAbout')} tasks={learnTasks} />
    </aside>
  );
}

export type ShellStripSlotProps = Record<never, never>;

/** The strip under the header; nothing in the styles without one. */
export const SHELL_STRIP_VARIANTS: StyleVariants<ShellStripSlotProps> = {
  standard: () => null,
  money: MoneySectionStrip,
};

export type ShellRailSlotProps = Record<never, never>;

/**
 * The pane before the page body; nothing in the styles without one. The
 * shell always draws `ui-shell-body` > [this slot, `ui-shell-main`], so a
 * change of style swaps only this slot and the page itself never remounts.
 */
export const SHELL_RAIL_VARIANTS: StyleVariants<ShellRailSlotProps> = {
  standard: () => null,
  money: MoneyTaskRail,
};

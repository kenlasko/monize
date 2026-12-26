'use client';

import type { FxConversion } from '@/lib/fx-conversion';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useOnUndoRedo } from '@/hooks/useOnUndoRedo';
import { useOnAiAction } from '@/hooks/useOnAiAction';
import { useRereadOnVisible } from '@/hooks/useRereadOnVisible';
import { Button } from '@/components/ui/Button';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';

import { AccountList } from '@/components/accounts/AccountList';
import { AccountFormModal } from '@/components/accounts/AccountFormModal';
import { accountsApi } from '@/lib/accounts';
import { investmentsApi } from '@/lib/investments';
import { institutionsApi } from '@/lib/institutions';
import { countLogicalAccounts } from '@/lib/account-utils';
import {
  holdingsValuationIncomplete,
  incompleteHoldingAccountIds as incompleteHoldingAccountIdsOf,
} from '@/lib/logical-accounts';
import { Account, isOwedBalance } from '@/types/account';
import { Institution } from '@/types/institution';
import { PortfolioValuation } from '@/types/investment';
import { PageLayout } from '@/components/layout/PageLayout';
import { PageHeader } from '@/components/layout/PageHeader';
import { SummaryCard, SummaryIcons } from '@/components/ui/SummaryCard';
import { CollapsibleSummary } from '@/components/ui/CollapsibleSummary';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { sumProvisionalCounts } from '@/lib/provisional-amount';
import { MoneyFigure } from '@/components/ui/MoneyFigure';
import { AccountsSummary } from '@/components/accounts/variants/AccountsSummary';
import { NetWorthBackdrop } from '@/components/accounts/NetWorthBackdrop';
import { sumConverted, combineTotals } from '@/lib/currency-total';
import { getDecimalPlacesForCurrency } from '@/lib/format';
import { accountCarriesBalance } from '@/lib/account-carries-balance';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CARD_CLASS } from '@/components/ui/Card';
import { useFormModal } from '@/hooks/useFormModal';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { createLogger } from '@/lib/logger';
import { showErrorToast } from '@/lib/errors';
import { useMobileAddAction } from '@/store/mobileAddActionStore';
import { forgetPageSnapshot, readPageSnapshot, writePageSnapshot } from '@/lib/page-snapshot';
import { useRetainScrollPosition } from '@/hooks/useRetainScrollPosition';

const logger = createLogger('Accounts');

/** Where this browser remembers whether the summary cards are folded. */
const SUMMARY_COLLAPSED_KEY = 'accounts.summary.collapsed';

/** What the page last drew, so a return draws it at once (`page-snapshot.ts`). */
const ACCOUNTS_SNAPSHOT_KEY = 'accounts';
interface AccountsSnapshot {
  accounts: Account[];
  institutions: Institution[];
  portfolioValuation: PortfolioValuation | null;
  portfolioFailed: boolean;
}

export default function AccountsPage() {
  return (
    <ProtectedRoute>
      <AccountsContent />
    </ProtectedRoute>
  );
}

function AccountsContent() {
  const t = useTranslations('accounts');
  // The page's last successful answer, read once: drawn at once on a return,
  // while the mount load below replaces it with the current one.
  const [snapshot] = useState(() => readPageSnapshot<AccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY));
  const [accounts, setAccounts] = useState<Account[]>(snapshot?.accounts ?? []);
  const [institutions, setInstitutions] = useState<Institution[]>(snapshot?.institutions ?? []);
  const [portfolioValuation, setPortfolioValuation] = useState<PortfolioValuation | null>(
    snapshot?.portfolioValuation ?? null,
  );
  // A failed portfolio request is not an empty portfolio. Kept apart so a
  // brokerage account's market value reads as unknown rather than zero -- the
  // page used to drop 100,000 of holdings out of Assets and Net Worth silently.
  const [portfolioFailed, setPortfolioFailed] = useState(snapshot?.portfolioFailed ?? false);
  // The spinner is for a page with nothing to draw yet; a load behind data
  // already on screen only marks the list busy.
  const [isLoading, setIsLoading] = useState(snapshot === undefined);
  const [isRefreshing, setIsRefreshing] = useState(snapshot !== undefined);
  // Bumped with every reload after a write, so the net worth history behind
  // the summary is asked again with the balances the figure over it shows.
  const [backdropRefreshKey, setBackdropRefreshKey] = useState(0);
  const [summaryCollapsed, setSummaryCollapsed] = useLocalStorage<boolean>(
    SUMMARY_COLLAPSED_KEY,
    false,
  );
  const formModal = useFormModal<Account>();
  const { openCreate, openEdit } = formModal;
  const { convertToDefault, conversionToDefault, defaultCurrency } = useExchangeRates();
  const { formatCurrency } = useNumberFormat();

  // "Latest load started wins": a reload after a write supersedes a load still
  // in flight, whose late answer must not overwrite the newer one.
  const loadSeq = useRef(0);

  // The mount load: the state already says loading (or refreshing).
  const fetchAccounts = useCallback(() => {
    // Writes live in `run` so they land after the request, not during the effect.
    const run = async () => {
      const seq = ++loadSeq.current;
      try {
        const [data, portfolio, insts] = await Promise.all([
          accountsApi.getAll(true),
          // The valuation, not the summary: this page shows values and
          // holdings only, and the summary's since-inception returns walk
          // every calendar day of the portfolio's history, which held the
          // whole list back for seconds on a first load (issue #3109).
          investmentsApi
            .getPortfolioValuation()
            .then((valuation) => ({ ok: true as const, valuation }))
            .catch(() => ({ ok: false as const, valuation: null })),
          institutionsApi
            .getAll()
            .then((list) => ({ ok: true as const, list }))
            .catch(() => ({ ok: false as const, list: [] as Institution[] })),
        ]);
        if (seq !== loadSeq.current) return;
        setAccounts(data);
        setPortfolioValuation(portfolio.valuation);
        setPortfolioFailed(!portfolio.ok);
        setInstitutions(insts.list);
        // Institutions that failed are drawn without their logos this visit,
        // but not kept as "no institutions" for the next one. A failed
        // portfolio is kept: `portfolioFailed` draws it as unknown, not zero.
        if (insts.ok) {
          writePageSnapshot<AccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY, {
            accounts: data,
            institutions: insts.list,
            portfolioValuation: portfolio.valuation,
            portfolioFailed: !portfolio.ok,
          });
        } else {
          forgetPageSnapshot(ACCOUNTS_SNAPSHOT_KEY);
        }
      } catch (error) {
        if (seq !== loadSeq.current) return;
        showErrorToast(error, t('toast.loadFailed'));
        logger.error(error);
      } finally {
        if (seq === loadSeq.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    };
    return run();
  }, [t]);

  // A reload after a write (a save, a close, an undo, an AI action) keeps the
  // list on screen and swaps the new figures in when they land, so the reader
  // keeps their place in it.
  const loadAccounts = useCallback(() => {
    setIsRefreshing(true);
    setBackdropRefreshKey((key) => key + 1);
    return fetchAccounts();
  }, [fetchAccounts]);

  useEffect(() => {
    fetchAccounts();
  }, [fetchAccounts]);

  useOnUndoRedo(loadAccounts);
  // An AI write can change account balances (e.g. a transaction created from
  // the chat bubble), so refresh the same way as an undo/redo.
  useOnAiAction(loadAccounts);

  // The list's balances and reconcile figures (Last Reconciled, Unreconciled)
  // also move on writes this tab never saw: a reconcile or a status change in
  // another tab or on another device. Re-read the list, past its cache, when
  // the page is shown again; quietly, keeping what is on screen if the request
  // fails. `visibilitychange` and `focus` both fire on one return, so a
  // re-read already running absorbs the second.
  const refreshInFlight = useRef(false);
  const refreshAccountList = useCallback(() => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    accountsApi
      .getAllFresh(true)
      .then((fresh) => {
        setAccounts(fresh);
        const last = readPageSnapshot<AccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY);
        if (last) writePageSnapshot<AccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY, { ...last, accounts: fresh });
      })
      .catch((error) => logger.error(error))
      .finally(() => {
        refreshInFlight.current = false;
      });
  }, []);
  useRereadOnVisible(refreshAccountList);

  // Build a map of brokerage account ID -> market value of holdings only.
  // Cash balance is tracked separately via the linked INVESTMENT_CASH account
  // to avoid double-counting in the net worth summary.
  const brokerageMarketValues = useMemo(() => {
    const map = new Map<string, number>();
    if (!portfolioValuation) return map;
    for (const accountHoldings of portfolioValuation.holdingsByAccount) {
      // Unrounded where the server sends it, so the totals that add accounts
      // are read once (INV-REPORT-005); every cell rounds it as it formats.
      map.set(
        accountHoldings.accountId,
        accountHoldings.unroundedMarketValue ?? accountHoldings.totalMarketValue,
      );
    }
    return map;
  }, [portfolioValuation]);

  // How many holdings each account could not be priced. A market value missing
  // a component is a subtotal, so the row for such an account shows no total
  // rather than the cash half alone.
  const unpricedHoldingCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!portfolioValuation) return map;
    for (const accountHoldings of portfolioValuation.holdingsByAccount) {
      map.set(accountHoldings.accountId, accountHoldings.unpricedHoldingsCount ?? 0);
    }
    return map;
  }, [portfolioValuation]);

  // How many positions each account holds, by quantity rather than value: a
  // holding priced at zero still stays in a closed account, so the close
  // dialog reads this count.
  const heldPositionCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!portfolioValuation) return map;
    for (const accountHoldings of portfolioValuation.holdingsByAccount) {
      // No list means no count: the row then falls back to the value test.
      if (!Array.isArray(accountHoldings.holdings)) continue;
      map.set(
        accountHoldings.accountId,
        accountHoldings.holdings.filter((h) => Number(h.quantity) !== 0).length,
      );
    }
    return map;
  }, [portfolioValuation]);

  // Which accounts' valuation is a subtotal for ANY cause. `unpricedHoldingsCount`
  // sees a missing price only; `valuationComplete === false` also covers a missing
  // exchange rate with every price present, so the gate reads both.
  const incompleteHoldingAccountIds = useMemo(
    () => incompleteHoldingAccountIdsOf(portfolioValuation?.holdingsByAccount),
    [portfolioValuation],
  );

  /**
   * The balance an account contributes, or `null` when it is not known.
   *
   * A brokerage account's contribution is its holdings' market value, which
   * comes from the portfolio valuation. When that request failed the value is
   * unknown -- `?? 0` used to drop the whole position out of the totals without
   * a trace. A brokerage account genuinely absent from a *successful* valuation
   * holds no positions, which is a real zero.
   */
  const contributedBalance = (a: Account): number | null => {
    if (a.accountSubType === 'INVESTMENT_BROKERAGE') {
      // Unknown when the valuation failed, and a subtotal when some holdings
      // could not be priced -- either way not a measured figure, matching the
      // account row, which shows an unknown marker in both cases.
      if (
        portfolioFailed ||
        holdingsValuationIncomplete(a.id, unpricedHoldingCounts, incompleteHoldingAccountIds)
      ) {
        return null;
      }
      return brokerageMarketValues.get(a.id) ?? 0;
    }
    return (Number(a.currentBalance) || 0) + (Number(a.futureTransactionsSum) || 0);
  };

  const summary = useMemo(() => {
    const activeAccounts = accounts.filter((a) => !a.isClosed);
    // The money cards sum every account whose balance still counts: the open
    // ones and a closed account left holding a balance (`accountCarriesBalance`)
    // or securities (a brokerage's own balance is always zero, so its
    // contribution is asked; an unknown one marks the total partial), which the server's net worth counts too. An account the user excluded
    // from net worth contributes to none of the three money cards.
    // Assets - Liabilities is the Net Worth card beside them, so dropping the
    // account from one and not the others would leave the row unable to add
    // up -- and the server's net worth series applies the same predicate to
    // both sides (net-worth.service.ts's `exclude_from_net_worth = false`),
    // which is what "it excludes it elsewhere" refers to. The account count is
    // a count of accounts, not of money, so it stays over every active account.
    // A joint account carries the grantee's own overlay in this same field,
    // so no separate branch is needed for it.
    const countedAccounts = accounts.filter(
      (a) =>
        !a.excludeFromNetWorth &&
        (accountCarriesBalance(a) || contributedBalance(a) !== 0),
    );
    // The side follows what the balance is, not only the type: a liability in
    // credit is held, as the server's net worth series has it.
    const owed = (a: Account) => isOwedBalance(a.accountType, contributedBalance(a));
    const assets = countedAccounts.filter((a) => !owed(a));
    const liabilities = countedAccounts.filter(owed);

    // An account whose contribution is unknown -- a brokerage whose valuation
    // failed -- has no currency to name, so it is excluded by count and kept
    // apart from the missing-rate path (which names currencies). Feeding it
    // through sumConverted as NaN would misreport it as a missing rate for its
    // own currency, including a nonsensical "no rate for USD" when that is the
    // display currency.
    const sumSide = (
      accts: Account[],
      convert: (amount: number, currency: string) => FxConversion | null,
    ) => {
      // Compute each contribution once (a brokerage lookup + balance arithmetic)
      // rather than in both the filter and the amount accessor.
      const contributions = accts.map((a) => ({ account: a, value: contributedBalance(a) }));
      const known = contributions.filter((c): c is { account: Account; value: number } => c.value !== null);
      const unknownCount = contributions.length - known.length;
      // Rounded once, at the places the cards show the reporting currency in.
      const converted = sumConverted(
        known,
        (c) => c.value,
        (c) => c.account.currencyCode,
        convert,
        getDecimalPlacesForCurrency(defaultCurrency),
      );
      return { ...converted, excludedCount: converted.excludedCount + unknownCount };
    };

    // Each balance folded exactly from its amount and rate (INV-REPORT-005).
    const totalAssets = sumSide(assets, conversionToDefault);
    const totalLiabilities = sumSide(liabilities, (amount, currency) =>
      conversionToDefault(Math.abs(amount), currency),
    );
    // Net worth inherits the incompleteness of both sides: a hole in either
    // makes the difference partial too.
    // The two sides' exact sums, netted and rounded once: the difference of
    // their two readings can sit a unit off it.
    const totalBalance = combineTotals([totalAssets, totalLiabilities], [1, -1]);

    // The estimates inside each card: every counted account's balance is in
    // its side's figure, so its provisional count is too (a mark, never a gap).
    const assetsProvisionalCount = sumProvisionalCounts(assets);
    const liabilitiesProvisionalCount = sumProvisionalCounts(liabilities);

    return {
      totalBalance,
      totalAssets,
      totalLiabilities,
      provisional: {
        netWorth: assetsProvisionalCount + liabilitiesProvisionalCount,
        assets: assetsProvisionalCount,
        liabilities: liabilitiesProvisionalCount,
      },
      accountCount: countLogicalAccounts(activeAccounts),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, brokerageMarketValues, unpricedHoldingCounts, incompleteHoldingAccountIds, portfolioFailed, conversionToDefault, defaultCurrency]);

  // Back to the list puts the reader where they left it.
  useRetainScrollPosition(!isLoading);

  useMobileAddAction(t('page.newAccount'), openCreate, {
    tourAnchor: TOUR_ANCHORS.accountsAddButton,
  });

  return (
    <PageLayout>
      <main className="px-(--page-gutter) pt-6 pb-8">
        <PageHeader
          title={t('page.title')}
          eyebrow={t('page.eyebrow')}
          subtitle={t('page.subtitle')}
          help='accounts'
          primaryAction={
            <Button
              {...tourAnchor(TOUR_ANCHORS.accountsAddButton)}
              onClick={openCreate}
            >
              {t('page.newAccount')}
            </Button>
          }
        />
        {/* Summary Cards, behind a fold this browser remembers */}
        <CollapsibleSummary
          title={t('page.summary.title')}
          showLabel={t('page.summary.show')}
          hideLabel={t('page.summary.hide')}
          collapsed={summaryCollapsed}
          onToggle={() => setSummaryCollapsed(!summaryCollapsed)}
        >
          <AccountsSummary
            accountCount={summary.accountCount}
            netWorthNegative={summary.totalBalance.excludedCount === 0 && summary.totalBalance.value < 0}
            labels={{
              accounts: t('page.summary.totalActiveAccounts'),
              netWorth: t('page.summary.netWorth'),
              assets: t('page.summary.totalAssets'),
              liabilities: t('page.summary.totalLiabilities'),
            }}
            // The net worth's whole history, faintly behind the headline in
            // the Folio and Pebble styles.
            netWorthBackdrop={<NetWorthBackdrop refreshKey={backdropRefreshKey} />}
            netWorth={
              <PartialTotal total={summary.totalBalance} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.netWorth}>
                <MoneyFigure amount={summary.totalBalance.value} currencyCode={defaultCurrency} display />
              </PartialTotal>
            }
            assets={
              <PartialTotal total={summary.totalAssets} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.assets}>
                <MoneyFigure amount={summary.totalAssets.value} currencyCode={defaultCurrency} display />
              </PartialTotal>
            }
            liabilities={
              <PartialTotal total={summary.totalLiabilities} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.liabilities}>
                <MoneyFigure amount={summary.totalLiabilities.value} currencyCode={defaultCurrency} display />
              </PartialTotal>
            }
          >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
              <SummaryCard
                label={t('page.summary.totalActiveAccounts')}
                value={summary.accountCount}
                icon={SummaryIcons.accounts}
              />
              <SummaryCard
                label={t('page.summary.netWorth')}
                value={
                  <PartialTotal total={summary.totalBalance} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.netWorth}>
                    {formatCurrency(summary.totalBalance.value, defaultCurrency)}
                  </PartialTotal>
                }
                icon={SummaryIcons.money}
                valueColor={
                  // A partial net worth has an uncertain sign -- an excluded account
                  // could flip it -- so it is left neutral rather than asserting a
                  // red/blue the subtotal cannot vouch for.
                  summary.totalBalance.excludedCount > 0
                    ? 'default'
                    : summary.totalBalance.value >= 0
                      ? 'blue'
                      : 'red'
                }
              />
              <SummaryCard
                label={t('page.summary.totalAssets')}
                value={
                  <PartialTotal total={summary.totalAssets} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.assets}>
                    {formatCurrency(summary.totalAssets.value, defaultCurrency)}
                  </PartialTotal>
                }
                icon={SummaryIcons.checkmark}
                valueColor="green"
              />
              <SummaryCard
                label={t('page.summary.totalLiabilities')}
                value={
                  <PartialTotal total={summary.totalLiabilities} displayCurrency={defaultCurrency} provisionalCount={summary.provisional.liabilities}>
                    {formatCurrency(summary.totalLiabilities.value, defaultCurrency)}
                  </PartialTotal>
                }
                icon={SummaryIcons.cross}
                valueColor="red"
              />
            </div>
          </AccountsSummary>
        </CollapsibleSummary>

        {/* Form Modal */}
        <AccountFormModal formModal={formModal} onSaved={loadAccounts} />

        {/* Accounts List */}
        <div className={`${CARD_CLASS} overflow-hidden`} aria-busy={isLoading || isRefreshing}>
          {isLoading ? (
            <LoadingSpinner text={t('page.loadingAccounts')} />
          ) : (
            <AccountList accounts={accounts} institutions={institutions} brokerageMarketValues={brokerageMarketValues} unpricedHoldingCounts={unpricedHoldingCounts} incompleteHoldingAccountIds={incompleteHoldingAccountIds} heldPositionCounts={heldPositionCounts} portfolioFailed={portfolioFailed} defaultCurrency={defaultCurrency} convertToDefault={convertToDefault} conversionToDefault={conversionToDefault} onEdit={openEdit} onRefresh={loadAccounts} />
          )}
        </div>
      </main>
    </PageLayout>
  );
}

'use client';

import React, { useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { RowActions } from '@/components/ui/row-actions/RowActions';
import { InvestmentTransaction } from '@/types/investment';
import { TransactionStatus } from '@/types/transaction';
import { HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import { INTERACTIVE_ROW_FOCUS_CLASS, activateOnKey } from '@/components/ui/interactive-row';
import { StatusCellButton } from '@/components/transactions/StatusCellButton';
import type { LongPressRowHandlers } from '@/hooks/useLongPress';
import type { HideableColumn } from '@/lib/hidden-columns';
import {
  previousDay,
  registerGroupLabel,
} from '@/components/transactions/register-style-data';
import { InvestmentChargePills } from '@/components/investments/InvestmentChargePills';
import { actionMovesShares } from '@/lib/investment-actions';
import {
  buildInvestmentTxActions,
  InvestmentPriceValue,
  InvestmentSharesValue,
  InvestmentTotalValue,
  useInvestmentActionInfo,
  type InvestmentActionInfo,
} from '@/components/investments/InvestmentTransactionListParts';
import { usePebbleFirstBlockOffset } from '@/components/transactions/variants/PebbleInspectorFrame';
import { InvestmentPebbleInspector } from './InvestmentPebbleInspector';
import { SecurityAvatar } from './SecurityAvatar';

type FormatCurrency = (amount: number, currencyCode?: string, fractionDigits?: number) => string;

export interface InvestmentPebbleRegisterProps {
  /**
   * In the server's order: by date unless the reader sorted by another column,
   * when consecutive rows of one date still share a block.
   */
  transactions: InvestmentTransaction[];
  /** The user's own calendar day (`useFinancialToday`). */
  today: string;
  /** The first row dated today or earlier; the Today divider goes before it. */
  futureBoundaryIndex: number;
  accountMap: ReadonlyMap<string, string>;
  defaultCurrency: string;
  formatCurrency: FormatCurrency;
  formatQuantity: (value: number) => string;
  /**
   * The list's long-press handlers: a click inspects the trade where the
   * sidebar is shown and edits it elsewhere; a long press opens the sheet.
   */
  getRowHandlers: (tx: InvestmentTransaction) => LongPressRowHandlers;
  onEdit?: (tx: InvestmentTransaction) => void;
  onDuplicate?: (tx: InvestmentTransaction) => void;
  /** Opens the list's delete confirmation. */
  onDeleteClick: (tx: InvestmentTransaction) => void;
  /** This surface offers row actions; the row then draws them, as the tier row's Actions cell does. */
  hasActions: boolean;
  /** This surface deletes trades, so the sidebar offers Delete. */
  canDelete: boolean;
  /**
   * The selected-trade sidebar is shown (from `lg`, issue #2903). A click and
   * Enter then select the row for it, and the row's own action buttons give
   * way to the sidebar's, as the cash register's Pebble rows do.
   */
  inspectorVisible: boolean;
  /** The selected trade; the first row when none is, or the selected one left the page. */
  inspectedId: string | null;
  /** Selects a trade for the sidebar (Enter on a row; a click goes through `getRowHandlers`). */
  onInspect: (tx: InvestmentTransaction) => void;
  onCycleStatus: (tx: InvestmentTransaction) => void;
  /** The register's hidden columns; each is absent from the row too. */
  hidden: ReadonlySet<HideableColumn<'investmentRegister'>>;
  /** Shown in place of the blocks when a filter left no rows. */
  emptyText: React.ReactNode;
  /** The register's sort chips, above the blocks, where the surface sorts. */
  sortStrip?: React.ReactNode;
}

interface PebbleTradeRowProps {
  tx: InvestmentTransaction;
  actionInfo: InvestmentActionInfo;
  accountName: string | undefined;
  isFuture: boolean;
  /** The row is the sidebar's: drawn on the inked fill, as the cash register's selected row is. */
  inspected: boolean;
  p: InvestmentPebbleRegisterProps;
  actionLabels: { edit: string; duplicate: string; delete: string };
}

/**
 * One trade. It shows the figures the tier row shows, through the same three
 * renderers, so a SPLIT's ratio, an unpriced row and a redemption's total read
 * the same in every layout.
 *
 * Where the sidebar is shown (from `lg`, issue #2903) a click and Enter
 * select the trade for it, as the cash register's Pebble row does, and the
 * sidebar carries Edit, Duplicate and Delete. Below `lg` there is no sidebar:
 * a click edits the trade, as the tier row does, and the row keeps the tier
 * row's Edit, Duplicate and Delete buttons, the one pointer- and
 * keyboard-reachable way to them besides the long-press sheet.
 */
function PebbleTradeRow({ tx, actionInfo, accountName, isFuture, inspected, p, actionLabels }: PebbleTradeRowProps) {
  const isVoid = tx.status === TransactionStatus.VOID;
  const voidText = isVoid ? 'line-through' : '';
  const isVisible = (id: string) => !(p.hidden as ReadonlySet<string>).has(id);
  const symbol = tx.security?.symbol;
  const { onEdit, onInspect } = p;
  const activate = p.inspectorVisible ? () => onInspect(tx) : onEdit ? () => onEdit(tx) : null;
  // On the inked fill every text takes the row's own colour, dimmed for the
  // secondary lines, rather than a tone chosen for a white row.
  const muted = inspected ? 'opacity-70' : 'text-gray-500 dark:text-gray-400';
  // "<shares> @ <price>" reads as a trade at a per-share price, which only a
  // row that moved shares at a price is. A cash distribution moves no shares
  // and its `price` field holds the amount paid, already the row's total, so
  // it shows neither (issue #2902), and nor does an other expense or an option
  // event, which move none either; a SPLIT records a ratio and no price, so
  // it shows the ratio alone.
  const shareless = !actionMovesShares(tx.action);
  const showShares = isVisible('shares') && !shareless;
  const showPrice = isVisible('price') && !shareless && tx.action !== 'SPLIT';
  return (
    <li
      data-testid="pebble-trade-row"
      {...p.getRowHandlers(tx)}
      tabIndex={activate ? 0 : undefined}
      aria-current={inspected ? 'true' : undefined}
      onKeyDown={
        activate
          ? (e) => {
              // A key on the status button is the button's, not the row's.
              if (e.target !== e.currentTarget) return;
              activateOnKey(activate)(e);
            }
          : undefined
      }
      className={`ui-pebble-row flex items-center gap-3 sm:gap-3.5 min-h-[60px] px-3 sm:px-3.5 py-2 rounded-2xl select-none touch-manipulation border-t border-gray-100 first:border-t-0 dark:border-gray-800 ${inspected ? 'bg-gray-900 text-gray-50 dark:bg-gray-100 dark:text-gray-900' : HOVER_ROW_ON_PAGE} ${activate ? `cursor-pointer ${INTERACTIVE_ROW_FOCUS_CLASS}` : ''} ${isVoid ? 'opacity-50' : ''} ${isFuture && !isVoid ? 'opacity-60' : ''}`}
    >
      <SecurityAvatar symbol={symbol} onInk={inspected} />
      <span className="min-w-0 flex-1 sm:flex-[3_1_0%]">
        <span className="flex items-baseline gap-2 min-w-0">
          <span className={`truncate font-semibold text-[15px] ${inspected ? '' : 'text-gray-900 dark:text-gray-100'} ${voidText}`}>
            {symbol || '-'}
          </span>
          <span className={`min-w-0 truncate text-sm font-medium ${inspected ? 'opacity-80' : actionInfo.color}`}>
            {actionInfo.label}
          </span>
        </span>
        {tx.security?.name && (
          <span className={`block truncate text-xs ${muted}`} title={tx.security.name}>
            {tx.security.name}
          </span>
        )}
        <InvestmentChargePills tx={tx} formatCurrency={p.formatCurrency} className="mt-0.5" />
        {/* Phones put the status under the name, as the cash register's
            Pebble row does: the same tappable control, never the row's click. */}
        {isVisible('status') && (
          <span className="sm:hidden block -ml-1 [&>button]:text-xs [&>button]:px-2">
            <StatusCellButton status={tx.status} dense={false} onInk={inspected} onCycle={() => p.onCycleStatus(tx)} disabled={tx.account?.isClosed === true} />
          </span>
        )}
      </span>
      {(showShares || showPrice) && (
        <span className={`hidden md:flex flex-col items-end shrink-0 text-sm ${muted} ${voidText}`}>
          <span className="whitespace-nowrap">
            {showShares && (
              <span>
                <InvestmentSharesValue tx={tx} formatQuantity={p.formatQuantity} />
              </span>
            )}
            {showShares && showPrice && <span className="mx-1">@</span>}
            {showPrice && (
              <span>
                <InvestmentPriceValue tx={tx} formatCurrency={p.formatCurrency} defaultCurrency={p.defaultCurrency} />
              </span>
            )}
          </span>
        </span>
      )}
      {/* The sidebar beside the list from `lg` names the account, so the row
          leaves it out until `xl` gives the columns room again. */}
      <span className={`hidden xl:block min-w-0 xl:flex-[2_1_0%] truncate text-sm ${muted}`} title={accountName}>
        {accountName || '-'}
      </span>
      {isVisible('status') && (
        <span className="hidden sm:flex shrink-0 w-24 justify-start">
          <StatusCellButton status={tx.status} dense={false} onInk={inspected} onCycle={() => p.onCycleStatus(tx)} disabled={tx.account?.isClosed === true} />
        </span>
      )}
      <span className={`shrink-0 text-right font-semibold text-[15px] sm:min-w-28 whitespace-nowrap ${inspected ? '' : 'text-gray-900 dark:text-gray-100'} ${voidText}`}>
        <InvestmentTotalValue tx={tx} formatCurrency={p.formatCurrency} defaultCurrency={p.defaultCurrency} />
      </span>
      {p.hasActions && !p.inspectorVisible && (
        <span className="hidden sm:flex shrink-0" onClick={(e) => e.stopPropagation()}>
          <RowActions
            actions={buildInvestmentTxActions(tx, actionLabels, {
              onEdit: p.onEdit,
              onDuplicate: p.onDuplicate,
              onDeleteClick: p.onDeleteClick,
            })}
            density="compact"
          />
        </span>
      )}
    </li>
  );
}

/**
 * The brokerage register in the Pebble UI style (issue #2510): trades grouped
 * by day in white blocks under a Today / Yesterday / date title, a round
 * avatar per security and the total large on the right, as the cash
 * register's `PebbleRegister` draws its rows.
 *
 * The day title carries the date alone. A trade register has no running
 * balance, and a day's net across trades would be a client-side sum of rows
 * in their own currencies (`frontend/CLAUDE.md`, "An investment row's money").
 *
 * From `lg` the selected trade's details float beside the list in the cash
 * register's sidebar (`InvestmentPebbleInspector`, issue #2903); below it a
 * click opens the editor, as the tier row does.
 */
export function InvestmentPebbleRegister(p: InvestmentPebbleRegisterProps) {
  const t = useTranslations('transactions');
  const tInv = useTranslations('investments');
  const tc = useTranslations('common');
  const actionLabels = {
    edit: tc('actions.edit'),
    duplicate: tc('actions.duplicate'),
    delete: tc('actions.delete'),
  };
  const locale = useLocale();
  const actionInfoFor = useInvestmentActionInfo();
  const registerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inspected =
    p.transactions.find((tx) => tx.id === p.inspectedId) ?? p.transactions[0] ?? null;
  const showInspector = p.inspectorVisible && !!inspected;
  usePebbleFirstBlockOffset(registerRef, listRef, showInspector, p.transactions);

  if (p.transactions.length === 0) {
    return (
      <>
        {/* A filter that left nothing keeps the strip, so the sort stays reachable. */}
        {p.sortStrip && <div className="ui-pebble-register px-4">{p.sortStrip}</div>}
        <div className="px-6 py-8 text-center text-gray-500 dark:text-gray-400">{p.emptyText}</div>
      </>
    );
  }

  const groupTitle = (date: string) =>
    date === p.today
      ? t('list.today')
      : date === previousDay(p.today)
        ? t('list.pebble.yesterday')
        : registerGroupLabel(date, locale, p.today);

  const nodes: React.ReactNode[] = [];
  const cur: { open: { date: string; rows: React.ReactNode[] } | null } = { open: null };
  const flush = () => {
    const open = cur.open;
    if (!open) return;
    const title = groupTitle(open.date);
    nodes.push(
      <section key={`${open.date}-${nodes.length}`} aria-label={title}>
        <div className="px-1.5 pt-4 pb-2">
          <h3 className="!font-sans !text-sm font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
        </div>
        <ul className="rounded-2xl bg-white p-1 shadow-card dark:bg-gray-900 dark:shadow-card-dark">
          {open.rows}
        </ul>
      </section>,
    );
    cur.open = null;
  };
  p.transactions.forEach((tx, index) => {
    if (cur.open && cur.open.date !== tx.transactionDate) flush();
    if (index === p.futureBoundaryIndex && p.futureBoundaryIndex > 0) {
      flush();
      nodes.push(
        <div key="today-divider" className="flex items-center gap-3 px-1.5 pt-4">
          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
          <span className="text-xs font-medium text-blue-500 dark:text-blue-400 uppercase tracking-wider whitespace-nowrap">
            {tInv('transactionList.today')}
          </span>
          <div className="flex-1 border-t border-blue-300 dark:border-blue-700" />
        </div>,
      );
    }
    if (!cur.open) cur.open = { date: tx.transactionDate, rows: [] };
    cur.open.rows.push(
      <PebbleTradeRow
        key={tx.id}
        tx={tx}
        actionInfo={actionInfoFor(tx.action)}
        accountName={p.accountMap.get(tx.accountId)}
        isFuture={tx.transactionDate > p.today}
        inspected={showInspector && inspected?.id === tx.id}
        p={p}
        actionLabels={actionLabels}
      />,
    );
  });
  flush();

  return (
    <div ref={registerRef} className="ui-pebble-register flex items-start gap-6 px-4 pb-4">
      <div ref={listRef} className="min-w-0 flex-1">
        {p.sortStrip}
        {nodes}
      </div>
      {showInspector && (
        <InvestmentPebbleInspector
          tx={inspected}
          actionInfo={actionInfoFor(inspected.action)}
          accountName={p.accountMap.get(inspected.accountId)}
          defaultCurrency={p.defaultCurrency}
          formatCurrency={p.formatCurrency}
          formatQuantity={p.formatQuantity}
          onCycleStatus={p.onCycleStatus}
          onEdit={p.onEdit}
          onDuplicate={p.onDuplicate}
          onDeleteClick={p.canDelete ? p.onDeleteClick : undefined}
        />
      )}
    </div>
  );
}

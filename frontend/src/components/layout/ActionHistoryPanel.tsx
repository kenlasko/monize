'use client';

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useTourOpensActionHistory } from '@/store/tourStore';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { useClickOutside } from '@/hooks/useClickOutside';
import { actionHistoryApi, type ActionHistoryItem } from '@/lib/action-history';
import { renderActionDescription } from '@/lib/action-history-format';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useRelativeTime } from '@/hooks/useRelativeTime';
import { clearAllCache } from '@/lib/apiCache';
import {
  notifyUndoRedo,
  subscribeUndoRedo,
  subscribeUndoRefusal,
  getUndoRefusal,
  isUndoRefusal,
  markUndoRefused,
} from '@/lib/undoRedoSignal';
import { createLogger } from '@/lib/logger';
import { MENU_ENTER_CLASS, MENU_ORIGIN_RIGHT } from '@/components/ui/menu-motion';

const logger = createLogger('ActionHistoryPanel');

const KNOWN_ENTITY_TYPES = new Set([
  'transaction', 'transfer', 'investment_transaction', 'bulk_transaction',
  'category', 'payee', 'tag', 'account', 'scheduled_transaction', 'scheduled_posting',
  'security', 'budget', 'custom_report',
]);

function getEntityLabel(t: ReturnType<typeof useTranslations<'layout'>>, entityType: string): string {
  if (KNOWN_ENTITY_TYPES.has(entityType)) {
    return t(`actionHistory.entityLabels.${entityType}` as any);
  }
  return entityType;
}

export function ActionHistoryPanel() {
  const t = useTranslations('layout');
  const { formatCurrency } = useNumberFormat();
  const formatRelativeTime = useRelativeTime();
  // The audit is the owner's: the route refuses an acting delegate.
  const actingAsDelegate = useAuthStore((s) => s.actingAsUserId) !== null;
  const [isOpen, setIsOpen] = useState(false);
  // A tour step can ask for the panel to stay open so it can point inside it;
  // that wins over local state and over the click-outside close, the same way
  // NotificationBell and the header's Tools dropdown handle it.
  const tourOpensPanel = useTourOpensActionHistory();
  const panelOpen = isOpen || tourOpensPanel;
  const [history, setHistory] = useState<ActionHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const pendingRef = useRef(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const undoRefusal = useSyncExternalStore(subscribeUndoRefusal, getUndoRefusal, () => null);
  const canUndo = history.some((h) => !h.isUndone);
  const canRedo = history.some((h) => h.isUndone);

  // Opening the panel starts a read: show it as loading from this render on
  // ("info from previous render"), not from the effect that fetches.
  const [wasOpen, setWasOpen] = useState(panelOpen);
  if (wasOpen !== panelOpen) {
    setWasOpen(panelOpen);
    if (panelOpen) setIsLoading(true);
  }

  // The writes live in the inner `run`, so they happen after the request, not during the effect.
  const fetchHistory = useCallback(() => {
    const run = async () => {
      try {
        const data = await actionHistoryApi.getHistory(20);
        setHistory(data);
      } catch {
        // Silently fail
      } finally {
        setIsLoading(false);
      }
    };
    return run();
  }, []);

  // Every read after the first shows the spinner too.
  const refetchHistory = useCallback(() => {
    setIsLoading(true);
    return fetchHistory();
  }, [fetchHistory]);

  // Fetch history when panel opens
  useEffect(() => {
    if (panelOpen) {
      fetchHistory();
    }
  }, [panelOpen, fetchHistory]);

  // Refresh history when undo/redo happens via keyboard
  useEffect(() => {
    if (!panelOpen) return;
    return subscribeUndoRedo(() => refetchHistory());
  }, [panelOpen, refetchHistory]);

  // Close on click outside
  useClickOutside(dropdownRef, () => setIsOpen(false));

  const handleUndo = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const result = await actionHistoryApi.undo();
      toast.success(
        t('actionHistory.undonePrefix', {
          description: renderActionDescription(t, result.action, formatCurrency),
        }),
      );
      clearAllCache();
      notifyUndoRedo();
      await refetchHistory();
    } catch (error: any) {
      const status = error?.response?.status;
      const message = error?.response?.data?.message;
      if (status === 404) {
        toast.success(t('actionHistory.nothingToUndo'));
      } else if (status === 409) {
        const text = message || t('actionHistory.cannotUndoDefault');
        if (isUndoRefusal(status, error?.response?.data?.errorCode)) markUndoRefused(text);
        toast.error(text);
      } else {
        logger.error('Undo failed', error);
        toast.error(t('actionHistory.undoFailed'));
      }
    } finally {
      pendingRef.current = false;
    }
  };

  const handleRedo = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    try {
      const result = await actionHistoryApi.redo();
      toast.success(
        t('actionHistory.redonePrefix', {
          description: renderActionDescription(t, result.action, formatCurrency),
        }),
      );
      clearAllCache();
      notifyUndoRedo();
      await refetchHistory();
    } catch (error: any) {
      const status = error?.response?.status;
      const message = error?.response?.data?.message;
      if (status === 404) {
        toast.success(t('actionHistory.nothingToRedo'));
      } else if (status === 409) {
        toast.error(message || t('actionHistory.cannotRedoDefault'));
      } else {
        logger.error('Redo failed', error);
        toast.error(t('actionHistory.redoFailed'));
      }
    } finally {
      pendingRef.current = false;
    }
  };

  const isMac =
    typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);
  const mod = isMac ? 'Cmd' : 'Ctrl';

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="relative p-2 text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
        title={t('actionHistory.title')}
        aria-label={t('actionHistory.buttonAriaLabel')}
        data-testid="action-history-button"
        {...tourAnchor(TOUR_ANCHORS.actionHistoryButton)}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.5}
          stroke="currentColor"
          className="w-5 h-5"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
          />
        </svg>
      </button>

      {panelOpen && (
        <div
          className={`fixed left-3 right-3 top-[calc(3.5rem+env(safe-area-inset-top))] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl z-50 flex flex-col max-h-[28rem] ${MENU_ENTER_CLASS} ${MENU_ORIGIN_RIGHT}`}
          data-testid="action-history-panel"
          {...tourAnchor(TOUR_ANCHORS.actionHistoryPanel)}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              {t('actionHistory.title')}
            </h3>
            <button
              onClick={() => setIsOpen(false)}
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 sm:hidden"
              aria-label={t('actionHistory.closeAriaLabel')}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="w-5 h-5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18 18 6M6 6l12 12"
                />
              </svg>
            </button>
          </div>

          {/* Undo/Redo buttons */}
          <div className="flex gap-2 px-4 py-2 border-b border-gray-200 dark:border-gray-700">
            <button
              onClick={handleUndo}
              disabled={(!canUndo && history.length > 0) || !!undoRefusal}
              title={undoRefusal ?? undefined}
              aria-describedby={undoRefusal ? 'undo-refusal-reason' : undefined}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="undo-button"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="w-4 h-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3"
                />
              </svg>
              {t('actionHistory.undo')}
              <span className="hidden sm:inline text-xs text-gray-400 dark:text-gray-500 ml-1">
                {mod}+Z
              </span>
            </button>
            <button
              onClick={handleRedo}
              disabled={!canRedo && history.length > 0}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="redo-button"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={1.5}
                stroke="currentColor"
                className="w-4 h-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m15 15 6-6m0 0-6-6m6 6H9a6 6 0 0 0 0 12h3"
                />
              </svg>
              {t('actionHistory.redo')}
              <span className="hidden sm:inline text-xs text-gray-400 dark:text-gray-500 ml-1">
                {mod}+Shift+Z
              </span>
            </button>
          </div>

          {undoRefusal && (
            <p id="undo-refusal-reason" className="sr-only">
              {undoRefusal}
            </p>
          )}

          {/* History list */}
          <div className="overflow-y-auto flex-1">
            {isLoading && history.length === 0 ? (
              <div className="flex items-center justify-center py-8">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
              </div>
            ) : history.length === 0 ? (
              <div className="text-center py-8 text-sm text-gray-500 dark:text-gray-400">
                {t('actionHistory.noRecentActions')}
              </div>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {history.map((item) => (
                  <li
                    key={item.id}
                    className={`px-4 py-2.5 ${
                      item.isUndone
                        ? 'opacity-50'
                        : ''
                    }`}
                    data-testid="history-item"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm text-gray-900 dark:text-gray-100 truncate ${
                            item.isUndone ? 'line-through' : ''
                          }`}
                        >
                          {renderActionDescription(t, item, formatCurrency)}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
                            {getEntityLabel(t, item.entityType)}
                          </span>
                          <span className="text-xs text-gray-400 dark:text-gray-500">
                            {formatRelativeTime(item.createdAt)}
                          </span>
                        </div>
                      </div>
                      {item.isUndone && (
                        <span className="text-xs text-amber-600 dark:text-amber-400 whitespace-nowrap mt-0.5">
                          {t('actionHistory.undoneLabel')}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {!actingAsDelegate && (
            <div className="px-4 py-2 border-t border-gray-200 dark:border-gray-700 text-sm">
              <Link
                href="/transactions/deleted"
                onClick={() => setIsOpen(false)}
                className="text-blue-600 dark:text-blue-400 hover:underline"
                {...tourAnchor(TOUR_ANCHORS.deletedTransactionsLink)}
              >
                {t('actionHistory.deletedTransactionsLink')}
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

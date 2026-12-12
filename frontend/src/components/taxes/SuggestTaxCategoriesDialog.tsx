'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { categoriesApi } from '@/lib/categories';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { suggestTaxCategories } from '@/lib/tax-category-suggestions';
import type { Category } from '@/types/category';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';

const logger = createLogger('SuggestTaxCategories');

interface SuggestTaxCategoriesDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Categories were changed: the page refreshes its counts. */
  onApplied: () => void;
}

/**
 * "Suggest tax categories": the expense categories whose names look tax
 * related and that are not yet on tax reports, unticked. Applying sets only
 * `taxInclude` on the ticked ones.
 */
export function SuggestTaxCategoriesDialog({ isOpen, onClose, onApplied }: SuggestTaxCategoriesDialogProps) {
  const t = useTranslations('taxes.forms.suggest');
  const tc = useTranslations('common');
  const [rows, setRows] = useState<{ category: Category; label: string }[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const run = async () => {
      setIsLoading(true);
      setError(null);
      setTicked(new Set());
      try {
        setRows(suggestTaxCategories(await categoriesApi.getAll()));
      } catch (e) {
        setError(getErrorMessage(e, t('loadFailed')));
        logger.error(e);
      } finally {
        setIsLoading(false);
      }
    };
    run();
  }, [isOpen, t]);

  const toggle = (id: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const apply = async () => {
    const ids = rows.filter(({ category }) => ticked.has(category.id)).map(({ category }) => category.id);
    if (ids.length === 0) return;
    setIsApplying(true);
    setError(null);
    const results = await Promise.allSettled(ids.map((id) => categoriesApi.update(id, { taxInclude: true })));
    const failed = results.filter((r) => r.status === 'rejected');
    const done = ids.length - failed.length;
    setIsApplying(false);
    if (done > 0) {
      toast.success(t('applied', { count: done }));
      onApplied();
    }
    if (failed.length > 0) {
      failed.forEach((r) => logger.error((r as PromiseRejectedResult).reason));
      setError(getErrorMessage((failed[0] as PromiseRejectedResult).reason, t('applyFailed', { count: failed.length })));
      // Keep the failed rows for another try; drop the ones that went through.
      const okIds = new Set(ids.filter((_, i) => results[i].status === 'fulfilled'));
      setRows((prev) => prev.filter(({ category }) => !okIds.has(category.id)));
      setTicked((prev) => new Set([...prev].filter((id) => !okIds.has(id))));
    } else {
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('title')} maxWidth="lg" className="p-6" pushHistory>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">{t('description')}</p>
      {error && (
        <p role="alert" className="mb-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {isLoading ? (
        <LoadingSpinner text={t('loading')} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('empty')}</p>
      ) : (
        <ul className={`${TABLE_BODY_CLASS} max-h-96 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-md`}>
          {rows.map(({ category, label }) => (
            <li key={category.id} className="p-3">
              <label className="flex items-center gap-3 text-sm text-gray-900 dark:text-gray-100">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500"
                  checked={ticked.has(category.id)}
                  onChange={() => toggle(category.id)}
                  aria-label={t('selectRowAria', { name: label })}
                />
                <span className="min-w-0 break-words">{label}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          {tc('cancel')}
        </Button>
        <Button onClick={apply} disabled={ticked.size === 0 || isApplying} isLoading={isApplying}>
          {t('applyCount', { count: ticked.size })}
        </Button>
      </div>
    </Modal>
  );
}

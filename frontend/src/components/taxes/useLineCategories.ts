'use client';

import { useCallback, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { categoriesApi } from '@/lib/categories';
import { getCategorySelectOptions } from '@/lib/categoryUtils';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import {
  categoryIdsOnLine,
  planLineCategoryChanges,
  type LineTaxTreatment,
} from '@/lib/tax-line-categories';
import type { Category } from '@/types/category';
import { MAX_CATEGORY_TAX_LINES } from '@/components/categories/categoryFormSchema';

const logger = createLogger('useLineCategories');

/**
 * The categories the Tax Lines pane assigns to a line (issue #3017): the
 * picker's options, which categories a line has, and the write that makes a
 * selection the line's categories. `categories` is `null` until loaded or
 * when the load failed: the picker is then not offered, rather than offering
 * an empty list that would read as "no category is on this line".
 */
export function useLineCategories() {
  const t = useTranslations('taxes.forms');
  const [categories, setCategories] = useState<Category[] | null>(null);

  const loadCategories = useCallback(async (): Promise<string | null> => {
    try {
      setCategories(await categoriesApi.getAll());
      return null;
    } catch (e) {
      logger.error(e);
      setCategories(null);
      // Said as what it costs here: the picker is withheld, the forms still work.
      return t('categoriesLoadFailed');
    }
  }, [t]);

  // Flat "Parent: Child" options: ticking a parent must not tick its subtree.
  const options = useMemo(
    () => (categories ? getCategorySelectOptions(categories) : null),
    [categories],
  );

  const idsOnLine = useCallback(
    (lineId: string) => (categories ? categoryIdsOnLine(categories, lineId) : []),
    [categories],
  );

  /**
   * Write the selection: one category update per changed category, so the
   * server validates each and records its undo as a category save does. A
   * category already holding the maximum number of links is not sent and is
   * named. `tax` is the treatment chosen on the line's row, written to every
   * selected category; `null` keeps each category's own. Returns the message
   * to show, or `null` when every change was written.
   */
  const assign = useCallback(
    async (
      formId: string,
      lineId: string,
      selectedIds: readonly string[],
      tax: LineTaxTreatment | null = null,
    ): Promise<string | null> => {
      if (!categories) return null;
      const changes = planLineCategoryChanges(categories, formId, lineId, selectedIds, tax);
      // Only an addition can break the cap: a removal always goes through,
      // even from a category holding more links than the cap allows today.
      const overCap = (c: (typeof changes)[number]) =>
        c.kind === 'added' && c.linkCount > MAX_CATEGORY_TAX_LINES;
      const full = changes.filter(overCap);
      const sendable = changes.filter((c) => !overCap(c));
      const results = await Promise.allSettled(
        sendable.map((change) => categoriesApi.update(change.categoryId, change.data)),
      );
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      failed.forEach((r) => logger.error(r.reason));
      // Both are reported: a category withheld for the cap and a rejected update.
      const messages: string[] = [];
      if (failed.length > 0) {
        const fallback = t('categoriesAssignFailedFallback');
        messages.push(
          t('categoriesAssignFailed', {
            count: failed.length,
            reason: getErrorMessage(failed[0].reason, fallback),
          }),
        );
      }
      if (full.length > 0) {
        const byId = new Map(categories.map((c) => [c.id, c.name]));
        messages.push(
          t('categoriesTooManyLines', {
            names: full.map((c) => byId.get(c.categoryId) ?? c.categoryId).join(', '),
            max: MAX_CATEGORY_TAX_LINES,
          }),
        );
      }
      if (messages.length > 0) return messages.join(' ');
      return null;
    },
    [categories, t],
  );

  return { categories, options, loadCategories, idsOnLine, assign };
}

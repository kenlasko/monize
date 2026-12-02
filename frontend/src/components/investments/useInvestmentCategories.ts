'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { categoriesApi } from '@/lib/categories';
import { createCategoryFromInput } from '@/lib/category-create';
import { createdCategoryTypeFor, type CategoryHolder } from '@/lib/category-type';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { Category } from '@/types/category';

const logger = createLogger('InvestmentCategories');

/**
 * The categories the investment form's two pickers read (a charge line's
 * Expense category, a distribution's Income category), and the "+ Create"
 * behind them: text typed into a picker becomes a category of the type that
 * picker takes (`createdCategoryTypeFor`), so the server never refuses the
 * category the person just made (INV-CHARGE-004).
 *
 * `null` until the list answers; a failed load is logged and leaves the
 * pickers with nothing to offer, never a list the reader could mistake for
 * "you have no categories".
 */
export function useInvestmentCategories(): {
  categories: Category[] | null;
  createCategory: (name: string, holder: CategoryHolder) => Promise<Category | null>;
} {
  const t = useTranslations('investments');
  const [categories, setCategories] = useState<Category[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    categoriesApi
      .getAll()
      .then((data) => {
        if (!cancelled) setCategories(data);
      })
      .catch((error) => {
        if (!cancelled) logger.error('Failed to load categories:', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const createCategory = useCallback(
    async (name: string, holder: CategoryHolder): Promise<Category | null> => {
      try {
        const type = createdCategoryTypeFor(holder);
        const result = await createCategoryFromInput(name, categories ?? [], type ? { type } : {});
        if (!result) return null;
        setCategories((prev) => [...(prev ?? []), ...result.created]);
        toast.success(t('charges.categoryCreated', { name: result.displayName }));
        return result.category;
      } catch (error) {
        logger.error('Failed to create category:', error);
        toast.error(getErrorMessage(error, t('charges.categoryCreateFailed')));
        return null;
      }
    },
    [categories, t],
  );

  return { categories, createCategory };
}

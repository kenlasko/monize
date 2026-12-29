import type { CategorySaveResult } from '@/lib/category-save';
import apiClient from './api';
import {
  Category,
  CategoryDetail,
  CreateCategoryData,
  UpdateCategoryData,
} from '@/types/category';
import { dedupe, invalidateBalanceCaches, invalidateCache } from './apiCache';

export interface ImportDefaultsOptions {
  /** ISO 3166-1 alpha-2 code; omit for the country-neutral catalog. */
  country?: string;
  /** Locale to create the category names in; omit to use the saved language. */
  language?: string;
}

/** `count`: every record a delete refuses for; `movableCount`: the part a reassign moves. */
export interface CategoryUsage {
  count: number;
  movableCount: number;
}

export const categoriesApi = {
  // Create category
  create: async (data: CreateCategoryData): Promise<Category> => {
    const response = await apiClient.post<Category>('/categories', data);
    invalidateCache('categories:');
    return response.data;
  },

  // Get all categories. `withUsage` adds usageCount (what a delete refuses
  // for); only the Categories page, which shows it, asks.
  getAll: async (options: { withUsage?: boolean } = {}): Promise<Category[]> => {
    // The usage variant is never cached: a new rule, budget line or schedule
    // changes it without touching a category, so a cached copy would lie.
    if (options.withUsage === true) {
      const response = await apiClient.get<Category[]>('/categories', { params: { usage: true } });
      return response.data;
    }
    return dedupe(
      'categories:all',
      async () => {
        const response = await apiClient.get<Category[]>('/categories');
        return response.data;
      },
      300_000, // 5 min - categories rarely change
    );
  },

  /** For a check against what another device may have changed: skips the cached copy. */
  getAllFresh: async (): Promise<Category[]> => {
    invalidateCache('categories:all');
    return categoriesApi.getAll();
  },

  // Detail-page aggregate. Uncached: the page refetches on every mutation.
  getDetail: async (id: string): Promise<CategoryDetail> => {
    const response = await apiClient.get<CategoryDetail>(`/categories/${id}/detail`);
    return response.data;
  },

  // Get category by ID
  getById: async (id: string): Promise<Category> => {
    const response = await apiClient.get<Category>(`/categories/${id}`);
    return response.data;
  },

  // Update category
  update: async (id: string, data: UpdateCategoryData): Promise<Category & CategorySaveResult> => {
    const response = await apiClient.patch<Category & CategorySaveResult>(`/categories/${id}`, data);
    invalidateCache('categories:');
    // A parent or income-flag change moves budget roll-ups.
    invalidateCache('budgets:');
    return response.data;
  },

  // Delete category. With `reassignTo` (a category id or null for
  // uncategorized) its rows move first, in the same server transaction as the
  // delete, so a refused delete has moved nothing.
  delete: async (id: string, reassignTo?: string | null): Promise<void> => {
    if (reassignTo === undefined) {
      await apiClient.delete(`/categories/${id}`);
    } else {
      await apiClient.delete(`/categories/${id}`, {
        params: { reassignTo: reassignTo ?? 'uncategorized' },
      });
    }
    // A reassign rewrites category_id on transaction rows, and a plain delete
    // clears the category from investment charge lines and distributions.
    invalidateBalanceCaches();
    invalidateCache('categories:');
    // Removing a category moves budget roll-ups.
    invalidateCache('budgets:');
  },

  // How many records use a category, and how many of them a reassign moves
  getUsage: async (id: string): Promise<CategoryUsage> => {
    const response = await apiClient.get<CategoryUsage>(`/categories/${id}/transaction-count`);
    return response.data;
  },

  // Reassign transactions from one category to another
  reassignTransactions: async (
    fromCategoryId: string,
    toCategoryId: string | null,
  ): Promise<{ transactionsUpdated: number; splitsUpdated: number }> => {
    const response = await apiClient.post<{ transactionsUpdated: number; splitsUpdated: number }>(
      `/categories/${fromCategoryId}/reassign`,
      { toCategoryId },
    );
    // The reassignment rewrites category_id on transaction rows, which moves
    // every budget roll-up that reads them.
    invalidateBalanceCaches();
    invalidateCache('categories:');
    return response.data;
  },

  // Countries that have a default-category overlay (ISO 3166-1 alpha-2)
  getDefaultCountries: async (): Promise<string[]> => {
    const response = await apiClient.get<{ countries: string[] }>(
      '/categories/default-countries',
    );
    return response.data.countries;
  },

  // Import default categories for new users. The country selects the
  // country-specific additions layered over the generic catalog; the language
  // selects the locale the category names are created in.
  importDefaults: async (
    options: ImportDefaultsOptions = {},
  ): Promise<{ categoriesCreated: number }> => {
    const response = await apiClient.post<{ categoriesCreated: number }>(
      '/categories/import-defaults',
      options,
    );
    invalidateCache('categories:');
    return response.data;
  },
};

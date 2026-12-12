import apiClient from './api';
import { invalidateCache } from './apiCache';
import type { TaxForm, TaxFormInput, TaxFormLine, TaxFormLineInput } from '@/types/tax-form';

/**
 * Tax forms and their lines (docs/future-plans/category-tax-groups.md section
 * 8.2). Never cached: the counts move whenever a category is saved. Deleting a
 * form or line with `clearReferences` clears it from categories, so that
 * delete drops the cached categories. Without `clearReferences` a 409 means
 * categories still use it.
 */
export const taxFormsApi = {
  /** Every form with its lines and category counts; `search` matches form name, line name and line number. */
  getAll: async (search?: string): Promise<TaxForm[]> => {
    const trimmed = search?.trim();
    const response = await apiClient.get<TaxForm[]>('/tax-forms', {
      params: trimmed ? { search: trimmed } : undefined,
    });
    return response.data;
  },

  /** A 409 means a form of that name (ignoring case) already exists. */
  create: async (data: TaxFormInput): Promise<TaxForm> => {
    const response = await apiClient.post<TaxForm>('/tax-forms', data);
    return response.data;
  },

  update: async (id: string, data: Partial<TaxFormInput>): Promise<TaxForm> => {
    const response = await apiClient.patch<TaxForm>(`/tax-forms/${id}`, data);
    return response.data;
  },

  delete: async (id: string, clearReferences = false): Promise<{ categoriesCleared: number }> => {
    const response = await apiClient.delete<{ categoriesCleared: number }>(`/tax-forms/${id}`, {
      params: clearReferences ? { clearReferences: true } : undefined,
    });
    if (clearReferences) invalidateCache('categories:');
    return response.data;
  },

  getLines: async (formId: string): Promise<TaxFormLine[]> => {
    const response = await apiClient.get<TaxFormLine[]>(`/tax-forms/${formId}/lines`);
    return response.data;
  },

  /** A 409 means the form already has that line. */
  createLine: async (formId: string, data: TaxFormLineInput): Promise<TaxFormLine> => {
    const response = await apiClient.post<TaxFormLine>(`/tax-forms/${formId}/lines`, data);
    return response.data;
  },

  updateLine: async (
    formId: string,
    lineId: string,
    data: Partial<TaxFormLineInput>,
  ): Promise<TaxFormLine> => {
    const response = await apiClient.patch<TaxFormLine>(`/tax-forms/${formId}/lines/${lineId}`, data);
    return response.data;
  },

  deleteLine: async (
    formId: string,
    lineId: string,
    clearReferences = false,
  ): Promise<{ categoriesCleared: number }> => {
    const response = await apiClient.delete<{ categoriesCleared: number }>(
      `/tax-forms/${formId}/lines/${lineId}`,
      { params: clearReferences ? { clearReferences: true } : undefined },
    );
    if (clearReferences) invalidateCache('categories:');
    return response.data;
  },
};

import apiClient from './api';
import { invalidateCache } from './apiCache';
import type {
  TaxForm,
  TaxFormDeleteCounts,
  TaxFormDeleteResult,
  TaxFormInput,
  TaxFormLine,
  TaxFormLineInput,
} from '@/types/tax-form';

/**
 * The delete query for what the confirmation showed losing the form or line.
 * Anything in use is cleared (`clearReferences`), at most the counts shown:
 * the server refuses (409) a delete that would clear more categories or more
 * retirement plan contribution kinds than these. A kind count the list did
 * not carry (an acting delegate's) is unknown and is never sent: the server
 * refuses a delegate's delete while any kind uses the form or line.
 */
function deleteParams(shown?: TaxFormDeleteCounts) {
  const kinds = shown?.retirementKinds;
  if (!shown || (shown.categories === 0 && !kinds)) return undefined;
  return {
    clearReferences: true,
    expectedCategories: shown.categories,
    ...(kinds !== undefined && { expectedRetirementKinds: kinds }),
  };
}

/**
 * Tax forms and their lines (docs/specs/category-tax-groups.md section
 * 8.2). Never cached: the counts move whenever a category or a retirement
 * plan kind is saved. A delete given what its confirmation showed in use
 * clears it from those categories and retirement plan contribution kinds, so
 * it drops the cached categories. Given nothing in use, a 409 means something
 * uses it now.
 */
export const taxFormsApi = {
  /** Every form with its lines and their category and retirement plan kind counts; `search` matches form name, line name and line number. */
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

  /** `shown`: what the confirmation showed losing the form, its lines included. */
  delete: async (id: string, shown?: TaxFormDeleteCounts): Promise<TaxFormDeleteResult> => {
    const params = deleteParams(shown);
    const response = await apiClient.delete<TaxFormDeleteResult>(`/tax-forms/${id}`, { params });
    if (params) invalidateCache('categories:');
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

  /** `shown`: what the confirmation showed losing the line. */
  deleteLine: async (formId: string, lineId: string, shown?: TaxFormDeleteCounts): Promise<TaxFormDeleteResult> => {
    const params = deleteParams(shown);
    const response = await apiClient.delete<TaxFormDeleteResult>(`/tax-forms/${formId}/lines/${lineId}`, {
      params,
    });
    if (params) invalidateCache('categories:');
    return response.data;
  },
};

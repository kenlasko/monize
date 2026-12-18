import apiClient from './api';
import type {
  DocumentLibraryPage,
  DocumentLibraryParams,
  DocumentLibrarySummary,
} from '@/types/document-library';

/**
 * The Settings > Documents library: every document the signed-in user has
 * uploaded, whatever it hangs off. Read fresh each time (no cache): the list
 * changes with every upload and delete anywhere in the app, and the page is the
 * one place that must not show a stale one. Deleting a document is
 * `attachmentsApi.delete`, which also drops the attachment caches.
 */
export const documentLibraryApi = {
  list: async (params: DocumentLibraryParams = {}): Promise<DocumentLibraryPage> => {
    const response = await apiClient.get<DocumentLibraryPage>('/attachments', {
      params,
    });
    return response.data;
  },

  summary: async (): Promise<DocumentLibrarySummary> => {
    const response = await apiClient.get<DocumentLibrarySummary>(
      '/attachments/summary',
    );
    return response.data;
  },
};

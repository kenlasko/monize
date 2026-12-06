import apiClient from './api';
import type {
  SuperannuationFund,
  SuperannuationSettings,
  SuperannuationSettingsData,
  SuperannuationSummary,
} from '@/types/superannuation';

/**
 * Australian superannuation (docs/specs/superannuation.md section 6). Not
 * cached: the summary reads the ledger, which any register edit moves, and
 * the page loads it once.
 */
export const superannuationApi = {
  getSettings: async (): Promise<SuperannuationSettings> => {
    const response = await apiClient.get<SuperannuationSettings>('/superannuation/settings');
    return response.data;
  },

  updateSettings: async (data: SuperannuationSettingsData): Promise<SuperannuationSettings> => {
    const response = await apiClient.put<SuperannuationSettings>('/superannuation/settings', data);
    return response.data;
  },

  listFunds: async (): Promise<SuperannuationFund[]> => {
    const response = await apiClient.get<SuperannuationFund[]>('/superannuation/funds');
    return response.data;
  },

  /** Mark an investment account as a fund, or change its preservation date. */
  upsertFund: async (accountId: string, preservationDate: string | null): Promise<SuperannuationFund> => {
    const response = await apiClient.put<SuperannuationFund>(`/superannuation/funds/${accountId}`, {
      preservationDate,
    });
    return response.data;
  },

  removeFund: async (accountId: string): Promise<void> => {
    await apiClient.delete(`/superannuation/funds/${accountId}`);
  },

  /** `financialYear` is the year the superannuation year ends in. */
  getSummary: async (financialYear: number): Promise<SuperannuationSummary> => {
    const response = await apiClient.get<SuperannuationSummary>('/superannuation/summary', {
      params: { financialYear },
    });
    return response.data;
  },
};

/** The superannuation year (1 July to 30 June) holding `ymd`, named by the year it ends in. */
export function superannuationYearOf(ymd: string): number {
  const [year, month] = ymd.split('-').map(Number);
  return month >= 7 ? year + 1 : year;
}

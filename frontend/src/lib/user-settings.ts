import apiClient from './api';
import { clearAllCache } from './apiCache';
import {
  User,
  UserPreferences,
  UpdateProfileData,
  UpdatePreferencesData,
  ChangePasswordData,
} from '@/types/auth';

export interface DeleteDataOptions {
  password?: string;
  oidcIdToken?: string;
  deleteAccounts?: boolean;
  deleteCategories?: boolean;
  deletePayees?: boolean;
  deleteExchangeRates?: boolean;
}

export interface DeleteDataResult {
  deleted: Record<string, number>;
}

export const userSettingsApi = {
  getProfile: async (): Promise<User> => {
    const response = await apiClient.get<User>('/users/me');
    return response.data;
  },

  updateProfile: async (data: UpdateProfileData): Promise<User> => {
    const response = await apiClient.patch<User>('/users/profile', data);
    return response.data;
  },

  getPreferences: async (): Promise<UserPreferences> => {
    const response = await apiClient.get<UserPreferences>('/users/preferences');
    return response.data;
  },

  updatePreferences: async (data: UpdatePreferencesData): Promise<UserPreferences> => {
    const response = await apiClient.patch<UserPreferences>('/users/preferences', data);
    // Every cached figure is denominated in the reporting currency and dated by
    // the reader's today, and no payload names which it was computed for.
    if (data.defaultCurrency !== undefined || data.timezone !== undefined) {
      clearAllCache();
    }
    return response.data;
  },

  changePassword: async (data: ChangePasswordData): Promise<void> => {
    await apiClient.post('/users/change-password', data);
  },

  /** Stop asking for a password: the account then signs in with its username. */
  removePassword: async (currentPassword: string): Promise<void> => {
    await apiClient.post('/users/remove-password', { currentPassword });
  },

  deleteAccount: async (
    data: { password?: string; oidcIdToken?: string },
  ): Promise<{ downgraded: boolean }> => {
    const response = await apiClient.post<{ downgraded: boolean }>(
      '/users/delete-account',
      data,
      { timeout: 120000 },
    );
    return response.data;
  },

  getSmtpStatus: async (): Promise<{ configured: boolean }> => {
    const response = await apiClient.get<{ configured: boolean }>('/notifications/smtp-status');
    return response.data;
  },

  sendTestEmail: async (): Promise<{ message: string }> => {
    const response = await apiClient.post<{ message: string }>('/notifications/test-email');
    return response.data;
  },

  deleteData: async (options: DeleteDataOptions): Promise<DeleteDataResult> => {
    const response = await apiClient.post<DeleteDataResult>('/users/delete-data', options, {
      timeout: 120000,
    });
    // The purge spans transactions, tags, budgets, reports and -- depending on
    // the toggles -- accounts, categories, payees and currency preferences, so
    // every cached list is potentially stale. Drop them all rather than guess
    // which toggles were set: without this the next page navigation serves
    // pre-delete data until the entry's TTL lapses (5 minutes for categories).
    clearAllCache();
    return response.data;
  },
};

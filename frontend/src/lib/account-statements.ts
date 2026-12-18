import apiClient from './api';
import type {
  AccountStatement,
  EnsureAccountStatementData,
  EnsuredAccountStatement,
  UpdateAccountStatementData,
} from '@/types/account-statement';

/**
 * Statements of an account (docs/future-plans/account-documents.md).
 *
 * Deliberately uncached: the list is small, an upload or a delete of a file
 * changes `attachmentCount`, and a stale list would show a count the files
 * contradict. A statement moves no balance, so nothing here invalidates the
 * balance caches (classified in `balance-cache.guard.test.ts`).
 */
export const accountStatementsApi = {
  /** Newest first. `statementDate` narrows the answer to that one row or `[]`. */
  list: async (accountId: string, statementDate?: string): Promise<AccountStatement[]> => {
    const response = await apiClient.get<AccountStatement[]>(
      `/accounts/${accountId}/statements`,
      statementDate ? { params: { statementDate } } : undefined,
    );
    return response.data;
  },

  /** Get-or-create by date: 201 when this call created the row, 200 when it existed. */
  ensure: async (
    accountId: string,
    data: EnsureAccountStatementData,
  ): Promise<EnsuredAccountStatement> => {
    const response = await apiClient.post<AccountStatement>(
      `/accounts/${accountId}/statements`,
      data,
    );
    return { statement: response.data, created: response.status === 201 };
  },

  update: async (id: string, data: UpdateAccountStatementData): Promise<AccountStatement> => {
    const response = await apiClient.patch<AccountStatement>(`/account-statements/${id}`, data);
    return response.data;
  },

  /** The statement's files are deleted with it. */
  remove: async (id: string): Promise<void> => {
    await apiClient.delete(`/account-statements/${id}`);
  },
};

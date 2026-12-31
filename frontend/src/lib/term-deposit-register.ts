import apiClient from './api';
import type { TermDeposit } from '@/types/investment';

export type TermDepositStatus = 'ACTIVE' | 'MATURED' | 'CLOSED' | 'UNKNOWN';

export interface TermDepositRegisterRow extends TermDeposit {
  positionKey: string;
  source: 'SECURITY' | 'ACCOUNT';
  securityId: string | null;
  securityName: string | null;
  accountId: string;
  accountName: string;
  institutionId: string | null;
  institutionName: string | null;
  currencyCode: string;
  originalPrincipal: number | null;
  originalPrincipalReason: string | null;
  remainingPrincipal: number | null;
  remainingPrincipalReason: string | null;
  closedOn: string | null;
  status: TermDepositStatus;
}

export const termDepositRegisterApi = {
  list: async (): Promise<TermDepositRegisterRow[]> => {
    const response = await apiClient.get<TermDepositRegisterRow[]>('/term-deposits');
    return response.data;
  },
};

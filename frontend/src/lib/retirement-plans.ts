import apiClient from './api';
import type {
  CreateRetirementPlanData,
  PutRetirementPlanYearData,
  RetirementPlan,
  RetirementPlanSummary,
  UpdateRetirementPlanData,
} from '@/types/retirement-plan';

/**
 * Retirement plans (docs/specs/retirement-accounts.md section 6.7). Never
 * cached: the figures move with any register edit, and a plan's kinds and
 * accounts with a category, payee or account delete elsewhere.
 */
export const retirementPlansApi = {
  /** The owner's plans, by name, with their lists and stored years. */
  list: async (): Promise<RetirementPlan[]> => {
    const response = await apiClient.get<RetirementPlan[]>('/retirement-plans');
    return response.data;
  },

  /**
   * Every plan's summary for `taxYear`; without one, each plan answers for the
   * plan year today falls in, so the plans can answer for different years.
   */
  summaries: async (taxYear?: number): Promise<RetirementPlanSummary[]> => {
    const response = await apiClient.get<RetirementPlanSummary[]>('/retirement-plans/summary', {
      params: taxYear === undefined ? undefined : { taxYear },
    });
    return response.data;
  },

  create: async (data: CreateRetirementPlanData): Promise<RetirementPlan> => {
    const response = await apiClient.post<RetirementPlan>('/retirement-plans', data);
    return response.data;
  },

  update: async (id: string, data: UpdateRetirementPlanData): Promise<RetirementPlan> => {
    const response = await apiClient.patch<RetirementPlan>(`/retirement-plans/${id}`, data);
    return response.data;
  },

  delete: async (id: string): Promise<void> => {
    await apiClient.delete(`/retirement-plans/${id}`);
  },

  /** One year's own deadline and limit figures, written together. */
  putYear: async (id: string, taxYear: number, data: PutRetirementPlanYearData): Promise<RetirementPlan> => {
    const response = await apiClient.put<RetirementPlan>(`/retirement-plans/${id}/years/${taxYear}`, data);
    return response.data;
  },
};

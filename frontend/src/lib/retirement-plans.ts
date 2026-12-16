import apiClient from './api';
import type {
  CreateRetirementPlanData,
  PutRetirementPlanYearData,
  RetirementPlan,
  RetirementPlanSummary,
  RetirementPlanYears,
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

  /** Every plan with each year from its first counted contribution through the current plan year, newest first. */
  years: async (): Promise<RetirementPlanYears[]> => {
    const response = await apiClient.get<RetirementPlanYears[]>('/retirement-plans/years');
    return response.data;
  },

  /** Every plan's summary for the plan year today falls in, each by its own window; by name. */
  currentSummaries: async (): Promise<RetirementPlanSummary[]> => {
    const response = await apiClient.get<RetirementPlanSummary[]>('/retirement-plans/summary');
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

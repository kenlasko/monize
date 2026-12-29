import apiClient from './api';

/** The unfinished budget as the server keeps it; only the wizard reads `payload`. */
export interface StoredBudgetDraft {
  id: string;
  /** The open wizard that saved it last. */
  sessionId: string;
  revision: number;
  formatVersion: number;
  payload: unknown;
  /** The instant of the last save. */
  updatedAt: string;
}

export interface SaveBudgetDraftData {
  sessionId: string;
  baseRevision: number;
  revision: number;
  formatVersion: number;
  payload: unknown;
}

export type SavedBudgetDraft = Pick<StoredBudgetDraft, 'id' | 'revision' | 'updatedAt'>;

/** Names the draft a budget is created from, so it creates one at most. */
export type BudgetDraftRef = Pick<StoredBudgetDraft, 'id' | 'revision'>;

/** Refusals that no retry changes (docs/specs/budget-wizard-draft.md section 4). */
export const BUDGET_DRAFT_REFUSALS = [
  'BUDGET_DRAFT_GONE',
  'BUDGET_DRAFT_CHANGED',
  'BUDGET_DRAFT_EXISTS',
] as const;
export type BudgetDraftRefusal = (typeof BUDGET_DRAFT_REFUSALS)[number];

export function asBudgetDraftRefusal(code: string | undefined): BudgetDraftRefusal | undefined {
  return BUDGET_DRAFT_REFUSALS.find((refusal) => refusal === code);
}

/** The save on its way, if any. */
let saving: Promise<unknown> = Promise.resolve();

/**
 * Never cached: another tab or device may have saved since.
 *
 * Leaving the wizard saves and shows the Budgets page in one step, so the read
 * waits for that save rather than answer with what was there before it.
 */
export const budgetDraftApi = {
  get: async (): Promise<StoredBudgetDraft | null> => {
    await saving;
    const response = await apiClient.get<{ draft: StoredBudgetDraft | null }>(
      '/budgets/wizard-draft',
    );
    return response.data.draft;
  },

  save: (id: string, data: SaveBudgetDraftData): Promise<SavedBudgetDraft> => {
    const request = apiClient
      .put<SavedBudgetDraft>(`/budgets/wizard-draft/${id}`, data)
      .then((response) => response.data);
    saving = request.catch(() => undefined);
    return request;
  },

  /** Only the revision the person was shown: a newer one is refused. */
  discard: async ({ id, revision }: BudgetDraftRef): Promise<void> => {
    await apiClient.delete(`/budgets/wizard-draft/${id}`, { params: { revision } });
  },
};

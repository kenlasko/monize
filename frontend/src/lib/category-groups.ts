import apiClient from "./api";
import type { CategoryGroup, CategoryGroupInput } from "@/types/category";
import { invalidateCache } from "./apiCache";

/**
 * Category groups (docs/specs/category-tax-groups.md section 8.2). A
 * group's name rides on every category response (`effectiveCategoryGroupName`)
 * and deleting one clears it from its categories, so each write drops the
 * cached categories. The list is never cached: its counts move whenever a
 * category is saved.
 */
export const categoryGroupsApi = {
  getAll: async (): Promise<CategoryGroup[]> => {
    const response = await apiClient.get<CategoryGroup[]>("/category-groups");
    return response.data;
  },

  /** A 409 means a group of that name (ignoring case) already exists. */
  create: async (data: CategoryGroupInput): Promise<CategoryGroup> => {
    const response = await apiClient.post<CategoryGroup>(
      "/category-groups",
      data,
    );
    invalidateCache("categories:");
    return response.data;
  },

  update: async (
    id: string,
    data: Partial<CategoryGroupInput>,
  ): Promise<CategoryGroup> => {
    const response = await apiClient.patch<CategoryGroup>(
      `/category-groups/${id}`,
      data,
    );
    invalidateCache("categories:");
    return response.data;
  },

  /**
   * The categories that named the group are kept and lose it; the count says
   * how many. Without `clearReferences` a 409 means saved custom reports
   * filter on the group; with it, the group is removed from their filters.
   */
  delete: async (
    id: string,
    clearReferences = false,
  ): Promise<{ categoriesCleared: number; customReportsCleared: number }> => {
    const response = await apiClient.delete<{
      categoriesCleared: number;
      customReportsCleared: number;
    }>(`/category-groups/${id}`, {
      params: clearReferences ? { clearReferences: true } : undefined,
    });
    invalidateCache("categories:");
    return response.data;
  },
};

import apiClient from "./api";
import type { CategoryGroup, CategoryGroupInput } from "@/types/category";
import { invalidateCache } from "./apiCache";

/**
 * Category groups (docs/future-plans/category-tax-groups.md section 8.2). A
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

  /** The categories that named the group are kept and lose it; the count says how many. */
  delete: async (id: string): Promise<{ categoriesCleared: number }> => {
    const response = await apiClient.delete<{ categoriesCleared: number }>(
      `/category-groups/${id}`,
    );
    invalidateCache("categories:");
    return response.data;
  },
};

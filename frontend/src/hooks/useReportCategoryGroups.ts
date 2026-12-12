'use client';

import { useState } from 'react';
import { categoryGroupsApi } from '@/lib/category-groups';
import { useReportData } from '@/hooks/useReportData';
import type { CategoryGroup } from '@/types/category';

/** The pseudo-id the server reads as "no group, or no category". */
export const NO_CATEGORY_GROUP_FILTER = 'none';

export interface ReportCategoryGroups {
  /** The user's groups; empty while loading and after a failed load. */
  groups: CategoryGroup[];
  /** The groups to filter by (`none` is "No group"); empty means every row. */
  groupIds: string[];
  setGroupIds: (ids: string[]) => void;
  /** Stable key of the selection, for a fetch's dependency list. */
  groupIdsKey: string;
  /** The report is drawn by group rather than by category / period. */
  byGroup: boolean;
  setByGroup: (byGroup: boolean) => void;
  /** The controls are worth offering: the user has at least one group. */
  available: boolean;
}

/**
 * The category-group filter and "By category / By group" view of a built-in
 * report (docs/future-plans/category-tax-groups.md section 8.4). Both are
 * session state, like the report's tag key: the account filter is the stored
 * choice, and a stored group id could outlive its group.
 */
export function useReportCategoryGroups(): ReportCategoryGroups {
  const { data } = useReportData(() => categoryGroupsApi.getAll(), []);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [byGroup, setByGroup] = useState(false);
  const groups = data ?? [];
  return {
    groups,
    groupIds,
    setGroupIds,
    groupIdsKey: groupIds.join(','),
    byGroup,
    setByGroup,
    available: groups.length > 0,
  };
}

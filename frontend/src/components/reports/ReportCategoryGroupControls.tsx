'use client';

import { useTranslations } from 'next-intl';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import {
  NO_CATEGORY_GROUP_FILTER,
  type ReportCategoryGroups,
} from '@/hooks/useReportCategoryGroups';

interface ReportCategoryGroupControlsProps {
  state: ReportCategoryGroups;
}

/**
 * The category-group multi-select ("No group" included) and the "By category /
 * By group" switch a built-in report carries beside its other filters. Renders
 * nothing for a user with no groups.
 */
export function ReportCategoryGroupControls({ state }: ReportCategoryGroupControlsProps) {
  const t = useTranslations('reports');
  if (!state.available) return null;
  return (
    <>
      <MultiSelect
        ariaLabel={t('customReport.labelCategoryGroups')}
        options={[
          ...state.groups.map((g) => ({ value: g.id, label: g.name })),
          { value: NO_CATEGORY_GROUP_FILTER, label: t('customReport.categoryGroupNone') },
        ]}
        value={state.groupIds}
        onChange={state.setGroupIds}
        placeholder={t('customReport.categoryGroupsPlaceholder')}
        showSearch={false}
      />
      <div
        role="group"
        aria-label={t('categoryGroupReport.viewLabel')}
        className={SEGMENTED_GROUP_CLASS}
      >
        <button
          type="button"
          aria-pressed={!state.byGroup}
          className={segmentClass(!state.byGroup)}
          onClick={() => state.setByGroup(false)}
        >
          {t('categoryGroupReport.byCategory')}
        </button>
        <button
          type="button"
          aria-pressed={state.byGroup}
          className={segmentClass(state.byGroup)}
          onClick={() => state.setByGroup(true)}
        >
          {t('categoryGroupReport.byGroup')}
        </button>
      </div>
    </>
  );
}

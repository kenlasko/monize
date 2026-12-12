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
 * The category-group multi-select ("No group" included) a built-in report
 * places directly after its account picker. Its trigger has a fixed narrow
 * width and a short placeholder, so choosing groups or switching the view never
 * reflows the toolbar; the open list grows to its longest group name. Renders
 * nothing for a user with no groups.
 */
export function ReportCategoryGroupSelect({ state }: ReportCategoryGroupControlsProps) {
  const t = useTranslations('reports');
  if (!state.available) return null;
  return (
    <div className="w-24 shrink-0">
      <MultiSelect
        ariaLabel={t('customReport.labelCategoryGroups')}
        options={[
          ...state.groups.map((g) => ({ value: g.id, label: g.name })),
          { value: NO_CATEGORY_GROUP_FILTER, label: t('customReport.categoryGroupNone') },
        ]}
        value={state.groupIds}
        onChange={state.setGroupIds}
        placeholder={t('categoryGroupReport.groupsPlaceholder')}
        showSearch={false}
        menuFitsOptions
      />
    </div>
  );
}

/**
 * The "By category / By group" switch a built-in report carries beside its view
 * toggle. Renders nothing for a user with no groups.
 */
export function ReportCategoryGroupViewSwitch({ state }: ReportCategoryGroupControlsProps) {
  const t = useTranslations('reports');
  if (!state.available) return null;
  return (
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
  );
}

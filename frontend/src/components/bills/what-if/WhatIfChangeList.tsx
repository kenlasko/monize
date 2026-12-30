'use client';

import { useTranslations } from 'next-intl';
import { ActionIcon } from '@/components/ui/row-actions';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import type { WhatIfNotice } from '@/lib/what-if/compare';
import type { WhatIfChange } from '@/lib/what-if/plan';
import type { WhatIfChangeText } from './useWhatIfText';

const ICON_BUTTON_CLASS =
  'rounded p-1.5 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

interface WhatIfChangeListProps {
  changes: readonly WhatIfChange[];
  describe: (change: WhatIfChange) => WhatIfChangeText;
  notices: ReadonlyMap<string, WhatIfNotice>;
  /** The change in the form, which is not offered for editing again. */
  editingId: string | null;
  onToggle: (change: WhatIfChange, enabled: boolean) => void;
  onEdit: (change: WhatIfChange) => void;
  onRemove: (change: WhatIfChange) => void;
}

/** What to know about one change, in words. */
export function useNoticeText(): (notice: WhatIfNotice) => string {
  const t = useTranslations('bills.whatIf.notice');
  return (notice) => {
    switch (notice.kind) {
      case 'gone':
        return t(`gone.${notice.reason}`);
      case 'someGone':
        return t('someGone', { count: notice.count });
      default:
        return t(notice.kind);
    }
  };
}

/** The plan, a row per change: its switch, what it does, edit and remove. */
export function WhatIfChangeList({
  changes,
  describe,
  notices,
  editingId,
  onToggle,
  onEdit,
  onRemove,
}: WhatIfChangeListProps) {
  const t = useTranslations('bills.whatIf');
  const noticeText = useNoticeText();
  return (
    <ul aria-label={t('list.label')} className={TABLE_BODY_CLASS}>
      {changes.map((change) => {
        const { name, when, what } = describe(change);
        const notice = change.enabled ? notices.get(change.id) : undefined;
        return (
          <li key={change.id} className="flex items-start gap-3 py-3">
            <ToggleSwitch
              className="mt-0.5 shrink-0"
              checked={change.enabled}
              onChange={(enabled) => onToggle(change, enabled)}
              label={t('list.switch', { name, when })}
            />
            <div className={`min-w-0 flex-1 text-sm ${change.enabled ? '' : 'opacity-60'}`}>
              <p className="font-medium text-gray-900 dark:text-gray-100 break-words">{name}</p>
              <p className="text-gray-600 dark:text-gray-300">{when}</p>
              {what.map((part) => (
                <p key={part} className="text-gray-900 dark:text-gray-100">
                  {part}
                </p>
              ))}
              {notice && <p className="text-amber-700 dark:text-amber-300">{noticeText(notice)}</p>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => onEdit(change)}
                disabled={change.id === editingId}
                aria-label={t('list.edit', { name, when })}
                title={t('actions.edit')}
                className={`${ICON_BUTTON_CLASS} disabled:opacity-40`}
              >
                <ActionIcon name="edit" />
              </button>
              <button
                type="button"
                onClick={() => onRemove(change)}
                aria-label={t('list.remove', { name, when })}
                title={t('actions.remove')}
                className={ICON_BUTTON_CLASS}
              >
                <ActionIcon name="delete" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { getIconComponent } from '@/components/ui/IconPicker';
import type { Transaction } from '@/types/transaction';

type RowTag = NonNullable<Transaction['tags']>[number];

/**
 * A register row's tags as small tinted chips, each a filter by its tag when
 * the list offers one. One component for the tier row's Tags cell, the phone
 * card's tags line and the Money row's memo line, so the three cannot drift.
 * The caller decides whether the row has tags to show and owns the layout.
 */
export function RegisterTagChips({
  tags,
  onTagClick,
  className,
}: {
  tags: readonly RowTag[];
  onTagClick?: (tagId: string) => void;
  className: string;
}) {
  const t = useTranslations('transactions');
  return (
    <div className={className}>
      {tags.map((tag) => {
        const style = {
          backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
          color: tag.color || '#6b7280',
        };
        const content = (
          <>
            {tag.icon && (
              <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
                {getIconComponent(tag.icon)}
              </span>
            )}
            {tag.name}
          </>
        );
        return onTagClick ? (
          <button
            key={tag.id}
            onClick={(e) => { e.stopPropagation(); onTagClick(tag.id); }}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium hover:opacity-80 transition-opacity"
            style={style}
            title={t('list.row.filterByTag', { name: tag.name })}
          >
            {content}
          </button>
        ) : (
          <span
            key={tag.id}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium"
            style={style}
            title={tag.name}
          >
            {content}
          </span>
        );
      })}
    </div>
  );
}

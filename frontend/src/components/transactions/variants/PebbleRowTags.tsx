'use client';

import type React from 'react';
import { useTranslations } from 'next-intl';
import type { Tag } from '@/types/tag';
import type { Transaction } from '@/types/transaction';
import { getIconComponent } from '@/components/ui/IconPicker';

/**
 * A Pebble row's tags, drawn to the right of its category (issue #2940).
 *
 * They appear only where there is room for them. The category column is a
 * container (`@container/pebble-category`) and the tags show once it is at
 * least `@3xs` wide; within it the category keeps its own width first and
 * the tags take what is left. The strip is one pill tall and wraps with its
 * overflow hidden, so a tag that does not fit drops out whole rather than
 * being cut in half; the inspector still lists every tag.
 *
 * The pills are the tier table's Tags cell: the tag's own colour as a wash,
 * and a button that filters by the tag when the page offers that. On the
 * inspected row's inked fill the colour wash would vanish, so the pill takes
 * the row's own colour as an outline instead.
 */
/** A pill's class and wash: the tag's colour on a light card, an outline on the inked row. */
function pillLook(tag: Tag, onInk: boolean): { className: string; style: React.CSSProperties | undefined } {
  return {
    className: `inline-flex max-w-full shrink-0 items-center gap-1 px-1.5 h-5 rounded text-xs font-medium ${
      onInk ? 'border border-current opacity-80' : ''
    }`,
    style: onInk
      ? undefined
      : {
          backgroundColor: tag.color ? `${tag.color}20` : '#9ca3af20',
          color: tag.color || '#6b7280',
        },
  };
}

/** The pill's icon and name. */
function PillContent({ tag }: { tag: Tag }) {
  return (
    <>
      {tag.icon && (
        <span className="w-3 h-3 flex-shrink-0 [&>svg]:w-3 [&>svg]:h-3">
          {getIconComponent(tag.icon)}
        </span>
      )}
      <span className="truncate">{tag.name}</span>
    </>
  );
}

/**
 * One tag as a plain (non-clickable) Pebble pill, the same pill the row draws;
 * the inspector's split lines use it for each line's own tags (issue #3121).
 */
export function PebbleTagPill({
  tag,
  onInk = false,
  role,
}: {
  tag: Tag;
  onInk?: boolean;
  role?: React.AriaRole;
}) {
  const { className, style } = pillLook(tag, onInk);
  return (
    <span role={role} className={className} style={style} title={tag.name}>
      <PillContent tag={tag} />
    </span>
  );
}

export function PebbleRowTags({
  tx,
  onInk,
  onTagClick,
}: {
  tx: Transaction;
  onInk: boolean;
  onTagClick?: (tagId: string) => void;
}) {
  const t = useTranslations('transactions');
  const tags = tx.tags ?? [];
  if (tags.length === 0) return null;
  return (
    <span
      data-testid="pebble-row-tags"
      className="hidden @3xs/pebble-category:flex min-w-16 flex-1 basis-0 flex-wrap gap-1 h-5 overflow-hidden"
    >
      {tags.map((tag) => {
        if (!onTagClick) return <PebbleTagPill key={tag.id} tag={tag} onInk={onInk} />;
        const { className, style } = pillLook(tag, onInk);
        return (
          <button
            key={tag.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTagClick(tag.id);
            }}
            className={`${className} hover:opacity-80 transition-opacity`}
            style={style}
            title={t('list.row.filterByTag', { name: tag.name })}
          >
            <PillContent tag={tag} />
          </button>
        );
      })}
    </span>
  );
}

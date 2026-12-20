'use client';

import { useEffect, useState, type RefObject } from 'react';

const NONE: readonly number[] = [];

/**
 * The widths of a table's header cells, in pixels and in order, kept current
 * while `active`: the Money register's inline entry block lays its fields out
 * on them, so each one sits under its own column. A ResizeObserver on the
 * header row answers both the first layout and every later resize.
 */
export function useHeadColumnWidths(
  tableRef: RefObject<HTMLTableElement | null>,
  active: boolean,
): readonly number[] {
  const [widths, setWidths] = useState<readonly number[]>(NONE);

  useEffect(() => {
    const row = active ? tableRef.current?.tHead?.rows[0] : undefined;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const next = Array.from(row.cells, (cell) => Math.round(cell.getBoundingClientRect().width));
      setWidths((prev) =>
        prev.length === next.length && prev.every((width, i) => width === next[i]) ? prev : next,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    for (const cell of Array.from(row.cells)) observer.observe(cell);
    return () => observer.disconnect();
  }, [active, tableRef]);

  return active ? widths : NONE;
}

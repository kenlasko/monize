'use client';

import { createElement } from 'react';
import { resolveIconName, useIconNodes } from '@/lib/icons/icon-set';

interface AppIconProps {
  /** A stored icon value: a Lucide name, or a legacy name or seeded emoji. */
  name: string;
  className?: string;
}

/**
 * A stored icon drawn from Lucide (`docs/future-plans/icon-library.md`).
 *
 * Until the icon data has loaded this is an empty `<svg>` of the same box, so
 * nothing shifts when the drawing arrives and a wrapper's `[&>svg]:` sizing
 * applies to both. Stroked at 1.75 rather than Lucide's 2, which sits closer to
 * the outline icons elsewhere in the app at 12 to 16 pixels.
 */
export function AppIcon({ name, className = 'w-6 h-6' }: AppIconProps) {
  const nodes = useIconNodes();
  const elements = nodes ? nodes[resolveIconName(name, nodes)] : undefined;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {elements?.map(([tag, attrs], index) => createElement(tag, { key: index, ...attrs }))}
    </svg>
  );
}

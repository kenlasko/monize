import type { ReactNode } from 'react';
import { getIconComponent } from '@/components/ui/IconPicker';
import type { Tag } from '@/types/tag';

/** The mark a tag carries in a picker: its icon in its own colour, or none. */
export function tagOptionIcon({ icon, color }: Pick<Tag, 'icon' | 'color'>): ReactNode {
  if (!icon) return undefined;
  return (
    <span className="h-4 w-4 [&>svg]:h-4 [&>svg]:w-4" style={color ? { color } : undefined}>
      {getIconComponent(icon)}
    </span>
  );
}

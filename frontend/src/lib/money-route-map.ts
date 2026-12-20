import { isNavSectionActive } from '@/lib/nav-section';

/**
 * The entries a Money task-pane map lists for `pathname`: those of the most
 * specific route that claims the page (`/accounts/<id>` is Accounts), or none
 * when no route does.
 */
export function entriesForRoute<T>(
  map: Readonly<Record<string, readonly T[]>>,
  pathname: string,
): readonly T[] {
  const route = Object.keys(map)
    .filter((href) => isNavSectionActive(pathname, href))
    .sort((a, b) => b.length - a.length)[0];
  return route ? map[route] : [];
}

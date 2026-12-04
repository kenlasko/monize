import { useSyncExternalStore } from 'react';
import { LEGACY_ICON_RENAMES, SEEDED_EMOJI_ICONS } from './legacy-icon-names';

/**
 * One drawing element of a Lucide icon: an SVG tag and its attributes, as
 * `lucide-static/icon-nodes.json` stores it (`path`, `circle`, `rect`, `line`,
 * `ellipse`, `polyline`; attributes such as `d`, `cx`, `x1`, `points`).
 */
export type IconNodeElement = readonly [tag: string, attrs: Readonly<Record<string, string>>];
export type IconNodes = Readonly<Record<string, readonly IconNodeElement[]>>;

/** What an unknown stored value draws, as the old `chart-bar` fallback did. */
export const FALLBACK_ICON = 'chart-column';

let nodes: IconNodes | null = null;
let pending: Promise<IconNodes> | null = null;
const listeners = new Set<() => void>();

/**
 * Load every icon's drawing once per page. A dynamic import, so the bundler
 * splits the data into its own hashed chunk and no page's initial bundle
 * carries it; concurrent callers share the one request.
 */
export function loadIconNodes(): Promise<IconNodes> {
  if (nodes) return Promise.resolve(nodes);
  if (!pending) {
    pending = import('lucide-static/icon-nodes.json')
      .then((mod) => {
        nodes = (mod.default ?? mod) as unknown as IconNodes;
        listeners.forEach((notify) => notify());
        return nodes;
      })
      .catch((error: unknown) => {
        // Let a later mount try again rather than caching the failure.
        pending = null;
        throw error;
      });
  }
  return pending;
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

const getSnapshot = () => nodes;
const getServerSnapshot = () => null;

/**
 * The icon drawings, or `null` until they have loaded. Starts the load on
 * first use; the component re-renders when it lands.
 */
export function useIconNodes(): IconNodes | null {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (!current && typeof window !== 'undefined') {
    // Fire-and-forget: a failure leaves the placeholder drawn, and the next
    // mount retries.
    loadIconNodes().catch(() => undefined);
  }
  return current;
}

/**
 * The Lucide name a stored value draws: the value itself when it is a Lucide
 * name, else the icon a legacy name or a seeded emoji became, else
 * `FALLBACK_ICON`. A real Lucide name always wins, so an icon picked after the
 * switch is never re-mapped by the legacy table.
 */
export function resolveIconName(value: string, available: IconNodes): string {
  const name = value.trim();
  if (Object.hasOwn(available, name)) return name;
  const emoji = name.replace(/\uFE0F/g, '');
  const renamed = Object.hasOwn(LEGACY_ICON_RENAMES, name)
    ? LEGACY_ICON_RENAMES[name]
    : Object.hasOwn(SEEDED_EMOJI_ICONS, emoji)
      ? SEEDED_EMOJI_ICONS[emoji]
      : undefined;
  if (renamed && Object.hasOwn(available, renamed)) return renamed;
  return FALLBACK_ICON;
}

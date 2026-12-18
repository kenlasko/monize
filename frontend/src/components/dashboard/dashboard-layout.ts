import {
  DASHBOARD_WIDGETS,
  nextWidgetInstanceKey,
  resolveDashboardWidgetInstances,
  widgetOfInstanceKey,
  type DashboardWidgetId,
} from './widget-registry';
import { isRecord } from '@/lib/helpers/is-record';

/** Width presets, narrowest first: 4, 6, 8 and 12 of the grid's 12 columns at `lg` and up. */
export const WIDGET_WIDTHS = ['third', 'half', 'twoThirds', 'full'] as const;
/** Height presets, shortest first. A height is a floor, never a clip. */
export const WIDGET_HEIGHTS = ['auto', 'compact', 'standard', 'tall'] as const;

export type WidgetWidth = (typeof WIDGET_WIDTHS)[number];
export type WidgetHeight = (typeof WIDGET_HEIGHTS)[number];

/** Where a widget's size is stored, inside its slice of `dashboardWidgetConfig`. */
export const GRID_WIDTH_KEY = 'gridWidth';
export const GRID_HEIGHT_KEY = 'gridHeight';

/** Columns each width preset spans of the grid's 12 at `lg` and up. */
export const WIDTH_SPANS: Record<WidgetWidth, number> = { third: 4, half: 6, twoThirds: 8, full: 12 };
/** Each height preset's floor in px at `lg` and up; auto has none. */
export const HEIGHT_FLOORS_PX: Record<WidgetHeight, number> = { auto: 0, compact: 390, standard: 540, tall: 720 };

/**
 * Complete literal class strings so Tailwind sees every one; they cannot be
 * built from the numbers above. A test holds the two in step.
 */
export const WIDTH_CLASSES: Record<WidgetWidth, string> = {
  third: 'lg:col-span-4',
  half: 'lg:col-span-6',
  twoThirds: 'lg:col-span-8',
  full: 'lg:col-span-12',
};

export const HEIGHT_CLASSES: Record<WidgetHeight, string> = {
  auto: '',
  compact: 'lg:min-h-[390px]',
  standard: 'lg:min-h-[540px]',
  tall: 'lg:min-h-[720px]',
};

/**
 * The most widgets a layout holds: the server's `ArrayMaxSize` on
 * `dashboardWidgets`. Only reachable with copies of repeatable widgets.
 */
export const MAX_DASHBOARD_WIDGETS = 50;

/** The width of a widget the reader never resized. */
export const DEFAULT_WIDGET_WIDTH: WidgetWidth = 'half';

export type DashboardLayoutItem = {
  /** Which widget this is. */
  id: DashboardWidgetId;
  /**
   * This copy's instance key (`widgetInstanceKey`): its entry in
   * `dashboardWidgets`, the key of its `dashboardWidgetConfig` slice, and what
   * the layout's actions name it by. The bare `id` for a widget's first copy.
   */
  key: string;
  width: WidgetWidth;
  height: WidgetHeight;
};

export type DashboardLayout = readonly DashboardLayoutItem[];

export type WidgetConfigMap = Record<string, Record<string, unknown>>;

/**
 * A `dashboardWidgetConfig` save: the server merges it by instance key, so each
 * slice sent replaces that widget's slice, `null` removes it, and a slice not
 * sent is kept.
 */
export type WidgetConfigPatch = Record<string, Record<string, unknown> | null>;

/**
 * `add` and `insert` take the new copy's `key` (`nextWidgetInstanceKey`, which
 * also avoids the keys of stored settings); without one the reducer picks the
 * next key the layout does not use.
 */
export type DashboardLayoutAction =
  | { type: 'add'; id: DashboardWidgetId; key?: string }
  | { type: 'remove'; key: string }
  | { type: 'move'; from: number; to: number }
  /** Put a widget at `index`, at `width`: added from a row's gap slot. */
  | { type: 'insert'; id: DashboardWidgetId; key?: string; index: number; width: WidgetWidth }
  /** A move that may also narrow the widget: a drop on a row's gap slot. */
  | { type: 'moveTo'; from: number; to: number; width?: WidgetWidth }
  | { type: 'resize'; key: string; width?: WidgetWidth; height?: WidgetHeight }
  | { type: 'reset' };

const definitionOf = (id: DashboardWidgetId) => DASHBOARD_WIDGETS.find((w) => w.id === id);

const widthRank = (w: WidgetWidth) => WIDGET_WIDTHS.indexOf(w);

function isOneOf<T extends string>(choices: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (choices as readonly string[]).includes(value);
}

/** The width presets a widget offers: its minimum and every wider one. */
export function widthsOfferedFor(id: DashboardWidgetId): readonly WidgetWidth[] {
  const min = definitionOf(id)?.minWidth ?? DEFAULT_WIDGET_WIDTH;
  return WIDGET_WIDTHS.slice(widthRank(min));
}

/** Whether a widget can be as narrow as `width` (its minimum is no wider). */
export function fitsWidth(id: DashboardWidgetId, width: WidgetWidth): boolean {
  return widthsOfferedFor(id).includes(width);
}

/** The width presets a row's empty end can have: 2 columns is narrower than any widget. */
const GAP_WIDTHS: Partial<Record<number, WidgetWidth>> = { 4: 'third', 6: 'half', 8: 'twoThirds' };

export type RowGap = { index: number; span: 4 | 6 | 8; width: WidgetWidth };

/**
 * The empty ends of the layout's rows at `lg` and up, a third or wider, as
 * CSS row flow without `dense` places the items: an item that does not fit
 * in the rest of its row starts the next one, so the row ends short. `index`
 * is where a widget put into that space goes: before `layout[index]`, or at
 * the end. A slot of exactly the gap's span fills its row, so drawing one
 * moves no widget.
 */
export function rowGaps(layout: DashboardLayout): RowGap[] {
  const gaps: RowGap[] = [];
  let used = 0;
  const close = (index: number) => {
    const span = 12 - used;
    const width = GAP_WIDTHS[span];
    if (used > 0 && width) gaps.push({ index, span: span as RowGap['span'], width });
    used = 0;
  };
  layout.forEach((item, i) => {
    const span = WIDTH_SPANS[item.width];
    if (used + span > 12) close(i);
    used += span;
    if (used === 12) used = 0;
  });
  close(layout.length);
  return gaps;
}

/**
 * The `moveTo` for a drop of `layout[from]` on the gap before `layout[gapIndex]`
 * (or at the end), or null when the gap cannot take it: its minimum is wider,
 * or the gap is the end of its own row. A wider widget narrows to the gap; a
 * narrower one keeps its width.
 */
export function moveIntoGap(
  layout: DashboardLayout,
  from: number,
  gapIndex: number,
  gapWidth: WidgetWidth,
): Extract<DashboardLayoutAction, { type: 'moveTo' }> | null {
  const item = layout[from];
  if (!item || gapIndex === from + 1 || !fitsWidth(item.id, gapWidth)) return null;
  const width = widthRank(item.width) > widthRank(gapWidth) ? gapWidth : item.width;
  return { type: 'moveTo', from, to: gapIndex > from ? gapIndex - 1 : gapIndex, width };
}

/** A widget at its default size: the width every widget starts at, and its own height floor. */
export function defaultLayoutItem(id: DashboardWidgetId, key: string = id): DashboardLayoutItem {
  return { id, key, width: DEFAULT_WIDGET_WIDTH, height: definitionOf(id)?.defaultHeight ?? 'auto' };
}

/**
 * The key a new copy of `id` takes in `state`, or null when it cannot join:
 * a full layout, an unknown widget, a widget already shown that cannot repeat, or a `key`
 * that names another widget or is already in the layout.
 */
function keyForNewCopy(state: DashboardLayout, id: DashboardWidgetId, key?: string): string | null {
  if (!definitionOf(id) || state.length >= MAX_DASHBOARD_WIDGETS) return null;
  if (key === undefined) return nextWidgetInstanceKey(id, state.map((i) => i.key));
  if (widgetOfInstanceKey(key)?.id !== id || state.some((i) => i.key === key)) return null;
  return key;
}

/** The registry's default widgets in registry order, each at its default size. */
export function defaultDashboardLayout(): DashboardLayout {
  return DASHBOARD_WIDGETS.filter((w) => w.defaultEnabled).map((w) => defaultLayoutItem(w.id));
}

/**
 * The layout read from whatever is stored. A size that is absent, not a
 * string or not a known preset takes the widget's default, and a width
 * narrower than the widget is legible at is raised to its minimum.
 */
export function resolveDashboardLayout(
  dashboardWidgets: string[] | null | undefined,
  dashboardWidgetConfig: WidgetConfigMap | null | undefined,
): DashboardLayout {
  return resolveDashboardWidgetInstances(dashboardWidgets).map(({ key, widget: w }) => {
    const slice: unknown = dashboardWidgetConfig?.[key];
    const stored = isRecord(slice) ? slice : {};
    const storedWidth = stored[GRID_WIDTH_KEY];
    const storedHeight = stored[GRID_HEIGHT_KEY];
    const width = isOneOf(WIDGET_WIDTHS, storedWidth) ? storedWidth : DEFAULT_WIDGET_WIDTH;
    return {
      id: w.id,
      key,
      width: widthRank(width) < widthRank(w.minWidth) ? w.minWidth : width,
      height: isOneOf(WIDGET_HEIGHTS, storedHeight) ? storedHeight : w.defaultHeight,
    };
  });
}

export function layoutsEqual(a: DashboardLayout, b: DashboardLayout): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => x.id === b[i].id && x.key === b[i].key && x.width === b[i].width && x.height === b[i].height)
  );
}

/**
 * What Done writes. Only the two size keys are changed, and only the slices
 * whose sizes changed are sent (the server merges by instance key), each
 * carrying its other keys from `configBefore`; a slice left empty is sent as
 * `null`. Sizes equal to the default are stored as absent keys, and a widget
 * that left the layout loses its size keys so it returns at its default size.
 * A second or later copy that left the layout loses its whole slice: it never
 * comes back under that key. Slices whose keys name no widget (the hero's
 * included) are never sent.
 * The default widgets in the default order store `[]` whatever their sizes,
 * so the reader keeps following later default-layout changes (DASH-1);
 * `resolveDashboardLayout` reads the sizes from the map with `[]` ids.
 */
export function serializeDashboardLayout(
  draft: DashboardLayout,
  configBefore: WidgetConfigMap | null | undefined,
): { dashboardWidgets: string[]; dashboardWidgetConfig: WidgetConfigPatch } {
  const config: WidgetConfigPatch = {};
  const inDraft = new Map(draft.map((item) => [item.key, item]));
  const keys = new Set([...inDraft.keys(), ...Object.keys(configBefore ?? {})]);

  for (const key of keys) {
    const def = widgetOfInstanceKey(key);
    if (!def) continue;
    const before: unknown = configBefore?.[key];
    const item = inDraft.get(key);
    if (!isRecord(before) && !item) continue;
    if (!item && key !== def.id) {
      config[key] = null;
      continue;
    }

    const slice: Record<string, unknown> = isRecord(before) ? { ...before } : {};
    delete slice[GRID_WIDTH_KEY];
    delete slice[GRID_HEIGHT_KEY];
    if (item && item.width !== DEFAULT_WIDGET_WIDTH) slice[GRID_WIDTH_KEY] = item.width;
    if (item && item.height !== def.defaultHeight) slice[GRID_HEIGHT_KEY] = item.height;

    const stored = isRecord(before) ? before : {};
    const unchanged =
      stored[GRID_WIDTH_KEY] === slice[GRID_WIDTH_KEY] && stored[GRID_HEIGHT_KEY] === slice[GRID_HEIGHT_KEY];
    if (unchanged) continue;
    config[key] = Object.keys(slice).length === 0 ? null : slice;
  }

  const ids = draft.map((i) => i.key);
  const defaultIds = defaultDashboardLayout().map((i) => i.id);
  const isDefaultOrder = ids.length === defaultIds.length && ids.every((id, i) => id === defaultIds[i]);
  return { dashboardWidgets: isDefaultOrder ? [] : ids, dashboardWidgetConfig: config };
}

/** Every transition returns the same reference when nothing changes. */
export function layoutReducer(
  state: DashboardLayout,
  action: DashboardLayoutAction,
): DashboardLayout {
  switch (action.type) {
    case 'add': {
      const key = keyForNewCopy(state, action.id, action.key);
      if (key === null) return state;
      return [...state, defaultLayoutItem(action.id, key)];
    }
    case 'remove': {
      if (!state.some((i) => i.key === action.key)) return state;
      return state.filter((i) => i.key !== action.key);
    }
    case 'move': {
      const { from, to } = action;
      const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n < state.length;
      if (!inRange(from) || !inRange(to) || from === to) return state;
      const next = [...state];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    }
    case 'insert': {
      const { id, index, width } = action;
      const key = keyForNewCopy(state, id, action.key);
      if (key === null) return state;
      if (!Number.isInteger(index) || index < 0 || index > state.length || !fitsWidth(id, width)) return state;
      const next = [...state];
      next.splice(index, 0, { ...defaultLayoutItem(id, key), width });
      return next;
    }
    case 'moveTo': {
      const { from, to } = action;
      const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n < state.length;
      if (!inRange(from) || !inRange(to)) return state;
      const moved = state[from];
      const width = action.width ?? moved.width;
      if (!fitsWidth(moved.id, width)) return state;
      if (from === to && width === moved.width) return state;
      const next = [...state];
      next.splice(from, 1);
      next.splice(to, 0, width === moved.width ? moved : { ...moved, width });
      return next;
    }
    case 'resize': {
      const index = state.findIndex((i) => i.key === action.key);
      if (index < 0) return state;
      const current = state[index];
      const width = action.width ?? current.width;
      const height = action.height ?? current.height;
      if (!isOneOf(WIDGET_WIDTHS, width) || !isOneOf(WIDGET_HEIGHTS, height)) return state;
      if (!widthsOfferedFor(current.id).includes(width)) return state;
      if (width === current.width && height === current.height) return state;
      const next = [...state];
      next[index] = { ...current, width, height };
      return next;
    }
    case 'reset':
      return defaultDashboardLayout();
  }
}

import { create } from 'zustand';

/**
 * The way back from a report's drill-down into Transactions (issue #3061).
 *
 * A report drills into Transactions through `useReportRouter`, whose `push` of
 * a filtered `/transactions` URL calls `markReportDrillDown` and so records
 * where the reader was. When the very next route (`ReportReturnTracker`) is
 * `/transactions`, the mark becomes the `origin` that the register's "Back to
 * report" button returns to. Any other route drops it, so a later visit to
 * Transactions, or one reached from a report through the menu, a shortcut or
 * any other link, shows no button.
 *
 * The report's own settings that live only in component state (a tag filter,
 * a view, a sort) are kept by `useReportState`: every mounted one registers
 * its current value, the drill-down mark copies them into the origin, and
 * each is read back once while `restoring` is set, i.e. by the mount the
 * button (or the browser's Back) caused. Opening the report any other way
 * starts from its defaults, as before. Nothing reads the URL during a render:
 * mid-navigation it still holds the page being left.
 *
 * Nothing here is persisted: the memory is the tab's, not the browser's.
 */

export interface ReportReturnOrigin {
  /** The report's path and query, as the reader left it. */
  href: string;
  /** The report's path, the key its remembered settings are filed under. */
  path: string;
  /** How far down the report the reader had scrolled. */
  scrollY: number;
  /** Every `useReportState` setting on the report, by key, at the drill-down. */
  values: ReadonlyMap<string, unknown>;
}

interface ReportReturnState {
  /** The report the current Transactions visit was opened from. */
  origin: ReportReturnOrigin | null;
  /**
   * The report being reopened from Transactions, while it is the current
   * route. Its `values` are a copy that each restored setting is taken out of,
   * so a setting mounted again later in the same stay starts from its default.
   */
  restoring: (ReportReturnOrigin & { values: Map<string, unknown> }) | null;
  /** Whether `restoring` came from the button, which also restores the scroll. */
  restoreScroll: boolean;
}

export const useReportReturnStore = create<ReportReturnState>(() => ({
  origin: null,
  restoring: null,
  restoreScroll: false,
}));

const TRANSACTIONS_PATH = '/transactions';

/** A report's own page: every route under `/reports/`, never the list itself. */
export function isReportPath(path: string | null | undefined): path is string {
  return typeof path === 'string' && path.startsWith('/reports/');
}

/** The report's last drill-down into Transactions, until the route moves. */
let pendingDrillDown: ReportReturnOrigin | null = null;

/** Each mounted `useReportState`, by instance: its key and current value. */
const liveValues = new Map<symbol, { key: string; value: unknown }>();

function currentLocation(): { path: string; href: string; scrollY: number } | null {
  if (typeof window === 'undefined') return null;
  const { pathname, search } = window.location;
  return { path: pathname, href: `${pathname}${search}`, scrollY: window.scrollY };
}

/**
 * Records where the reader is on a report as it drills into Transactions:
 * its href, scroll position and every mounted `useReportState` value. Called
 * by `useReportRouter` just before the navigation, while the URL is still the
 * report's.
 */
export function markReportDrillDown(): void {
  const here = currentLocation();
  if (!here || !isReportPath(here.path)) return;
  const values = new Map<string, unknown>();
  for (const { key, value } of liveValues.values()) values.set(key, value);
  pendingDrillDown = { href: here.href, path: here.path, scrollY: here.scrollY, values };
}

/**
 * The route changed from `previous` to `next`. Arriving at Transactions
 * straight from the report that marked a drill-down keeps that report as the
 * way back; arriving anywhere else forgets it. A report being restored stays
 * so only while it is the route.
 */
export function noteRouteChange(previous: string | null, next: string): void {
  const state = useReportReturnStore.getState();
  let origin = state.origin;
  if (next === TRANSACTIONS_PATH) {
    if (isReportPath(previous)) {
      origin = pendingDrillDown?.path === previous ? pendingDrillDown : null;
    }
  } else {
    origin = null;
  }
  pendingDrillDown = null;
  const keepRestoring = state.restoring?.path === next;
  useReportReturnStore.setState({
    origin,
    restoring: keepRestoring ? state.restoring : null,
    restoreScroll: keepRestoring ? state.restoreScroll : false,
  });
}

/**
 * Starts the way back to the origin report and returns its href, or `null`
 * when there is none. `viaButton` also restores the scroll position; the
 * browser's own Back restores what it restores.
 */
export function beginReportReturn(viaButton: boolean): string | null {
  const { origin } = useReportReturnStore.getState();
  if (!origin) return null;
  useReportReturnStore.setState({
    restoring: { ...origin, values: new Map(origin.values) },
    restoreScroll: viaButton,
  });
  return origin.href;
}

/** The scroll position the button's return still has to restore, once. */
export function takeReportScrollRestore(path: string): number | null {
  const { restoring, restoreScroll } = useReportReturnStore.getState();
  if (!restoreScroll || restoring?.path !== path) return null;
  useReportReturnStore.setState({ restoreScroll: false });
  return restoring.scrollY;
}

/** The value `key` held when the reader left the report now being restored. */
export function restoredReportValue(
  key: string,
): { found: true; value: unknown } | { found: false } {
  const values = useReportReturnStore.getState().restoring?.values;
  if (!values || !values.has(key)) return { found: false };
  return { found: true, value: values.get(key) };
}

/** A restored setting has mounted with its value; a later mount starts fresh. */
export function consumeRestoredReportValue(key: string): void {
  useReportReturnStore.getState().restoring?.values.delete(key);
}

/** Registers (or updates) one mounted setting's current value. */
export function rememberReportValue(instance: symbol, key: string, value: unknown): void {
  liveValues.set(instance, { key, value });
}

/** The setting's component unmounted. */
export function forgetReportValue(instance: symbol): void {
  liveValues.delete(instance);
}

/** Test helper: back to a fresh tab. */
export function resetReportReturn(): void {
  pendingDrillDown = null;
  liveValues.clear();
  useReportReturnStore.setState({ origin: null, restoring: null, restoreScroll: false });
}

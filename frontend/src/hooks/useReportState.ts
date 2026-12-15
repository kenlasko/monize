'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  consumeRestoredReportValue,
  forgetReportValue,
  rememberReportValue,
  restoredReportValue,
} from '@/store/reportReturnStore';

/**
 * `useState` for a report setting the reader expects back after a drill-down
 * into Transactions: a tag filter, a view, a sort, a period. The value the
 * setting held at the drill-down is read back only on the mount that the
 * Transactions page's "Back to report" (or the browser's Back) causes
 * (`reportReturnStore`), and only once: a setting mounted again later in the
 * same stay (a card redrawn after a reload) starts from `initial`, as does
 * every other mount.
 *
 * `key` names the setting uniquely within its report page; a component drawn
 * more than once on a page adds its own id to it. A setting already kept in
 * localStorage needs no second copy here.
 */
export function useReportState<T>(
  key: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const [instance] = useState(() => Symbol(key));
  const [restored] = useState(() => restoredReportValue(key));
  const [value, setValue] = useState<T>(() => {
    if (restored.found) return restored.value as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  // Taken out of the snapshot once committed, not in the initializer, so a
  // StrictMode double render still finds it.
  useEffect(() => {
    if (restored.found) consumeRestoredReportValue(key);
  }, [restored, key]);
  useEffect(() => {
    rememberReportValue(instance, key, value);
  }, [instance, key, value]);
  useEffect(() => () => forgetReportValue(instance), [instance]);
  return [value, setValue];
}

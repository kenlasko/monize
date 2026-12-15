'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  forgetReportValue,
  rememberReportValue,
  restoredReportValue,
} from '@/store/reportReturnStore';

/**
 * `useState` for a report setting the reader expects back after a drill-down
 * into Transactions: a tag filter, a view, a sort, a period. The value the
 * setting held at the drill-down is read back only on the mount that the
 * Transactions page's "Back to report" (or the browser's Back) causes
 * (`reportReturnStore`). Any other mount starts from `initial`.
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
  const [value, setValue] = useState<T>(() => {
    const restored = restoredReportValue(key);
    if (restored.found) return restored.value as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    rememberReportValue(instance, key, value);
  }, [instance, key, value]);
  useEffect(() => () => forgetReportValue(instance), [instance]);
  return [value, setValue];
}

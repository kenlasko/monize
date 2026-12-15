'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { rememberReportValue, restoredReportValue } from '@/store/reportReturnStore';

function currentPath(): string {
  return typeof window === 'undefined' ? '' : window.location.pathname;
}

/**
 * `useState` for a report setting the reader expects back after a drill-down
 * into Transactions: a tag filter, a view, a sort, a period. The value is
 * remembered per report path, and read back only on the mount that the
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
  const [path] = useState(currentPath);
  const [value, setValue] = useState<T>(() => {
    const restored = restoredReportValue(path, key);
    if (restored.found) return restored.value as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => {
    rememberReportValue(path, key, value);
  }, [path, key, value]);
  return [value, setValue];
}

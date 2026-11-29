'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type SupportingListStatus = 'loading' | 'loaded' | 'failed';

/**
 * A page's supporting list (the category list, the schedules). Its status is
 * kept apart from its data because a failed read is `[]` with status `failed`,
 * which a panel must say, never draw as "nothing here". Every fetch carries a
 * sequence number and an unmounted page is never written to, so a slow earlier
 * answer cannot overwrite a later one.
 *
 * `reload()` shows the loading state (the retry button); `reload(true)` keeps
 * the current list on screen (undo/redo and AI actions). A quiet reload that
 * fails keeps the list it already had and sets `refreshFailed`; only a first
 * load or a visible reload turns a failure into `[]` with status `failed`.
 */
export function useSupportingList<T>(fetcher: () => Promise<T[]>) {
  const [state, setState] = useState<{
    data: T[];
    status: SupportingListStatus;
    refreshFailed: boolean;
  }>({ data: [], status: 'loading', refreshFailed: false });
  const fetcherRef = useRef(fetcher);
  const sequence = useRef(0);
  const mounted = useRef(false);

  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const run = useCallback((quiet: boolean) => {
    const id = ++sequence.current;
    const current = () => mounted.current && id === sequence.current;
    fetcherRef
      .current()
      .then((data) => {
        if (current())
          setState({ data, status: 'loaded', refreshFailed: false });
      })
      .catch(() => {
        if (!current()) return;
        setState((s) =>
          quiet && s.status === 'loaded'
            ? { ...s, refreshFailed: true }
            : { data: [], status: 'failed', refreshFailed: false },
        );
      });
  }, []);

  useEffect(() => {
    const live = mounted;
    const generation = sequence;
    live.current = true;
    run(false);
    return () => {
      live.current = false;
      generation.current++;
    };
  }, [run]);

  const reload = useCallback(
    (quiet = false) => {
      if (!quiet) setState((s) => ({ ...s, status: 'loading' }));
      run(quiet);
    },
    [run],
  );

  return {
    data: state.data,
    status: state.status,
    refreshFailed: state.refreshFailed,
    reload,
  };
}

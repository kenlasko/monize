import { useEffect, useState } from 'react';
import { documentLibraryApi } from '@/lib/document-library';
import { createLogger } from '@/lib/logger';
import type {
  DocumentLibraryPage,
  DocumentLibraryParams,
  DocumentLibrarySummary,
} from '@/types/document-library';

const logger = createLogger('DocumentLibrary');

/** An answer kept with the request key that produced it. */
type Settled<T> = { key: string; data: T | null };

export interface Read<T> {
  /** The answer to the CURRENT request; null while it is loading or when it failed. */
  data: T | null;
  /** The current request has not answered yet. */
  isLoading: boolean;
  /** The current request failed: an error to show, never an empty result. */
  failed: boolean;
  /** The previous request's answer, for a dimmed table while the next one loads. */
  previous: T | null;
}

function useKeyedRead<T>(key: string, load: () => Promise<T>): Read<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [lastGood, setLastGood] = useState<T | null>(null);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((data) => {
        if (cancelled) return;
        setSettled({ key, data });
        setLastGood(data);
      })
      .catch((error) => {
        logger.error(error);
        if (cancelled) return;
        setSettled({ key, data: null });
      });
    return () => {
      cancelled = true;
    };
    // `load` is rebuilt every render; `key` is what identifies the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = settled?.key === key ? settled : null;
  return {
    data: current?.data ?? null,
    isLoading: current === null,
    failed: current !== null && current.data === null,
    previous: lastGood,
  };
}

/** One page of documents for `params`; `reloadTick` forces a refetch of the same page. */
export function useDocumentPage(
  params: DocumentLibraryParams,
  reloadTick: number,
): Read<DocumentLibraryPage> {
  const key = JSON.stringify([params, reloadTick]);
  return useKeyedRead(key, () => documentLibraryApi.list(params));
}

/** The library totals; `reloadTick` forces a refetch. */
export function useDocumentSummary(reloadTick: number): Read<DocumentLibrarySummary> {
  return useKeyedRead(`summary:${reloadTick}`, () => documentLibraryApi.summary());
}

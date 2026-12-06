'use client';

import { useCallback, useEffect, useState } from 'react';
import { attachmentsApi } from '@/lib/attachments';
import { createLogger } from '@/lib/logger';
import type { WarrantyDocumentCandidate } from '@/types/attachment';

const logger = createLogger('useWarrantyDocumentCandidates');

/** One page of candidates: small, so the first rows show at once. */
export const DOCUMENT_CANDIDATES_PAGE_SIZE = 20;

/**
 * What the requests for one search have answered so far. `offset` is the
 * page the last answer was for; `failed` means that page's request failed,
 * never that there were no documents.
 */
interface Answer {
  search: string;
  offset: number;
  /** The attempt it answered: a retry is in flight until its own answer lands. */
  nonce: number;
  items: WarrantyDocumentCandidate[];
  hasMore: boolean;
  failed: boolean;
}

/** The page asked for, keyed by the search it pages through; `nonce` retries it. */
interface PageRequest {
  search: string;
  offset: number;
  nonce: number;
}

export interface WarrantyDocumentCandidates {
  /** The rows loaded so far for the current search; `null` until the first page answers. */
  items: WarrantyDocumentCandidate[] | null;
  hasMore: boolean;
  /** A page (the first or a later one) is on its way. */
  loading: boolean;
  /** The last page asked for could not be read. */
  failed: boolean;
  loadMore: () => void;
  retry: () => void;
}

/**
 * The documents "Add Existing" can put on a warranty, a page at a time
 * (issue 2818): the first page shows as soon as it arrives and each further
 * page is appended when asked for, so a long history never holds the list
 * back. The rows belong to the search that produced them: a slow answer for
 * an earlier search is dropped, and a failed page is an error, never "no
 * documents".
 */
export function useWarrantyDocumentCandidates(warrantyId: string, search: string): WarrantyDocumentCandidates {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [requested, setRequested] = useState<PageRequest>({ search, offset: 0, nonce: 0 });
  // A new search starts from its first page, and so does a return to an
  // earlier one: the old request is replaced, not set aside, or clearing a
  // search would resume at the page it had reached with none of the rows
  // before it (the "info from previous render" reset).
  let request = requested;
  if (requested.search !== search) {
    request = { search, offset: 0, nonce: 0 };
    setRequested(request);
  }
  const { offset, nonce } = request;

  useEffect(() => {
    let cancelled = false;
    attachmentsApi
      .listWarrantyCandidates(warrantyId, {
        offset,
        limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
        ...(search !== '' ? { q: search } : {}),
      })
      .then((page) => {
        if (cancelled) return;
        setAnswer((previous) => {
          const earlier = previous !== null && previous.search === search && offset > 0 ? previous.items : [];
          const seen = new Set(earlier.map((item) => item.id));
          return {
            search,
            offset,
            nonce,
            items: [...earlier, ...page.data.filter((item) => !seen.has(item.id))],
            hasMore: page.hasMore,
            failed: false,
          };
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        logger.error(error);
        setAnswer((previous) => {
          const kept = previous !== null && previous.search === search && offset > 0;
          return {
            search,
            offset,
            nonce,
            items: kept ? previous.items : [],
            hasMore: kept ? previous.hasMore : false,
            failed: true,
          };
        });
      });
    return () => {
      cancelled = true;
    };
  }, [warrantyId, search, offset, nonce]);

  const current = answer !== null && answer.search === search ? answer : null;
  const answered = current !== null && current.offset === offset && current.nonce === nonce;
  const loading = !answered;
  const failed = answered && current.failed;
  const hasMore = current?.hasMore ?? false;
  const loadedCount = current?.items.length ?? 0;
  const canLoadMore = answered && !failed && hasMore;

  const loadMore = useCallback(() => {
    if (!canLoadMore) return;
    setRequested({ search, offset: loadedCount, nonce: 0 });
  }, [canLoadMore, search, loadedCount]);

  const retry = useCallback(() => {
    setRequested({ search, offset, nonce: nonce + 1 });
  }, [search, offset, nonce]);

  return {
    // A first page that failed has no rows, not an empty list: `null` while
    // it is retried as well, so a retry in flight never reads as "nothing".
    // Nor is a first page still on its way: an earlier answer for the same
    // search (a search cleared and typed again) is not this request's rows.
    items: current === null || (current.failed && current.offset === 0) || (offset === 0 && !answered) ? null : current.items,
    hasMore,
    loading,
    failed,
    loadMore,
    retry,
  };
}

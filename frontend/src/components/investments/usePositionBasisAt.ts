'use client';

import { useEffect, useState } from 'react';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import type { PositionBasisAt } from '@/types/investment';

const logger = createLogger('PositionBasisAt');

/** Everything the answer depends on; a change of any field is another request. */
export interface PositionBasisRequest {
  accountId: string;
  securityId: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The entry being edited, which keeps its place and is left out. */
  transactionId?: string;
}

interface BasisData {
  key: string;
  position: PositionBasisAt | null;
}

export interface PositionBasisResult {
  position: PositionBasisAt | null;
  /** The read failed: that is not "no shares" and not "cost unknown". */
  failed: boolean;
  loading: boolean;
}

/**
 * What a position cost just before an Adjust Cost Basis entry, from the server
 * (`GET /holdings/basis-at`). Keyed by request: an answer is shown only while
 * it is the answer to the current account, security and date, so a slow reply
 * for an earlier date is dropped. Null request: nothing to ask yet.
 */
export function usePositionBasisAt(request: PositionBasisRequest | null): PositionBasisResult {
  const [data, setData] = useState<BasisData | null>(null);
  const { accountId, securityId, date, transactionId } = request ?? {
    accountId: '',
    securityId: '',
    date: '',
    transactionId: undefined,
  };
  const key =
    request === null ? null : [accountId, securityId, date, transactionId ?? ''].join('|');

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    investmentsApi
      .getPositionBasisAt({ accountId, securityId, date, transactionId })
      .then((position) => {
        if (!cancelled) setData({ key, position });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setData({ key, position: null });
        logger.error('Failed to load the cost basis on the entry date:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [key, accountId, securityId, date, transactionId]);

  const current = key !== null && data?.key === key ? data : null;
  return {
    position: current?.position ?? null,
    failed: current !== null && current.position === null,
    loading: key !== null && current === null,
  };
}

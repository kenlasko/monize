'use client';

import { useCallback, useState } from 'react';
import { picksAfterRead, withStalePicks, type HandPick, type HandPicks } from '@/lib/bank-sync-hand-picks';
import type { BankSyncHandPickAction, BankSyncPreviewRow } from '@/types/bank-sync';

export interface BankSyncHandPicksApi {
  picks: HandPicks;
  setPick: (key: string, pick: HandPick) => void;
  setAction: (key: string, action: BankSyncHandPickAction) => void;
  remove: (key: string) => void;
  /** The server refused these matches: each has to be made again. */
  markStale: (keys: readonly string[]) => void;
  /** Keep what a new read of the bank leaves. */
  settle: (rows: readonly BankSyncPreviewRow[]) => void;
}

/** The matches made by hand in one bank sync preview. Nothing is written until the person confirms. */
export function useBankSyncHandPicks(): BankSyncHandPicksApi {
  const [picks, setPicks] = useState<HandPicks>(new Map());
  const setPick = useCallback(
    (key: string, pick: HandPick) => setPicks((current) => new Map(current).set(key, pick)),
    [],
  );
  const setAction = useCallback(
    (key: string, action: BankSyncHandPickAction) =>
      setPicks((current) => {
        const pick = current.get(key);
        return pick === undefined ? current : new Map(current).set(key, { ...pick, action });
      }),
    [],
  );
  const remove = useCallback(
    (key: string) => setPicks((current) => new Map([...current].filter(([each]) => each !== key))),
    [],
  );
  const markStale = useCallback(
    (keys: readonly string[]) => setPicks((current) => withStalePicks(current, keys)),
    [],
  );
  const settle = useCallback(
    (rows: readonly BankSyncPreviewRow[]) => setPicks((current) => picksAfterRead(current, rows)),
    [],
  );
  return { picks, setPick, setAction, remove, markStale, settle };
}

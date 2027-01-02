'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { invalidateBalanceCaches, invalidateCache } from '@/lib/apiCache';
import {
  parseBankSyncLink,
  resolveBankSyncLink,
  type BankSyncLink,
  type BankSyncLinkNotice,
  type BankSyncLinkResolution,
} from '@/lib/bank-sync-link';
import type { BankSyncConnection } from '@/types/bank-sync';

/** The account the page was asked to show; `pending` until its row has done so. */
export interface BankSyncFocus {
  bankAccountId: string;
  review: boolean;
  /** Tells one request from the next for the same account. */
  key: number;
  pending: boolean;
}

/**
 * A notification's link on the Bank Sync page.
 *
 * The link is applied to connections read after it arrived (`consume`), and the
 * address stops naming it before anything opens, so neither a reload nor the
 * Back button opens a review again. It is taken out there and not as it arrives
 * because on a full page load the router only follows `history.replaceState`
 * once its own effects have run.
 */
export function useBankSyncLink(onProvider: (provider: string) => void) {
  const t = useTranslations('settings.bankSync.notificationLink');
  const link = parseBankSyncLink(useSearchParams());
  const param = link?.param ?? null;
  const id = link?.id ?? null;
  const pending = useRef<BankSyncLink | null>(null);
  const requests = useRef(0);
  const [focus, setFocus] = useState<BankSyncFocus | null>(null);
  const [list, setList] = useState<BankSyncLinkResolution['list']>(null);
  const [notice, setNotice] = useState<{ code: BankSyncLinkNotice; key: number } | null>(null);

  // Nothing is applied, or taken out of another page's address, after leaving.
  useEffect(
    () => () => {
      pending.current = null;
    },
    [],
  );

  useEffect(() => {
    if (param === null || id === null) return;
    pending.current = { param, id };
    // The daily sync that wrote the notification did not pass through this
    // browser: neither the cached connections nor the cached balances know
    // what it did.
    invalidateCache('bank-sync:connections');
    invalidateBalanceCaches();
  }, [param, id]);

  const show = useCallback((bankAccountId: string, review: boolean) => {
    setFocus({ bankAccountId, review, key: ++requests.current, pending: true });
  }, []);

  const consume = useCallback(
    (connections: readonly BankSyncConnection[]) => {
      const arrived = pending.current;
      if (!arrived) return;
      pending.current = null;
      window.history.replaceState(null, '', window.location.pathname);
      const resolved = resolveBankSyncLink(arrived, connections, Date.now());
      if (resolved.provider) onProvider(resolved.provider);
      setList(resolved.list);
      if (resolved.focus) show(resolved.focus.bankAccountId, resolved.focus.review);
      else setFocus(null);
      setNotice(resolved.notice ? { code: resolved.notice, key: ++requests.current } : null);
    },
    [onProvider, show],
  );

  const handled = useCallback(() => {
    setFocus((current) => (current ? { ...current, pending: false } : current));
  }, []);

  useEffect(() => {
    if (notice) toast(t(notice.code), { id: 'bank-sync-link', duration: 6000 });
  }, [notice, t]);

  return {
    /** Changes when a link arrives: the page then reads its connections again. */
    arrived: param === null ? null : `${param}=${id}`,
    consume,
    focus,
    list,
    show,
    handled,
  };
}

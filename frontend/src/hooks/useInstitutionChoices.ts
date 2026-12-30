'use client';

import { useCallback, useEffect, useState } from 'react';
import { institutionsApi } from '@/lib/institutions';
import { useAuthStore } from '@/store/authStore';
import type { Institution } from '@/types/institution';

/**
 * The institutions a filter offers: `undefined` until they are read, `null`
 * when they could not be. Read apart from the page's own data, which does not
 * wait for them. Somebody acting for another person is not given that person's
 * institutions, so nothing is asked and nothing has failed.
 */
export function useInstitutionChoices(): {
  institutions: Institution[] | null | undefined;
  /** Ask again if the last read failed: for the page's own Retry and refresh. */
  retry: () => void;
} {
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  const [{ institutions, attempt }, setRead] = useState<{
    institutions?: Institution[] | null;
    attempt: number;
  }>({ attempt: 0 });

  useEffect(() => {
    if (isActing) return;
    let cancelled = false;
    institutionsApi
      .getAll()
      .catch(() => null)
      .then((read) => {
        if (!cancelled) setRead((was) => ({ ...was, institutions: read }));
      });
    return () => {
      cancelled = true;
    };
  }, [isActing, attempt]);

  const retry = useCallback(
    () => setRead((was) => (was.institutions === null ? { ...was, attempt: was.attempt + 1 } : was)),
    [],
  );
  return { institutions: isActing ? undefined : institutions, retry };
}

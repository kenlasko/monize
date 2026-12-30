'use client';

import { useEffect, useState } from 'react';
import { institutionsApi } from '@/lib/institutions';
import { useAuthStore } from '@/store/authStore';
import type { Institution } from '@/types/institution';

/**
 * The institutions a filter offers: `undefined` until they are read, `null`
 * when they could not be. Read apart from the page's own data, which does not
 * wait for them. Somebody acting for another person is not given that person's
 * institutions, so nothing is asked and nothing has failed.
 */
export function useInstitutionChoices(): Institution[] | null | undefined {
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);
  const [institutions, setInstitutions] = useState<Institution[] | null>();

  useEffect(() => {
    if (isActing) return;
    let cancelled = false;
    institutionsApi
      .getAll()
      .catch(() => null)
      .then((read) => {
        if (!cancelled) setInstitutions(read);
      });
    return () => {
      cancelled = true;
    };
  }, [isActing]);

  return isActing ? undefined : institutions;
}

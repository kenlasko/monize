'use client';

import { useEffect, useState } from 'react';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { createLogger } from '@/lib/logger';
import type { EmailReceiptListItem } from '@/types/email-receipts';

const logger = createLogger('StoredReceiptChoices');

/** How many stored emails the profile editor offers (the list's own default page). */
export const RECEIPT_CHOICES = 50;

/**
 * The stored emails a profile can be tried on, newest first. `receipts` is
 * null while they load and after they failed (`loadFailed`): "no stored
 * emails" is a claim only a loaded, empty list can make.
 * An email older than these that the editor opened on is added by the editor
 * from the preview's own load of it (`ParserLivePreview` `onEmailLoaded`), so
 * it is never fetched twice.
 */
export function useStoredReceiptChoices(): { receipts: EmailReceiptListItem[] | null; loadFailed: boolean } {
  const [receipts, setReceipts] = useState<EmailReceiptListItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    emailReceiptsApi.receipts
      .list(undefined, RECEIPT_CHOICES)
      .then((list) => {
        if (!cancelled) setReceipts(list);
      })
      .catch((error) => {
        if (cancelled) return;
        logger.error(error);
        setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { receipts, loadFailed };
}
